import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isJdmProductProvisioningRequest } from "@/lib/server-api-auth";
import {
  cachedProvisioningStillPresent,
  collidingItemNameCanBeReplaced,
  jdmProvisioningPayloadHash,
  jdmProductDeletionPayloadHash,
  normalizeJdmProductDeletionBody,
  normalizeJdmProvisioningBody,
  preferMappingForComponent,
  stockpilotJdmWriteMode,
  storedMappingCompatibility,
  type JdmProductDeletionRequest,
  type JdmProvisioningRequest,
} from "@/lib/jdm-product-provisioning";

export const maxDuration = 20;

class ProvisioningConflictError extends Error {}

const PRODUCT_USAGE_RELATIONS = [
  "stockMovements",
  "dailySales",
  "stockSnapshots",
  "stockMutations",
  "shopeeMappings",
  "purchaseOrderItems",
  "buyLinks",
  "stockOpnameItems",
  "gudangMappings",
  "outboundOrderItems",
  "outboundOrderItemOriginals",
  "returnLogItems",
  "pendingReturnItems",
  "mengantarOrderItems",
  "stockTransferItems",
] as const;

type DeletionClient = Pick<
  Prisma.TransactionClient,
  "jdmProvisioningAttempt" | "product" | "scalevMapping"
>;

function productExternalId(sourceProductId: string, sku: string) {
  return `${sourceProductId}:${sku}`;
}

function numbersMatch(left: number | null, right: number) {
  return left != null && Math.abs(left - right) < 0.01;
}

function provisionedOfferSkus(response: Prisma.JsonValue | null): string[] {
  if (!response || typeof response !== "object" || Array.isArray(response)) return [];
  const offers = (response as Record<string, Prisma.JsonValue>).offers;
  if (!Array.isArray(offers)) return [];
  return offers.flatMap((offer) => {
    if (!offer || typeof offer !== "object" || Array.isArray(offer)) return [];
    const offerSku = (offer as Record<string, Prisma.JsonValue>).offerSku;
    return typeof offerSku === "string" ? [offerSku.toUpperCase()] : [];
  });
}

async function inspectDeletion(client: DeletionClient, input: JdmProductDeletionRequest) {
  const externalIds = input.physicalSkus.map((sku) =>
    productExternalId(input.sourceProductId, sku),
  );
  const [products, mappings, successfulAttempts] = await Promise.all([
    client.product.findMany({
      where: {
        OR: [
          ...input.physicalSkus.map((sku) => ({
            sku: { equals: sku, mode: "insensitive" as const },
          })),
          { sourceSystem: "jdm-ads", sourceExternalId: { in: externalIds } },
        ],
      },
      select: {
        id: true,
        sku: true,
        sourceSystem: true,
        sourceExternalId: true,
        inventory: { select: { quantity: true } },
        scalevMappings: { select: { offerSku: true } },
        _count: {
          select: {
            stockMovements: true,
            dailySales: true,
            stockSnapshots: true,
            stockMutations: true,
            shopeeMappings: true,
            purchaseOrderItems: true,
            buyLinks: true,
            stockOpnameItems: true,
            gudangMappings: true,
            outboundOrderItems: true,
            outboundOrderItemOriginals: true,
            returnLogItems: true,
            pendingReturnItems: true,
            mengantarOrderItems: true,
            stockTransferItems: true,
          },
        },
      },
    }),
    client.scalevMapping.findMany({
      where: { offerSku: { in: input.offerSkus } },
      select: { id: true, offerSku: true, product: { select: { sku: true } } },
    }),
    client.jdmProvisioningAttempt.findMany({
      where: { sourceSystem: "jdm-ads", status: "SUCCEEDED" },
      select: { sourceProductId: true, response: true },
    }),
  ]);

  if (products.length !== input.physicalSkus.length) {
    throw new ProvisioningConflictError(
      "Sebagian SKU tidak ditemukan atau referensi SKU JDM tidak konsisten",
    );
  }
  const bySku = new Map(products.map((product) => [product.sku.toUpperCase(), product]));
  for (const sku of input.physicalSkus) {
    const product = bySku.get(sku);
    if (!product) throw new ProvisioningConflictError(`SKU ${sku} tidak ditemukan`);
    if (
      product.sourceSystem !== "jdm-ads"
      || product.sourceExternalId !== productExternalId(input.sourceProductId, sku)
    ) {
      throw new ProvisioningConflictError(
        `SKU ${sku} tidak dibuat oleh produk JDM ADS ini dan tidak boleh dihapus`,
      );
    }
    if (product.inventory.some((row) => row.quantity !== 0)) {
      throw new ProvisioningConflictError(`SKU ${sku} masih memiliki stok dan tidak boleh dihapus`);
    }
    const usage = PRODUCT_USAGE_RELATIONS.filter((relation) => product._count[relation] > 0);
    if (usage.length > 0) {
      throw new ProvisioningConflictError(
        `SKU ${sku} sudah memiliki riwayat transaksi atau referensi operasional`,
      );
    }
    const unrelatedMapping = product.scalevMappings.find((mapping) =>
      !mapping.offerSku || !input.offerSkus.includes(mapping.offerSku.toUpperCase()),
    );
    if (unrelatedMapping) {
      throw new ProvisioningConflictError(
        `SKU ${sku} masih digunakan oleh mapping lain di StockPilot`,
      );
    }
  }

  const attemptsByOffer = new Map<string, Set<string>>();
  for (const attempt of successfulAttempts) {
    for (const offerSku of provisionedOfferSkus(attempt.response)) {
      const owners = attemptsByOffer.get(offerSku) ?? new Set<string>();
      owners.add(attempt.sourceProductId);
      attemptsByOffer.set(offerSku, owners);
    }
  }
  for (const offerSku of input.offerSkus) {
    const owners = attemptsByOffer.get(offerSku);
    if (!owners?.has(input.sourceProductId) || owners.size !== 1) {
      throw new ProvisioningConflictError(
        `Mapping offer ${offerSku} tidak terbukti eksklusif dibuat oleh produk JDM ADS ini`,
      );
    }
  }

  return { products, mappings };
}

async function inspectProvisioning(input: JdmProvisioningRequest) {
  const allComponentSkus = [...new Set(input.offers.flatMap((offer) =>
    offer.components.map((component) => component.sku),
  ))];
  const allRequestedSkus = [...new Set([
    ...allComponentSkus,
    ...input.physicalProducts.map((product) => product.sku),
  ])];
  const externalIds = input.physicalProducts.map((product) =>
    productExternalId(input.sourceProductId, product.sku),
  );
  const [products, mappings] = await Promise.all([
    prisma.product.findMany({
      where: {
        OR: [
          ...allRequestedSkus.map((sku) => ({
            sku: { equals: sku, mode: "insensitive" as const },
          })),
          { sourceSystem: "jdm-ads", sourceExternalId: { in: externalIds } },
        ],
      },
      select: {
        id: true,
        sku: true,
        name: true,
        parentSku: true,
        initialHpp: true,
        sourceSystem: true,
        sourceExternalId: true,
      },
    }),
    prisma.scalevMapping.findMany({
      where: {
        OR: [
          { offerSku: { in: input.offers.map((offer) => offer.offerSku) } },
          { itemName: { in: input.offers.map((offer) => offer.itemName) } },
        ],
      },
      select: {
        id: true,
        itemName: true,
        offerSku: true,
        reportingParentSku: true,
        isPrimary: true,
        qtyPerOrder: true,
        product: { select: { id: true, sku: true } },
      },
    }),
  ]);

  const bySku = new Map(products.map((product) => [product.sku.toUpperCase(), product]));
  const byExternalId = new Map(products.flatMap((product) =>
    product.sourceSystem === "jdm-ads" && product.sourceExternalId
      ? [[product.sourceExternalId, product] as const]
      : [],
  ));

  for (const requested of input.physicalProducts) {
    const externalId = productExternalId(input.sourceProductId, requested.sku);
    const existingBySku = bySku.get(requested.sku);
    const existingBySource = byExternalId.get(externalId);
    if (existingBySource && existingBySource.sku.toUpperCase() !== requested.sku) {
      throw new ProvisioningConflictError(
        `Referensi JDM ${externalId} sudah terhubung ke SKU ${existingBySource.sku}`,
      );
    }
    if (!existingBySku) continue;
    const sameJdmProduct = existingBySku.sourceSystem === "jdm-ads"
      && existingBySku.sourceExternalId === externalId;
    if (
      !sameJdmProduct
      || existingBySku.parentSku?.toUpperCase() !== requested.parentSku
      || !numbersMatch(existingBySku.initialHpp, requested.initialHpp)
    ) {
      throw new ProvisioningConflictError(`SKU ${requested.sku} sudah digunakan di StockPilot`);
    }
  }

  for (const sku of allComponentSkus) {
    const isNewPhysical = input.physicalProducts.some((product) => product.sku === sku);
    if (!isNewPhysical && !bySku.has(sku)) {
      throw new ProvisioningConflictError(
        `Komponen bundle ${sku} belum ada di katalog StockPilot`,
      );
    }
  }

  for (const offer of input.offers) {
    const existingForOffer = mappings.filter((mapping) =>
      mapping.offerSku === offer.offerSku || mapping.itemName === offer.itemName,
    );
    for (const mapping of existingForOffer) {
      const compatibility = storedMappingCompatibility({
        offerSku: mapping.offerSku,
        itemName: mapping.itemName,
        reportingParentSku: mapping.reportingParentSku,
        qtyPerOrder: mapping.qtyPerOrder,
        isPrimary: mapping.isPrimary,
        sku: mapping.product.sku,
      }, offer);
      if (compatibility === "conflict") {
        throw new ProvisioningConflictError(
          `Mapping Scalev ${offer.offerSku} bertentangan dengan data yang sudah ada`,
        );
      }
    }
    const offerRows = mappings.filter((mapping) => mapping.offerSku === offer.offerSku);
    if (offerRows.length > 0 && offerRows.length !== offer.components.length) {
      throw new ProvisioningConflictError(
        `Komposisi offer ${offer.offerSku} berbeda dari mapping StockPilot yang sudah ada`,
      );
    }
  }

  return { products, mappings };
}

export async function POST(request: NextRequest) {
  if (!isJdmProductProvisioningRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let input: JdmProvisioningRequest;
  try {
    input = normalizeJdmProvisioningBody(await request.json());
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Payload provisioning tidak valid" },
      { status: 400 },
    );
  }
  const payloadHash = jdmProvisioningPayloadHash(input);

  try {
    const previous = await prisma.jdmProvisioningAttempt.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (previous) {
      if (previous.payloadHash !== payloadHash) {
        throw new ProvisioningConflictError(
          "Idempotency key sudah pernah digunakan untuk payload yang berbeda",
        );
      }
      if (previous.status === "PROCESSING") {
        return NextResponse.json(
          { error: "Provisioning dengan idempotency key ini masih diproses" },
          { status: 409 },
        );
      }
    }

    const inspection = await inspectProvisioning(input);
    if (
      previous?.status === "SUCCEEDED"
      && previous.response
      && cachedProvisioningStillPresent({
        phase: input.phase,
        requestedPhysicalSkus: input.physicalProducts.map((product) => product.sku),
        existingPhysicalSkus: inspection.products.map((product) => product.sku),
        requestedOfferSkus: input.offers.map((offer) => offer.offerSku),
        existingOfferSkus: inspection.mappings.flatMap((mapping) =>
          mapping.offerSku ? [mapping.offerSku] : [],
        ),
      })
    ) {
      return NextResponse.json(previous.response, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (input.validateOnly || stockpilotJdmWriteMode() !== "live") {
      return NextResponse.json({
        mode: "dry-run",
        phase: input.phase,
        validationOnly: input.validateOnly,
        provisioned: false,
        wouldCreateSkus: input.physicalProducts
          .filter((requested) => !inspection.products.some((row) =>
            row.sku.toUpperCase() === requested.sku,
          ))
          .map((product) => product.sku),
        offers: input.offers.map((offer) => ({
          offerSku: offer.offerSku,
          reportingParentSku: offer.reportingParentSku,
          componentCount: offer.components.length,
        })),
      }, { headers: { "Cache-Control": "private, no-store" } });
    }

    if (!previous) {
      await prisma.jdmProvisioningAttempt.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          sourceSystem: "jdm-ads",
          sourceProductId: input.sourceProductId,
          sourceTestId: input.sourceTestId,
          payloadHash,
          status: "PROCESSING",
        },
      });
    } else if (previous.status === "FAILED" || previous.status === "SUCCEEDED") {
      await prisma.jdmProvisioningAttempt.update({
        where: { idempotencyKey: input.idempotencyKey },
        data: { status: "PROCESSING", errorMessage: null },
      });
    }

    const response = await prisma.$transaction(async (tx) => {
      const warehouses = await tx.warehouse.findMany({
        where: { isActive: true },
        select: { id: true },
      });
      const productIds = new Map<string, string>();

      for (const requested of input.physicalProducts) {
        const existing = await tx.product.findFirst({
          where: { sku: { equals: requested.sku, mode: "insensitive" } },
        });
        if (input.phase === "mapping" && !existing) {
          throw new ProvisioningConflictError(
            `SKU fisik ${requested.sku} belum dibuat pada fase physical`,
          );
        }
        const product = existing ?? await tx.product.create({
          data: {
            sku: requested.sku,
            parentSku: requested.parentSku,
            name: requested.name,
            category: requested.category || null,
            description: requested.description || null,
            unit: requested.unit,
            imageUrl: requested.imageUrl || null,
            initialHpp: requested.initialHpp,
            leadTimeDays: requested.leadTimeDays,
            safetyStock: requested.safetyStock,
            sourceSystem: "jdm-ads",
            sourceExternalId: productExternalId(input.sourceProductId, requested.sku),
          },
        });
        productIds.set(requested.sku, product.id);
        await tx.inventory.createMany({
          data: warehouses.map((warehouse) => ({
            productId: product.id,
            warehouseId: warehouse.id,
            quantity: 0,
          })),
          skipDuplicates: true,
        });
      }

      const existingComponents = await tx.product.findMany({
        where: {
          OR: [...new Set(input.offers.flatMap((offer) =>
            offer.components.map((component) => component.sku),
          ))].map((sku) => ({
            sku: { equals: sku, mode: "insensitive" as const },
          })),
        },
        select: { id: true, sku: true },
      });
      for (const product of existingComponents) {
        productIds.set(product.sku.toUpperCase(), product.id);
      }

      if (input.phase !== "physical") {
        for (const offer of input.offers) {
          for (const component of offer.components) {
            const productId = productIds.get(component.sku);
            if (!productId) throw new Error(`Komponen ${component.sku} hilang saat transaksi`);
            const candidates = await tx.scalevMapping.findMany({
              where: {
                productId,
                OR: [{ offerSku: offer.offerSku }, { itemName: offer.itemName }],
              },
            });
            const existingMapping = preferMappingForComponent(candidates, offer);
            const data = {
              itemName: offer.itemName,
              offerSku: offer.offerSku,
              reportingParentSku: offer.reportingParentSku,
              qtyPerOrder: component.qtyPerOrder,
              isPrimary: component.isPrimary,
            };
            if (existingMapping) {
              const colliding = candidates.find((row) =>
                row.id !== existingMapping.id && row.itemName === offer.itemName,
              );
              if (colliding && !collidingItemNameCanBeReplaced(colliding, existingMapping.id)) {
                throw new ProvisioningConflictError(
                  `Mapping Scalev ${offer.offerSku} bertentangan dengan data yang sudah ada`,
                );
              }
              if (colliding && collidingItemNameCanBeReplaced(colliding, existingMapping.id)) {
                await tx.scalevMapping.delete({ where: { id: colliding.id } });
              }
              await tx.scalevMapping.update({ where: { id: existingMapping.id }, data });
            } else {
              await tx.scalevMapping.create({ data: { ...data, productId } });
            }
          }
        }
      }

      const result = {
        mode: "live",
        phase: input.phase,
        provisioned: true,
        physicalProducts: input.physicalProducts.map((product) => ({
          sku: product.sku,
          parentSku: product.parentSku,
          initialHpp: product.initialHpp,
        })),
        offers: input.offers.map((offer) => ({
          itemName: offer.itemName,
          offerSku: offer.offerSku,
          reportingParentSku: offer.reportingParentSku,
          components: offer.components,
        })),
      };
      await tx.jdmProvisioningAttempt.update({
        where: { idempotencyKey: input.idempotencyKey },
        data: { status: "SUCCEEDED", response: result as Prisma.InputJsonValue },
      });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json(response, {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Provisioning StockPilot gagal";
    if (!(error instanceof ProvisioningConflictError)) {
      await prisma.jdmProvisioningAttempt.updateMany({
        where: { idempotencyKey: input.idempotencyKey, payloadHash },
        data: { status: "FAILED", errorMessage: message },
      }).catch(() => undefined);
    }
    return NextResponse.json(
      { error: message },
      { status: error instanceof ProvisioningConflictError ? 409 : 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  if (!isJdmProductProvisioningRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let input: JdmProductDeletionRequest;
  try {
    input = normalizeJdmProductDeletionBody(await request.json());
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Payload penghapusan tidak valid" },
      { status: 400 },
    );
  }
  const payloadHash = jdmProductDeletionPayloadHash(input);

  try {
    const previous = await prisma.jdmProvisioningAttempt.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (previous) {
      if (previous.payloadHash !== payloadHash) {
        throw new ProvisioningConflictError(
          "Idempotency key sudah pernah digunakan untuk payload yang berbeda",
        );
      }
      if (previous.status === "SUCCEEDED" && previous.response) {
        return NextResponse.json(previous.response, {
          headers: { "Cache-Control": "private, no-store" },
        });
      }
      if (previous.status === "PROCESSING") {
        return NextResponse.json(
          { error: "Penghapusan dengan idempotency key ini masih diproses" },
          { status: 409 },
        );
      }
    }

    const inspection = await inspectDeletion(prisma, input);
    if (stockpilotJdmWriteMode() !== "live") {
      return NextResponse.json({
        mode: "dry-run",
        deleted: false,
        deletablePhysicalSkus: inspection.products.map((product) => product.sku.toUpperCase()),
        deletableOfferSkus: input.offerSkus,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }

    if (previous?.status === "FAILED") {
      await prisma.jdmProvisioningAttempt.update({
        where: { idempotencyKey: input.idempotencyKey },
        data: { status: "PROCESSING", errorMessage: null },
      });
    } else if (!previous) {
      await prisma.jdmProvisioningAttempt.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          sourceSystem: "jdm-ads",
          sourceProductId: input.sourceProductId,
          sourceTestId: input.sourceTestId,
          payloadHash,
          status: "PROCESSING",
        },
      });
    }

    const response = await prisma.$transaction(async (tx) => {
      const locked = await inspectDeletion(tx, input);
      await tx.scalevMapping.deleteMany({ where: { offerSku: { in: input.offerSkus } } });
      const deletion = await tx.product.deleteMany({
        where: { id: { in: locked.products.map((product) => product.id) } },
      });
      if (deletion.count !== input.physicalSkus.length) {
        throw new Error("Jumlah SKU yang terhapus tidak sesuai hasil pemeriksaan");
      }

      const [readbackProducts, readbackMappings] = await Promise.all([
        tx.product.findMany({
          where: {
            sourceSystem: "jdm-ads",
            sourceExternalId: { in: input.physicalSkus.map((sku) =>
              productExternalId(input.sourceProductId, sku),
            ) },
          },
          select: { sku: true },
        }),
        tx.scalevMapping.findMany({
          where: { offerSku: { in: input.offerSkus } },
          select: { offerSku: true },
        }),
      ]);
      if (readbackProducts.length > 0 || readbackMappings.length > 0) {
        throw new Error("Readback StockPilot masih menemukan SKU atau mapping yang dihapus");
      }

      const result = {
        mode: "live",
        deleted: true,
        readbackVerified: true,
        physicalSkus: input.physicalSkus,
        offerSkus: input.offerSkus,
      };
      await tx.jdmProvisioningAttempt.update({
        where: { idempotencyKey: input.idempotencyKey },
        data: { status: "SUCCEEDED", response: result as Prisma.InputJsonValue },
      });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json(response, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Penghapusan StockPilot gagal";
    if (!(error instanceof ProvisioningConflictError)) {
      await prisma.jdmProvisioningAttempt.updateMany({
        where: { idempotencyKey: input.idempotencyKey, payloadHash },
        data: { status: "FAILED", errorMessage: message },
      }).catch(() => undefined);
    }
    return NextResponse.json(
      { error: message },
      { status: error instanceof ProvisioningConflictError ? 409 : 500 },
    );
  }
}

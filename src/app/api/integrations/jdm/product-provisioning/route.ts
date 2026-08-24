import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isJdmProductProvisioningRequest } from "@/lib/server-api-auth";
import {
  jdmProvisioningPayloadHash,
  normalizeJdmProvisioningBody,
  stockpilotJdmWriteMode,
  type JdmProvisioningRequest,
} from "@/lib/jdm-product-provisioning";

export const maxDuration = 20;

class ProvisioningConflictError extends Error {}

function productExternalId(sourceProductId: string, sku: string) {
  return `${sourceProductId}:${sku}`;
}

function numbersMatch(left: number | null, right: number) {
  return left != null && Math.abs(left - right) < 0.01;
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
    const expected = new Map(offer.components.map((component) => [component.sku, component]));
    const existingForOffer = mappings.filter((mapping) =>
      mapping.offerSku === offer.offerSku || mapping.itemName === offer.itemName,
    );
    for (const mapping of existingForOffer) {
      const component = expected.get(mapping.product.sku.toUpperCase());
      const upgradeableLegacy = mapping.offerSku == null
        && mapping.itemName === offer.itemName
        && component != null;
      const exact = component != null
        && mapping.offerSku === offer.offerSku
        && mapping.itemName === offer.itemName
        && mapping.reportingParentSku === offer.reportingParentSku
        && mapping.qtyPerOrder === component.qtyPerOrder
        && mapping.isPrimary === component.isPrimary;
      if (!exact && !upgradeableLegacy) {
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
      if (previous.status === "SUCCEEDED" && previous.response) {
        return NextResponse.json(previous.response, {
          headers: { "Cache-Control": "private, no-store" },
        });
      }
      if (previous.status === "PROCESSING") {
        return NextResponse.json(
          { error: "Provisioning dengan idempotency key ini masih diproses" },
          { status: 409 },
        );
      }
    }

    const inspection = await inspectProvisioning(input);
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
            const existingMapping = await tx.scalevMapping.findFirst({
              where: {
                productId,
                OR: [{ offerSku: offer.offerSku }, { itemName: offer.itemName }],
              },
            });
            const data = {
              itemName: offer.itemName,
              offerSku: offer.offerSku,
              reportingParentSku: offer.reportingParentSku,
              qtyPerOrder: component.qtyPerOrder,
              isPrimary: component.isPrimary,
            };
            if (existingMapping) {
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

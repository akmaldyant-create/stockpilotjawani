import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

const rowSchema = z.object({
  sku: z.string().min(1),
  stock_kediri: z.coerce.number().int().min(0).optional(),
  stock_bogor: z.coerce.number().int().min(0).optional(),
  stock_depok: z.coerce.number().int().min(0).optional(),
});

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;
  const body = await request.json();
  const rows = body.rows as Record<string, string | number>[];

  if (!Array.isArray(rows) || rows.length === 0) {
    return NextResponse.json({ error: "Data kosong" }, { status: 400 });
  }

  const results = { processed: 0, skipped: 0, errors: [] as string[] };

  // Get warehouses
  const warehouses = await prisma.warehouse.findMany({
    where: { isActive: true },
  });
  const warehouseMap = new Map(
    warehouses.map((w) => [w.name.toLowerCase(), w.id])
  );

  // Get all SKUs at once
  const skus = [...new Set(rows.map((r) => String(r.sku ?? "").trim()).filter(Boolean))];
  const products = await prisma.product.findMany({
    where: { sku: { in: skus }, isActive: true },
    select: { id: true, sku: true },
  });
  const skuToId = new Map(products.map((p) => [p.sku, p.id]));

  const today = new Date();
  const dateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  const chunkSize = 100;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);

    await prisma.$transaction(async (tx) => {
      for (const row of chunk) {
        const parsed = rowSchema.safeParse(row);
        if (!parsed.success) {
          results.errors.push(`Baris ${i + chunk.indexOf(row) + 1}: data tidak valid`);
          results.skipped++;
          continue;
        }

        const productId = skuToId.get(parsed.data.sku.trim());
        if (!productId) {
          results.errors.push(`SKU "${parsed.data.sku}" tidak ditemukan`);
          results.skipped++;
          continue;
        }

        // Update stock for each warehouse
        const stockFields: [string, number | undefined][] = [
          ["kediri", parsed.data.stock_kediri],
          ["bogor", parsed.data.stock_bogor],
          ["depok", parsed.data.stock_depok],
        ];

        for (const [whName, qty] of stockFields) {
          if (qty === undefined) continue;

          const warehouseId = warehouseMap.get(whName);
          if (!warehouseId) continue;

          // Update current inventory
          await tx.inventory.upsert({
            where: { productId_warehouseId: { productId, warehouseId } },
            create: { productId, warehouseId, quantity: qty },
            update: { quantity: qty },
          });

          // Save snapshot
          await tx.stockSnapshot.upsert({
            where: {
              productId_warehouseId_date: {
                productId,
                warehouseId,
                date: dateOnly,
              },
            },
            create: { productId, warehouseId, date: dateOnly, quantity: qty },
            update: { quantity: qty },
          });

          // Record movement
          await tx.stockMovement.create({
            data: {
              productId,
              warehouseId,
              type: "SNAPSHOT",
              quantity: qty,
              note: "Stock snapshot upload",
            },
          });
        }

        results.processed++;
      }
    });
  }

  return NextResponse.json(results);
}

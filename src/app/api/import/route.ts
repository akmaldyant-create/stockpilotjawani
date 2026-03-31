import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";

const rowSchema = z.object({
  sku: z.string().min(1),
  name: z.string().min(1),
  category: z.string().optional(),
  unit: z.string().optional(),
  description: z.string().optional(),
  stock_kediri: z.coerce.number().int().min(0).optional(),
  stock_bogor: z.coerce.number().int().min(0).optional(),
  stock_depok: z.coerce.number().int().min(0).optional(),
});

export async function POST(request: NextRequest) {
  const body = await request.json();
  const rows = body.rows as Record<string, string>[];

  if (!Array.isArray(rows) || rows.length === 0) {
    return NextResponse.json({ error: "Data kosong" }, { status: 400 });
  }

  const results = { created: 0, skipped: 0, errors: [] as string[] };

  // Get warehouses
  const warehouses = await prisma.warehouse.findMany({
    where: { isActive: true },
  });
  const warehouseMap = new Map(
    warehouses.map((w) => [w.name.toLowerCase(), w.id])
  );

  // Check existing SKUs
  const allSkus = rows
    .map((r) => String(r.sku ?? "").trim())
    .filter(Boolean);
  const existingProducts = await prisma.product.findMany({
    where: { sku: { in: allSkus } },
    select: { sku: true },
  });
  const existingSkus = new Set(existingProducts.map((p) => p.sku));

  const chunkSize = 100;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);

    await prisma.$transaction(async (tx) => {
      for (const row of chunk) {
        // Normalize headers
        const normalized: Record<string, string> = {};
        for (const [key, value] of Object.entries(row)) {
          normalized[key.toLowerCase().trim()] = String(value);
        }

        const parsed = rowSchema.safeParse(normalized);
        if (!parsed.success) {
          results.errors.push(
            `Baris ${i + chunk.indexOf(row) + 1}: ${
              Object.values(parsed.error.flatten().fieldErrors).flat().join(", ")
            }`
          );
          results.skipped++;
          continue;
        }

        if (existingSkus.has(parsed.data.sku.trim())) {
          results.errors.push(`SKU "${parsed.data.sku}" sudah ada, dilewati`);
          results.skipped++;
          continue;
        }

        const product = await tx.product.create({
          data: {
            sku: parsed.data.sku.trim(),
            name: parsed.data.name.trim(),
            category: parsed.data.category || null,
            unit: parsed.data.unit || "pcs",
            description: parsed.data.description || null,
          },
        });

        // Create inventory for each warehouse
        const stockFields: [string, number | undefined][] = [
          ["kediri", parsed.data.stock_kediri],
          ["bogor", parsed.data.stock_bogor],
          ["depok", parsed.data.stock_depok],
        ];

        for (const wh of warehouses) {
          const stockEntry = stockFields.find(
            ([name]) => name === wh.name.toLowerCase()
          );
          const qty = stockEntry?.[1] ?? 0;

          await tx.inventory.create({
            data: {
              productId: product.id,
              warehouseId: wh.id,
              quantity: qty,
            },
          });

          if (qty > 0) {
            await tx.stockMovement.create({
              data: {
                productId: product.id,
                warehouseId: wh.id,
                type: "IMPORT",
                quantity: qty,
                note: "Bulk import",
              },
            });
          }
        }

        existingSkus.add(parsed.data.sku.trim());
        results.created++;
      }
    });
  }

  return NextResponse.json(results);
}

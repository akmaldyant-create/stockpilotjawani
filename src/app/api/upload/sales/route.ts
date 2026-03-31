import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";

const rowSchema = z.object({
  sku: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
  date: z.string().optional(),
});

export async function POST(request: NextRequest) {
  const body = await request.json();
  const rows = body.rows as { sku: string; quantity: string | number; date?: string }[];

  if (!Array.isArray(rows) || rows.length === 0) {
    return NextResponse.json({ error: "Data kosong" }, { status: 400 });
  }

  const results = { processed: 0, skipped: 0, errors: [] as string[] };

  // Get all SKUs at once
  const skus = [...new Set(rows.map((r) => r.sku?.trim()).filter(Boolean))];
  const products = await prisma.product.findMany({
    where: { sku: { in: skus }, isActive: true },
    select: { id: true, sku: true },
  });
  const skuToId = new Map(products.map((p) => [p.sku, p.id]));

  // Process in chunks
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

        const date = parsed.data.date
          ? new Date(parsed.data.date)
          : new Date();
        // Normalize to date only (no time)
        const dateOnly = new Date(
          date.getFullYear(),
          date.getMonth(),
          date.getDate()
        );

        await tx.dailySales.upsert({
          where: {
            productId_date: { productId, date: dateOnly },
          },
          create: {
            productId,
            date: dateOnly,
            quantity: parsed.data.quantity,
          },
          update: {
            quantity: { increment: parsed.data.quantity },
          },
        });

        results.processed++;
      }
    });
  }

  return NextResponse.json(results);
}

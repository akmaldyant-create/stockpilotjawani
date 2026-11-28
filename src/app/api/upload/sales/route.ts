import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

const rowSchema = z.object({
  sku: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
  date: z.string().optional(),
});

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/upload/sales", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const rows = body.rows as { sku: string; quantity: string | number; date?: string }[];
    const dateFrom = body.dateFrom as string | undefined;
    const dateTo = body.dateTo as string | undefined;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    const results = { processed: 0, skipped: 0, deleted: 0, errors: [] as string[] };

    // If date range provided, delete existing sales in that range first
    if (dateFrom && dateTo) {
      const from = new Date(dateFrom);
      const to = new Date(dateTo);
      to.setHours(23, 59, 59, 999);

      const deleted = await prisma.dailySales.deleteMany({
        where: {
          date: { gte: from, lte: to },
        },
      });
      results.deleted = deleted.count;
    }

    const skus = [...new Set(rows.map((r) => r.sku?.trim()).filter(Boolean))];
    const products = await prisma.product.findMany({
      where: { sku: { in: skus }, isActive: true },
      select: { id: true, sku: true },
    });
    const skuToId = new Map(products.map((p) => [p.sku, p.id]));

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
            results.skipped++;
            continue;
          }

          const date = parsed.data.date ? new Date(parsed.data.date) : new Date();
          const dateOnly = new Date(date.getFullYear(), date.getMonth(), date.getDate());

          await tx.dailySales.upsert({
            where: { productId_date_channel: { productId, date: dateOnly, channel: "scalev" } },
            create: { productId, date: dateOnly, channel: "scalev", quantity: parsed.data.quantity },
            update: { quantity: { increment: parsed.data.quantity } },
          });

          results.processed++;
        }
      });
    }

    return NextResponse.json(results);
  } catch (error) {
    console.error("Sales upload error:", error);
    return NextResponse.json(
      { error: "Upload gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

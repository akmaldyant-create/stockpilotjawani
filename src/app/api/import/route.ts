import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { normalizeProductSku } from "@/lib/validators";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { z } from "zod";

export const maxDuration = 30;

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

// Map common Indonesian/varied column names to expected fields
const HEADER_ALIASES: Record<string, string> = {
  // SKU
  "sku": "sku",
  "kode": "sku",
  "kode produk": "sku",
  "kode barang": "sku",
  "kode sku": "sku",
  "product_code": "sku",
  "item_code": "sku",
  // Name
  "name": "name",
  "nama": "name",
  "nama barang": "name",
  "nama produk": "name",
  "product_name": "name",
  "item_name": "name",
  "deskripsi": "name",
  // Category
  "category": "category",
  "kategori": "category",
  "jenis": "category",
  "tipe": "category",
  "produk utama": "category",
  // Unit
  "unit": "unit",
  "satuan": "unit",
  "uom": "unit",
  // Description
  "description": "description",
  "keterangan": "description",
  "catatan": "description",
  "atribut/varian": "description",
  "atribut": "description",
  "varian": "description",
  // Stock
  "stock_kediri": "stock_kediri",
  "stok_kediri": "stock_kediri",
  "stok kediri": "stock_kediri",
  "kediri": "stock_kediri",
  "stock_bogor": "stock_bogor",
  "stok_bogor": "stock_bogor",
  "stok bogor": "stock_bogor",
  "bogor": "stock_bogor",
  "stock_depok": "stock_depok",
  "stok_depok": "stock_depok",
  "stok depok": "stock_depok",
  "depok": "stock_depok",
};

function normalizeRow(row: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    const lower = key.toLowerCase().trim();
    const mapped = HEADER_ALIASES[lower] ?? lower;
    result[mapped] = String(value).trim();
  }
  return result;
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/import", "POST");
    if (auth.response) return auth.response;
    const body = await request.json();
    const rows = body.rows as Record<string, string>[];

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Data kosong" }, { status: 400 });
    }

    const results = { created: 0, skipped: 0, errors: [] as string[] };

    const warehouses = await prisma.warehouse.findMany({
      where: { isActive: true },
    });

    // Normalize all rows first
    const normalizedRows = rows.map(normalizeRow);

    // Check existing SKUs
    const allSkus = normalizedRows
      .map((r) => normalizeProductSku(r.sku ?? ""))
      .filter(Boolean);
    const existingProducts = await prisma.product.findMany({
      where: { sku: { in: allSkus, mode: "insensitive" } },
      select: { sku: true },
    });
    const existingSkus = new Set(existingProducts.map((p) => normalizeProductSku(p.sku)));

    const chunkSize = 50;
    for (let i = 0; i < normalizedRows.length; i += chunkSize) {
      const chunk = normalizedRows.slice(i, i + chunkSize);

      await prisma.$transaction(async (tx) => {
        for (let ci = 0; ci < chunk.length; ci++) {
          const row = chunk[ci];
          const rowNum = i + ci + 2; // +2 for 1-indexed + header row

          const parsed = rowSchema.safeParse(row);
          if (!parsed.success) {
            results.errors.push(
              `Baris ${rowNum}: ${Object.values(parsed.error.flatten().fieldErrors).flat().join(", ")}`
            );
            results.skipped++;
            continue;
          }

          const sku = normalizeProductSku(parsed.data.sku);
          if (!sku) {
            results.skipped++;
            continue;
          }

          if (existingSkus.has(sku)) {
            results.skipped++;
            continue;
          }

          const product = await tx.product.create({
            data: {
              sku,
              name: parsed.data.name.trim(),
              category: parsed.data.category || null,
              unit: parsed.data.unit || "pcs",
              description: parsed.data.description || null,
            },
          });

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

          existingSkus.add(sku);
          results.created++;
        }
      });
    }

    return NextResponse.json(results);
  } catch (error) {
    console.error("Import API error:", error);
    return NextResponse.json(
      { error: "Import gagal: " + (error instanceof Error ? error.message : "Unknown error") },
      { status: 500 }
    );
  }
}

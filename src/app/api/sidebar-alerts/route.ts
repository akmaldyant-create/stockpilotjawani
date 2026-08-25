import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { calculateRop } from "@/lib/rop";
import { getAccess } from "@/lib/access";

// Response bergantung session/role, sehingga tidak boleh dicache lintas pengguna.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (access.role === "STOCK_VIEWER") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [
      ropResults,
      negativeProducts,
      unmappedScalev,
      unmappedGudang,
      unmappedShopee,
      scalevMappings,
      gudangMappings,
      shopeeMappings,
      pendingApprovalCount,
      approvedCount,
    ] = await Promise.all([
      calculateRop(),
      // Unique products with negative stock (not rows)
      prisma.inventory.findMany({
        where: { quantity: { lt: 0 }, product: { isActive: true } },
        select: { productId: true },
        distinct: ["productId"],
      }),
      // Unmapped items per source
      prisma.unmappedItem.findMany({
        where: { source: { in: ["scalev", "mengantar"] } },
        select: { itemName: true },
      }),
      prisma.unmappedItem.findMany({
        where: { source: "gudang" },
        select: { itemName: true },
      }),
      prisma.unmappedShopeeItem.findMany({
        select: { skuInduk: true, namaVariasi: true },
      }),
      // Existing mappings to filter stale unmapped items
      prisma.scalevMapping.findMany({ select: { itemName: true } }),
      prisma.gudangMapping.findMany({ select: { gudangSku: true } }),
      prisma.shopeeMapping.findMany({ select: { skuInduk: true, namaVariasi: true } }),
      prisma.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }),
      prisma.purchaseOrder.count({ where: { status: "APPROVED" } }),
    ]);

    // 1. Pembelian: products with orderQty > 0 (matches pembelian page)
    const needsReorder = ropResults.filter((r) => r.orderQty > 0).length;

    // 2. Stok minus: unique products with negative stock
    const stokMinus = negativeProducts.length;

    // 3. Mapping: filter out stale entries (already mapped since recorded)
    const scalevMappedSet = new Set(scalevMappings.map((m) => m.itemName.toLowerCase().trim()));
    const scalevFresh = unmappedScalev.filter((u) => !scalevMappedSet.has(u.itemName.toLowerCase().trim()));

    const gudangMappedSet = new Set(gudangMappings.map((m) => m.gudangSku.toLowerCase().trim()));
    const gudangFresh = unmappedGudang.filter((u) => !gudangMappedSet.has(u.itemName.toLowerCase().trim()));

    const shopeeMappedSet = new Set(shopeeMappings.map((m) => `${m.skuInduk.toLowerCase()}|${m.namaVariasi.toLowerCase()}`));
    const shopeeFresh = unmappedShopee.filter((u) => !shopeeMappedSet.has(`${u.skuInduk.toLowerCase()}|${u.namaVariasi.toLowerCase()}`));

    const mapping = scalevFresh.length + gudangFresh.length + shopeeFresh.length;

    return NextResponse.json({ pembelian: needsReorder, stokMinus, mapping, pendingApprovals: pendingApprovalCount, siapDiorder: approvedCount });
  } catch (error) {
    console.error("Sidebar alerts error:", error);
    return NextResponse.json({ pembelian: 0, stokMinus: 0, mapping: 0, pendingApprovals: 0, siapDiorder: 0 }, { status: 500 });
  }
}

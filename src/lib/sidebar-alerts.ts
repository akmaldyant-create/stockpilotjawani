export interface SidebarAlerts {
  pembelian: number;
  stokMinus: number;
  mapping: number;
  pendingApprovals: number;
  siapDiorder: number;
}

export interface SidebarAlertRows {
  negativeProducts: { productId: string }[];
  unmappedScalev: { itemName: string }[];
  unmappedGudang: { itemName: string }[];
  unmappedShopee: { skuInduk: string; namaVariasi: string }[];
  scalevMappings: { itemName: string }[];
  gudangMappings: { gudangSku: string }[];
  shopeeMappings: { skuInduk: string; namaVariasi: string }[];
  pendingApprovals: number;
  siapDiorder: number;
}

interface QueryClient {
  findMany(args: object): Promise<unknown>;
}

interface CountClient {
  count(args: object): Promise<unknown>;
}

export interface SidebarAlertDb {
  inventory: QueryClient;
  unmappedItem: QueryClient;
  unmappedShopeeItem: QueryClient;
  scalevMapping: QueryClient;
  gudangMapping: QueryClient;
  shopeeMapping: QueryClient;
  purchaseOrder: CountClient;
}

/**
 * Angka badge sidebar. Rumus mapping/stok/PO sama seperti sebelumnya.
 * `pembelian` di response tetap ada supaya shape tidak berubah, tetapi badge menu Pembelian
 * memakai `siapDiorder`, bukan jumlah SKU perlu-beli dari calculateRop.
 */
export function summarizeSidebarAlerts(input: SidebarAlertRows): SidebarAlerts {
  const scalevMapped = new Set(input.scalevMappings.map((row) => row.itemName.toLowerCase().trim()));
  const scalevFresh = input.unmappedScalev.filter((row) => !scalevMapped.has(row.itemName.toLowerCase().trim()));

  const gudangMapped = new Set(input.gudangMappings.map((row) => row.gudangSku.toLowerCase().trim()));
  const gudangFresh = input.unmappedGudang.filter((row) => !gudangMapped.has(row.itemName.toLowerCase().trim()));

  const shopeeMapped = new Set(
    input.shopeeMappings.map((row) => `${row.skuInduk.toLowerCase()}|${row.namaVariasi.toLowerCase()}`),
  );
  const shopeeFresh = input.unmappedShopee.filter(
    (row) => !shopeeMapped.has(`${row.skuInduk.toLowerCase()}|${row.namaVariasi.toLowerCase()}`),
  );

  return {
    pembelian: 0,
    stokMinus: input.negativeProducts.length,
    mapping: scalevFresh.length + gudangFresh.length + shopeeFresh.length,
    pendingApprovals: input.pendingApprovals,
    siapDiorder: input.siapDiorder,
  };
}

export async function loadSidebarAlertCounts(db: SidebarAlertDb): Promise<SidebarAlerts> {
  const [
    negativeProducts,
    unmappedScalev,
    unmappedGudang,
    unmappedShopee,
    scalevMappings,
    gudangMappings,
    shopeeMappings,
    pendingApprovals,
    siapDiorder,
  ] = await Promise.all([
    db.inventory.findMany({
      where: { quantity: { lt: 0 }, product: { isActive: true } },
      select: { productId: true },
      distinct: ["productId"],
    }),
    db.unmappedItem.findMany({
      where: { source: { in: ["scalev", "mengantar"] } },
      select: { itemName: true },
    }),
    db.unmappedItem.findMany({
      where: { source: "gudang" },
      select: { itemName: true },
    }),
    db.unmappedShopeeItem.findMany({
      select: { skuInduk: true, namaVariasi: true },
    }),
    db.scalevMapping.findMany({ select: { itemName: true } }),
    db.gudangMapping.findMany({ select: { gudangSku: true } }),
    db.shopeeMapping.findMany({ select: { skuInduk: true, namaVariasi: true } }),
    db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }),
    db.purchaseOrder.count({ where: { status: "APPROVED" } }),
  ]);

  return summarizeSidebarAlerts({
    negativeProducts: negativeProducts as SidebarAlertRows["negativeProducts"],
    unmappedScalev: unmappedScalev as SidebarAlertRows["unmappedScalev"],
    unmappedGudang: unmappedGudang as SidebarAlertRows["unmappedGudang"],
    unmappedShopee: unmappedShopee as SidebarAlertRows["unmappedShopee"],
    scalevMappings: scalevMappings as SidebarAlertRows["scalevMappings"],
    gudangMappings: gudangMappings as SidebarAlertRows["gudangMappings"],
    shopeeMappings: shopeeMappings as SidebarAlertRows["shopeeMappings"],
    pendingApprovals: pendingApprovals as number,
    siapDiorder: siapDiorder as number,
  });
}

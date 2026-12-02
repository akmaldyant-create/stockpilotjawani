import {
  deleteR2JsonCache,
  readR2JsonCache,
  writeR2JsonCache,
} from "@/lib/cloudflare/r2-json-cache";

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
  $queryRaw?: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
}

type SqlAlertRow = {
  stokMinus: number | bigint;
  mapping: number | bigint;
  pendingApprovals: number | bigint;
  siapDiorder: number | bigint;
};

export const SIDEBAR_ALERTS_CACHE_TTL_MS = 180_000;
const SIDEBAR_ALERTS_R2_KEY = "_stokin-cache/sidebar-alerts-v1.json";

let cachedAlerts: { data: SidebarAlerts; expiresAt: number } | null = null;
let alertsCacheGeneration = 0;

export function invalidateSidebarAlertsCache(): void {
  alertsCacheGeneration += 1;
  cachedAlerts = null;
  deleteR2JsonCache(SIDEBAR_ALERTS_R2_KEY);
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
  if (typeof db.$queryRaw === "function") {
    const rows = await db.$queryRaw<SqlAlertRow[]>`
      SELECT
        (SELECT COUNT(DISTINCT i."productId")::int
           FROM "Inventory" i
           INNER JOIN "Product" p ON p."id" = i."productId"
          WHERE i."quantity" < 0 AND p."isActive" = true) AS "stokMinus",
        (
          (SELECT COUNT(*)::int
             FROM "UnmappedItem" u
            WHERE u."source" IN ('scalev', 'mengantar')
              AND NOT EXISTS (
                SELECT 1 FROM "ScalevMapping" sm
                WHERE lower(btrim(sm."itemName")) = lower(btrim(u."itemName"))
              ))
          +
          (SELECT COUNT(*)::int
             FROM "UnmappedItem" u
            WHERE u."source" = 'gudang'
              AND NOT EXISTS (
                SELECT 1 FROM "GudangMapping" gm
                WHERE lower(btrim(gm."gudangSku")) = lower(btrim(u."itemName"))
              ))
          +
          (SELECT COUNT(*)::int
             FROM "UnmappedShopeeItem" u
            WHERE NOT EXISTS (
                SELECT 1 FROM "ShopeeMapping" sm
                WHERE lower(sm."skuInduk") = lower(u."skuInduk")
                  AND lower(sm."namaVariasi") = lower(u."namaVariasi")
              ))
        )::int AS "mapping",
        (SELECT COUNT(*)::int FROM "PurchaseOrder" WHERE "status" = 'PENDING_APPROVAL') AS "pendingApprovals",
        (SELECT COUNT(*)::int FROM "PurchaseOrder" WHERE "status" = 'APPROVED') AS "siapDiorder"
    `;
    const row = rows[0];
    return {
      pembelian: 0,
      stokMinus: Number(row?.stokMinus ?? 0),
      mapping: Number(row?.mapping ?? 0),
      pendingApprovals: Number(row?.pendingApprovals ?? 0),
      siapDiorder: Number(row?.siapDiorder ?? 0),
    };
  }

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

export async function getCachedSidebarAlerts(db: SidebarAlertDb): Promise<SidebarAlerts> {
  const now = Date.now();
  if (cachedAlerts && cachedAlerts.expiresAt > now) {
    return cachedAlerts.data;
  }

  const gen = alertsCacheGeneration;
  const fromR2 = await readR2JsonCache<SidebarAlerts>(SIDEBAR_ALERTS_R2_KEY);
  if (fromR2) {
    if (gen === alertsCacheGeneration) {
      cachedAlerts = { data: fromR2, expiresAt: Date.now() + SIDEBAR_ALERTS_CACHE_TTL_MS };
    }
    return fromR2;
  }

  const fresh = await loadSidebarAlertCounts(db);
  if (gen === alertsCacheGeneration) {
    cachedAlerts = { data: fresh, expiresAt: Date.now() + SIDEBAR_ALERTS_CACHE_TTL_MS };
    writeR2JsonCache(SIDEBAR_ALERTS_R2_KEY, fresh, SIDEBAR_ALERTS_CACHE_TTL_MS);
  }
  return fresh;
}

import { queryDirectPg } from "@/lib/cloudflare/direct-pg";
import { dbContext } from "@/lib/prisma";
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
  unmappedScalev: { itemName: string; scalevVariantUniqueId?: string | null }[];
  unmappedGudang: { itemName: string }[];
  unmappedShopee: { skuInduk: string; namaVariasi: string }[];
  scalevMappings: { itemName: string; scalevVariantUniqueId?: string | null }[];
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
export const UNMAPPED_COUNT_CACHE_TTL_MS = 60_000;
const SIDEBAR_ALERTS_R2_KEY = "_stokin-cache/sidebar-alerts-v1.json";
const UNMAPPED_COUNT_R2_PREFIX = "_stokin-cache/unmapped-count:";
const UNMAPPED_COUNT_DEFAULT_KEYS = [
  `${UNMAPPED_COUNT_R2_PREFIX}scalev:1:0`,
  `${UNMAPPED_COUNT_R2_PREFIX}mengantar:0:0`,
  `${UNMAPPED_COUNT_R2_PREFIX}gudang:0:0`,
  `${UNMAPPED_COUNT_R2_PREFIX}all:0:0`,
  `${UNMAPPED_COUNT_R2_PREFIX}all:1:0`,
];

let cachedAlerts: { data: SidebarAlerts; expiresAt: number } | null = null;
let alertsCacheGeneration = 0;
const unmappedCountCache = new Map<string, { count: number; expiresAt: number }>();

export function invalidateSidebarAlertsCache(): void {
  alertsCacheGeneration += 1;
  cachedAlerts = null;
  const r2Keys = new Set<string>(UNMAPPED_COUNT_DEFAULT_KEYS);
  for (const suffix of unmappedCountCache.keys()) {
    r2Keys.add(`${UNMAPPED_COUNT_R2_PREFIX}${suffix}`);
  }
  unmappedCountCache.clear();
  deleteR2JsonCache(SIDEBAR_ALERTS_R2_KEY);
  for (const key of r2Keys) {
    deleteR2JsonCache(key);
  }
}

export async function getCachedUnmappedCount(
  keySuffix: string,
  loader: () => Promise<number>,
): Promise<number> {
  const now = Date.now();
  const mem = unmappedCountCache.get(keySuffix);
  if (mem && mem.expiresAt > now) {
    return mem.count;
  }

  const gen = alertsCacheGeneration;
  const r2Key = `${UNMAPPED_COUNT_R2_PREFIX}${keySuffix}`;
  const fromR2 = await readR2JsonCache<{ count: number }>(r2Key);
  if (fromR2 && typeof fromR2.count === "number") {
    if (gen === alertsCacheGeneration) {
      unmappedCountCache.set(keySuffix, { count: fromR2.count, expiresAt: Date.now() + UNMAPPED_COUNT_CACHE_TTL_MS });
    }
    return fromR2.count;
  }

  const count = await loader();
  if (gen === alertsCacheGeneration) {
    unmappedCountCache.set(keySuffix, { count, expiresAt: Date.now() + UNMAPPED_COUNT_CACHE_TTL_MS });
    writeR2JsonCache(r2Key, { count }, UNMAPPED_COUNT_CACHE_TTL_MS);
  }
  return count;
}

/**
 * Angka badge sidebar. Rumus mapping/stok/PO sama seperti sebelumnya.
 * `pembelian` di response tetap ada supaya shape tidak berubah, tetapi badge menu Pembelian
 * memakai `siapDiorder`, bukan jumlah SKU perlu-beli dari calculateRop.
 */
export function summarizeSidebarAlerts(input: SidebarAlertRows): SidebarAlerts {
  const scalevMapped = new Set(input.scalevMappings.map((row) => row.itemName.toLowerCase().trim()));
  const scalevVariantMapped = new Set(
    input.scalevMappings
      .map((row) => row.scalevVariantUniqueId?.trim())
      .filter((id): id is string => Boolean(id)),
  );
  const scalevFresh = input.unmappedScalev.filter((row) => {
    const variantId = row.scalevVariantUniqueId?.trim();
    if (variantId && scalevVariantMapped.has(variantId)) return false;
    return !scalevMapped.has(row.itemName.toLowerCase().trim());
  });

  const gudangMapped = new Set(input.gudangMappings.map((row) => row.gudangSku.toLowerCase().trim()));
  const gudangFresh = input.unmappedGudang.filter((row) => !gudangMapped.has(row.itemName.toLowerCase().trim()));

  const shopeeMapped = new Set(
    input.shopeeMappings.map((row) => `${row.skuInduk.toLowerCase().trim()}|${row.namaVariasi.toLowerCase().trim()}`),
  );
  const shopeeFresh = input.unmappedShopee.filter(
    (row) => !shopeeMapped.has(`${row.skuInduk.toLowerCase().trim()}|${row.namaVariasi.toLowerCase().trim()}`),
  );

  return {
    pembelian: 0,
    stokMinus: input.negativeProducts.length,
    mapping: scalevFresh.length + gudangFresh.length + shopeeFresh.length,
    pendingApprovals: input.pendingApprovals,
    siapDiorder: input.siapDiorder,
  };
}

const SIDEBAR_ALERTS_SQL = `
  SELECT
    (SELECT COUNT(DISTINCT i."productId")::int
       FROM "Inventory" i
       INNER JOIN "Product" p ON p."id" = i."productId"
      WHERE i."quantity" < 0 AND p."isActive" = true) AS "stokMinus",
    (
      (SELECT COUNT(*)::int
         FROM "UnmappedItem" u
        WHERE u."ignoredAt" IS NULL
          AND (
            u."source" = 'mengantar'
            OR (
              u."source" = 'scalev'
              AND EXISTS (
                SELECT 1 FROM "ScalevStore" s
                WHERE s."id" = u."storeId" AND s."requireMapping" = true
              )
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM "ScalevMapping" sm
            WHERE lower(btrim(sm."itemName")) = lower(btrim(u."itemName"))
          )
          AND (
            u."scalevVariantUniqueId" IS NULL
            OR btrim(u."scalevVariantUniqueId") = ''
            OR NOT EXISTS (
              SELECT 1 FROM "ScalevMapping" sm
              WHERE sm."scalevVariantUniqueId" IS NOT NULL
                AND btrim(sm."scalevVariantUniqueId") <> ''
                AND btrim(sm."scalevVariantUniqueId") = btrim(u."scalevVariantUniqueId")
            )
          ))
      +
      (SELECT COUNT(*)::int
         FROM "UnmappedItem" u
        WHERE u."source" = 'gudang'
          AND u."ignoredAt" IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "GudangMapping" gm
            WHERE lower(btrim(gm."gudangSku")) = lower(btrim(u."itemName"))
          ))
      +
      (SELECT COUNT(*)::int
         FROM "UnmappedShopeeItem" u
        WHERE u."ignoredAt" IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "ShopeeMapping" sm
            WHERE lower(btrim(sm."skuInduk")) = lower(btrim(u."skuInduk"))
              AND lower(btrim(sm."namaVariasi")) = lower(btrim(u."namaVariasi"))
          ))
    )::int AS "mapping",
    (SELECT COUNT(*)::int FROM "PurchaseOrder" WHERE "status" = 'PENDING_APPROVAL') AS "pendingApprovals",
    (SELECT COUNT(*)::int FROM "PurchaseOrder" WHERE "status" = 'APPROVED') AS "siapDiorder"
`;

function mapSqlAlertRow(row: SqlAlertRow | undefined): SidebarAlerts {
  return {
    pembelian: 0,
    stokMinus: Number(row?.stokMinus ?? 0),
    mapping: Number(row?.mapping ?? 0),
    pendingApprovals: Number(row?.pendingApprovals ?? 0),
    siapDiorder: Number(row?.siapDiorder ?? 0),
  };
}

export async function loadSidebarAlertCounts(
  db: SidebarAlertDb,
  options?: { allowDirectPg?: boolean },
): Promise<SidebarAlerts> {
  if (options?.allowDirectPg) {
    const directRows = await queryDirectPg<SqlAlertRow>(SIDEBAR_ALERTS_SQL, [], {
      skip: Boolean(dbContext.getStore()),
    });
    if (directRows !== null) return mapSqlAlertRow(directRows[0]);
  }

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
            WHERE u."ignoredAt" IS NULL
              AND (
                u."source" = 'mengantar'
                OR (
                  u."source" = 'scalev'
                  AND EXISTS (
                    SELECT 1 FROM "ScalevStore" s
                    WHERE s."id" = u."storeId" AND s."requireMapping" = true
                  )
                )
              )
              AND NOT EXISTS (
                SELECT 1 FROM "ScalevMapping" sm
                WHERE lower(btrim(sm."itemName")) = lower(btrim(u."itemName"))
              )
              AND (
                u."scalevVariantUniqueId" IS NULL
                OR btrim(u."scalevVariantUniqueId") = ''
                OR NOT EXISTS (
                  SELECT 1 FROM "ScalevMapping" sm
                  WHERE sm."scalevVariantUniqueId" IS NOT NULL
                    AND btrim(sm."scalevVariantUniqueId") <> ''
                    AND btrim(sm."scalevVariantUniqueId") = btrim(u."scalevVariantUniqueId")
                )
              ))
          +
          (SELECT COUNT(*)::int
             FROM "UnmappedItem" u
            WHERE u."source" = 'gudang'
              AND u."ignoredAt" IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM "GudangMapping" gm
                WHERE lower(btrim(gm."gudangSku")) = lower(btrim(u."itemName"))
              ))
          +
          (SELECT COUNT(*)::int
             FROM "UnmappedShopeeItem" u
            WHERE u."ignoredAt" IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM "ShopeeMapping" sm
                WHERE lower(btrim(sm."skuInduk")) = lower(btrim(u."skuInduk"))
                  AND lower(btrim(sm."namaVariasi")) = lower(btrim(u."namaVariasi"))
              ))
        )::int AS "mapping",
        (SELECT COUNT(*)::int FROM "PurchaseOrder" WHERE "status" = 'PENDING_APPROVAL') AS "pendingApprovals",
        (SELECT COUNT(*)::int FROM "PurchaseOrder" WHERE "status" = 'APPROVED') AS "siapDiorder"
    `;
    return mapSqlAlertRow(rows[0]);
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
      where: {
        ignoredAt: null,
        OR: [
          { source: "mengantar" },
          { source: "scalev", store: { requireMapping: true } },
        ],
      },
      select: { itemName: true, scalevVariantUniqueId: true },
    }),
    db.unmappedItem.findMany({
      where: { source: "gudang", ignoredAt: null },
      select: { itemName: true },
    }),
    db.unmappedShopeeItem.findMany({
      where: { ignoredAt: null },
      select: { skuInduk: true, namaVariasi: true },
    }),
    db.scalevMapping.findMany({ select: { itemName: true, scalevVariantUniqueId: true } }),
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

export async function getCachedSidebarAlerts(
  db: SidebarAlertDb,
  options?: { allowDirectPg?: boolean },
): Promise<SidebarAlerts> {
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

  const fresh = await loadSidebarAlertCounts(db, options);
  if (gen === alertsCacheGeneration) {
    cachedAlerts = { data: fresh, expiresAt: Date.now() + SIDEBAR_ALERTS_CACHE_TTL_MS };
    writeR2JsonCache(SIDEBAR_ALERTS_R2_KEY, fresh, SIDEBAR_ALERTS_CACHE_TTL_MS);
  }
  return fresh;
}

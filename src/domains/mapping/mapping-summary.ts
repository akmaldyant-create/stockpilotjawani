import { prisma } from "@/lib/prisma";

type MappingSummaryRow = {
  products: number | bigint;
  scalevMappedRows: number | bigint;
  scalevMappedGroups: number | bigint;
  scalevUnmappedGroups: number | bigint;
  scalevIgnoredGroups: number | bigint;
  mengantarUnmappedGroups: number | bigint;
  mengantarIgnoredGroups: number | bigint;
  shopeeMappedRows: number | bigint;
  shopeeMappedGroups: number | bigint;
  shopeeUnmappedGroups: number | bigint;
  shopeeIgnoredGroups: number | bigint;
  gudangMappedRows: number | bigint;
  gudangUnmappedGroups: number | bigint;
  gudangIgnoredGroups: number | bigint;
};

export async function mappingSummary() {
  const [row] = await prisma.$queryRaw<MappingSummaryRow[]>`
    SELECT
      (SELECT COUNT(*)::int FROM "Product" WHERE "isActive" = true) AS "products",
      (SELECT COUNT(*)::int FROM "ScalevMapping") AS "scalevMappedRows",
      (SELECT COUNT(DISTINCT "itemName")::int FROM "ScalevMapping") AS "scalevMappedGroups",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedItem" u
        WHERE u."source" = 'scalev'
          AND u."ignoredAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM "ScalevStore" s
            WHERE s."id" = u."storeId" AND s."requireMapping" = true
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
          )
      ) AS "scalevUnmappedGroups",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedItem" u
        WHERE u."source" = 'scalev'
          AND u."ignoredAt" IS NOT NULL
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
          )
      ) AS "scalevIgnoredGroups",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedItem" u
        WHERE u."source" = 'mengantar'
          AND u."ignoredAt" IS NULL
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
          )
      ) AS "mengantarUnmappedGroups",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedItem" u
        WHERE u."source" = 'mengantar'
          AND u."ignoredAt" IS NOT NULL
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
          )
      ) AS "mengantarIgnoredGroups",
      (SELECT COUNT(*)::int FROM "ShopeeMapping") AS "shopeeMappedRows",
      (
        SELECT COUNT(*)::int
        FROM (SELECT 1 FROM "ShopeeMapping" GROUP BY "skuInduk", "namaVariasi") sg
      ) AS "shopeeMappedGroups",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedShopeeItem" u
        WHERE u."ignoredAt" IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "ShopeeMapping" sm
            WHERE lower(btrim(sm."skuInduk")) = lower(btrim(u."skuInduk"))
              AND lower(btrim(sm."namaVariasi")) = lower(btrim(u."namaVariasi"))
          )
      ) AS "shopeeUnmappedGroups",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedShopeeItem" u
        WHERE u."ignoredAt" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM "ShopeeMapping" sm
            WHERE lower(btrim(sm."skuInduk")) = lower(btrim(u."skuInduk"))
              AND lower(btrim(sm."namaVariasi")) = lower(btrim(u."namaVariasi"))
          )
      ) AS "shopeeIgnoredGroups",
      (SELECT COUNT(*)::int FROM "GudangMapping") AS "gudangMappedRows",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedItem" u
        WHERE u."source" = 'gudang'
          AND u."ignoredAt" IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "GudangMapping" gm
            WHERE lower(btrim(gm."gudangSku")) = lower(btrim(u."itemName"))
          )
      ) AS "gudangUnmappedGroups",
      (
        SELECT COUNT(*)::int
        FROM "UnmappedItem" u
        WHERE u."source" = 'gudang'
          AND u."ignoredAt" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM "GudangMapping" gm
            WHERE lower(btrim(gm."gudangSku")) = lower(btrim(u."itemName"))
          )
      ) AS "gudangIgnoredGroups"
  `;

  const scalevRows = Number(row?.scalevMappedRows ?? 0);
  const scalevGroups = Number(row?.scalevMappedGroups ?? 0);
  const gudangRows = Number(row?.gudangMappedRows ?? 0);

  return {
    products: Number(row?.products ?? 0),
    channels: {
      scalev: {
        mappedRows: scalevRows,
        mappedGroups: scalevGroups,
        unmappedGroups: Number(row?.scalevUnmappedGroups ?? 0),
        ignoredGroups: Number(row?.scalevIgnoredGroups ?? 0),
      },
      mengantar: {
        mappedRows: scalevRows,
        mappedGroups: scalevGroups,
        unmappedGroups: Number(row?.mengantarUnmappedGroups ?? 0),
        ignoredGroups: Number(row?.mengantarIgnoredGroups ?? 0),
      },
      shopee: {
        mappedRows: Number(row?.shopeeMappedRows ?? 0),
        mappedGroups: Number(row?.shopeeMappedGroups ?? 0),
        unmappedGroups: Number(row?.shopeeUnmappedGroups ?? 0),
        ignoredGroups: Number(row?.shopeeIgnoredGroups ?? 0),
      },
      gudang: {
        mappedRows: gudangRows,
        mappedGroups: gudangRows,
        unmappedGroups: Number(row?.gudangUnmappedGroups ?? 0),
        ignoredGroups: Number(row?.gudangIgnoredGroups ?? 0),
      },
    },
  };
}

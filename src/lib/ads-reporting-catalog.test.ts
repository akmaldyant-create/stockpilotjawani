import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAdsReportingCatalogResponse,
  parentSkuFromStockpilotSku,
  STOCKPILOT_READ_ONLY_PRODUCT_VIEWS,
} from "./ads-reporting-catalog";

test("membentuk SKU induk dari dua segmen pertama", () => {
  assert.equal(parentSkuFromStockpilotSku("kcm-bxo-cm-3040"), "KCM-BXO");
  assert.equal(parentSkuFromStockpilotSku("KSH-CNA"), "KSH-CNA");
  assert.equal(parentSkuFromStockpilotSku("INVALID"), null);
});

test("hanya mengizinkan view produk read-only untuk token katalog", () => {
  assert.deepEqual(
    [...STOCKPILOT_READ_ONLY_PRODUCT_VIEWS].sort(),
    ["ads-reporting-costs", "sku-catalog", "sku-search"],
  );
});

test("menghasilkan kontrak HPP dan mapping bundle yang aman", () => {
  const response = buildAdsReportingCatalogResponse({
    productRows: [
      { sku: "kcm-bxo-cm-3040", name: " Bexo cokelat ", hpp: 24_000 },
      { sku: "kcm-bxo-hm-4150", name: "Bexo hitam", hpp: null },
      { sku: "INVALID", name: "Tidak valid", hpp: 1 },
    ],
    mappingRows: [
      { itemName: " BEXO LENS ", sku: "kcm-bxo-cm-3040", qtyPerOrder: 1 },
      { itemName: "BEXO LENS", sku: "kcm-bxo-hm-4150", qtyPerOrder: 2 },
      { itemName: "Mapping rusak", sku: "KCM-BXO-CM-3040", qtyPerOrder: 0 },
    ],
    catalogVersion: "snapshot-v1",
    page: 1,
    limit: 500,
    total: 2,
  });

  assert.deepEqual(response, {
    products: [
      { sku: "KCM-BXO-CM-3040", parentSku: "KCM-BXO", name: "Bexo cokelat", hpp: 24_000 },
      { sku: "KCM-BXO-HM-4150", parentSku: "KCM-BXO", name: "Bexo hitam", hpp: null },
    ],
    mappings: [
      { itemName: "BEXO LENS", sku: "KCM-BXO-CM-3040", qtyPerOrder: 1, applyToHistory: false, applyFrom: null },
      { itemName: "BEXO LENS", sku: "KCM-BXO-HM-4150", qtyPerOrder: 2, applyToHistory: false, applyFrom: null },
    ],
    catalogVersion: "snapshot-v1",
    total: 2,
    page: 1,
    totalPages: 1,
  });
});

test("mapping hanya dikirim pada halaman pertama agar tidak berulang", () => {
  const response = buildAdsReportingCatalogResponse({
    productRows: [{ sku: "KCM-BXO-CM-3040", name: "Bexo", hpp: 24_000 }],
    mappingRows: [{ itemName: "BEXO LENS", sku: "KCM-BXO-CM-3040", qtyPerOrder: 1 }],
    catalogVersion: "snapshot-v2",
    page: 2,
    limit: 1,
    total: 2,
  });
  assert.deepEqual(response.mappings, []);
  assert.equal(response.totalPages, 2);
});

test("memprioritaskan parent eksplisit dan mengirim komposisi offer bundle", () => {
  const response = buildAdsReportingCatalogResponse({
    productRows: [
      { sku: "kcm-ovl-30-40(+1)", parentSku: "kcm-ovl", name: "Oval Lens", hpp: 50_000 },
      { sku: "kcm-spc", parentSku: "kcm-spc", name: "Spray", hpp: 3_000 },
    ],
    mappingRows: [
      {
        itemName: "Oval Lens - All in - 30-40",
        sku: "kcm-ovl-30-40(+1)",
        qtyPerOrder: 1,
        offerSku: "of-kcm-ovl-all-3040",
        reportingParentSku: "kcm-ovl",
        isPrimary: true,
      },
      {
        itemName: "Oval Lens - All in - 30-40",
        sku: "kcm-spc",
        qtyPerOrder: 1,
        offerSku: "of-kcm-ovl-all-3040",
        reportingParentSku: "kcm-ovl",
        isPrimary: false,
      },
    ],
    catalogVersion: "snapshot-v3",
    page: 1,
    limit: 500,
    total: 2,
  });

  assert.deepEqual(response.products.map((row) => row.parentSku), ["KCM-OVL", "KCM-SPC"]);
  assert.deepEqual(response.mappings, [
    {
      itemName: "Oval Lens - All in - 30-40",
      sku: "KCM-OVL-30-40(+1)",
      qtyPerOrder: 1,
      offerSku: "OF-KCM-OVL-ALL-3040",
      reportingParentSku: "KCM-OVL",
      isPrimary: true,
      applyToHistory: false,
      applyFrom: null,
    },
    {
      itemName: "Oval Lens - All in - 30-40",
      sku: "KCM-SPC",
      qtyPerOrder: 1,
      offerSku: "OF-KCM-OVL-ALL-3040",
      reportingParentSku: "KCM-OVL",
      isPrimary: false,
      applyToHistory: false,
      applyFrom: null,
    },
  ]);
});

test("mengirim bukti primary untuk mapping itemName legacy tanpa membuat offer SKU palsu", () => {
  const response = buildAdsReportingCatalogResponse({
    productRows: [
      { sku: "kcm-bxo-hm-60", name: "Bexo Lens", hpp: 20_000 },
      { sku: "kcm-kkt-hitam", name: "Kotak Kacamata", hpp: 2_000 },
    ],
    mappingRows: [
      {
        itemName: "BEXO LENS - HITAM - 60 - REGULER",
        sku: "kcm-bxo-hm-60",
        qtyPerOrder: 1,
        reportingParentSku: "kcm-bxo",
        isPrimary: true,
      },
      {
        itemName: "BEXO LENS - HITAM - 60 - REGULER",
        sku: "kcm-kkt-hitam",
        qtyPerOrder: 1,
        reportingParentSku: "kcm-bxo",
        isPrimary: false,
      },
    ],
    catalogVersion: "snapshot-legacy-primary",
    page: 1,
    limit: 500,
    total: 2,
  });

  assert.deepEqual(response.mappings, [
    {
      itemName: "BEXO LENS - HITAM - 60 - REGULER",
      sku: "KCM-BXO-HM-60",
      qtyPerOrder: 1,
      reportingParentSku: "KCM-BXO",
      isPrimary: true,
      applyToHistory: false,
      applyFrom: null,
    },
    {
      itemName: "BEXO LENS - HITAM - 60 - REGULER",
      sku: "KCM-KKT-HITAM",
      qtyPerOrder: 1,
      reportingParentSku: "KCM-BXO",
      isPrimary: false,
      applyToHistory: false,
      applyFrom: null,
    },
  ]);
});

test("katalog reporting mengirim tiga pilihan koreksi riwayat", () => {
  const response = buildAdsReportingCatalogResponse({
    productRows: [{ sku: "KCM-BXO-CM-3040", name: "Bexo", hpp: 24_000 }],
    mappingRows: [
      { itemName: "Baru", sku: "KCM-BXO-CM-3040", qtyPerOrder: 1 },
      {
        itemName: "Semua lama",
        sku: "KCM-BXO-CM-3040",
        qtyPerOrder: 1,
        applyToHistory: true,
        applyFrom: null,
      },
      {
        itemName: "Mulai tanggal",
        sku: "KCM-BXO-CM-3040",
        qtyPerOrder: 1,
        applyToHistory: true,
        applyFrom: new Date("2026-03-01T00:00:00.000Z"),
      },
    ],
    catalogVersion: "history-v1",
    page: 1,
    limit: 500,
    total: 1,
  });

  assert.deepEqual(response.mappings.map((mapping) => ({
    itemName: mapping.itemName,
    applyToHistory: mapping.applyToHistory,
    applyFrom: mapping.applyFrom,
  })), [
    { itemName: "Baru", applyToHistory: false, applyFrom: null },
    { itemName: "Semua lama", applyToHistory: true, applyFrom: null },
    { itemName: "Mulai tanggal", applyToHistory: true, applyFrom: "2026-03-01" },
  ]);
});

test("request historical menambahkan cost tanpa mengubah arti hpp", () => {
  const cost = {
    value: 24_000,
    asOf: "2026-08-10",
    source: "received" as const,
    quality: "reconstructed" as const,
    sourceRef: `stockpilot-cost-v1:received:${"a".repeat(64)}`,
  };
  const response = buildAdsReportingCatalogResponse({
    productRows: [{
      sku: "KCM-BXO-CM-3040",
      parentSku: "KCM-BXO",
      name: "Bexo",
      hpp: cost.value,
      cost,
    }],
    mappingRows: [],
    catalogVersion: "historical-v1",
    page: 1,
    limit: 500,
    total: 1,
  });

  assert.deepEqual(response.products, [{
    sku: "KCM-BXO-CM-3040",
    parentSku: "KCM-BXO",
    name: "Bexo",
    hpp: 24_000,
    cost,
  }]);
  assert.equal(response.products[0].hpp, response.products[0].cost?.value);
});

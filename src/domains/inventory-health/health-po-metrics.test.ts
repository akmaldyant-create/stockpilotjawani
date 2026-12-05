import assert from "node:assert/strict";
import test from "node:test";
import { encodeOverrideNote } from "@/domains/rop/po-override";
import {
  buildSalesQtyLookup,
  computePoQualityMetrics,
  computeSupplierLeadRanking,
  wibDayStartMs,
  type HealthPoRecord,
} from "./health-po-metrics";

const MS_PER_DAY = 86_400_000;
const TODAY = new Date("2026-12-05T00:00:00Z");
const TODAY_MS = wibDayStartMs(TODAY);

function dayAt(daysAgo: number): Date {
  return new Date(TODAY_MS - daysAgo * MS_PER_DAY);
}

test("computePoQualityMetrics menghitung PO nyangkut matang >=14h rolling 30h dengan konsumsi FIFO & override rate", () => {
  const pos: HealthPoRecord[] = [
    // PO matang 20 hari lalu, terima 100 pcs @ 10.000 = 1.000.000, terjual hanya 20 (<50%) -> NYANGKUT
    {
      id: "po-stuck",
      poNumber: "PO-20261115-001",
      status: "RECEIVED",
      orderDate: dayAt(23),
      receivedDate: dayAt(20),
      supplierId: "sup-1",
      supplierName: "Supplier A",
      warehouseId: "wh-1",
      note: encodeOverrideNote({
        requester: "Budi",
        reason: "Spekulasi stok",
        totalRequested: 100,
        totalSuggested: 0,
        overrideSkuCount: 1,
      }),
      totalInvoice: 1_000_000,
      items: [
        {
          productId: "p-1",
          sku: "SKU-STUCK",
          name: "Produk Nyangkut",
          quantity: 100,
          receivedQty: 100,
          unitCost: 10_000,
        },
      ],
    },
    // PO matang 16 hari lalu, terima 50 pcs @ 20.000 = 1.000.000, terjual 40 (80% >= 50%) -> SEHAT
    {
      id: "po-ok",
      poNumber: "PO-20261119-002",
      status: "RECEIVED",
      orderDate: dayAt(19),
      receivedDate: dayAt(16),
      supplierId: "sup-2",
      supplierName: "Supplier B",
      warehouseId: "wh-1",
      note: null,
      totalInvoice: 1_000_000,
      items: [
        {
          productId: "p-2",
          sku: "SKU-LAKU",
          name: "Produk Laku",
          quantity: 50,
          receivedQty: 50,
          unitCost: 20_000,
        },
      ],
    },
    // PO baru diterima 5 hari lalu (<14h) -> belum matang, tidak boleh menaikkan % PO nyangkut
    {
      id: "po-immature",
      poNumber: "PO-20261130-003",
      status: "RECEIVED",
      orderDate: dayAt(8),
      receivedDate: dayAt(5),
      supplierId: "sup-2",
      supplierName: "Supplier B",
      warehouseId: "wh-1",
      note: null,
      totalInvoice: 5_000_000,
      items: [
        {
          productId: "p-3",
          sku: "SKU-BARU",
          name: "Produk Baru",
          quantity: 100,
          receivedQty: 100,
          unitCost: 50_000,
        },
      ],
    },
  ];

  const salesLookup = buildSalesQtyLookup([
    { productId: "p-1", date: dayAt(10), quantity: 20 },
    // p-2 punya penjualan sebelum orderDate po-ok (jadi tidak dianggap 0-sales 7d override) dan setelah diterima
    { productId: "p-2", date: dayAt(22), quantity: 10 },
    { productId: "p-2", date: dayAt(12), quantity: 40 },
    // p-3 punya penjualan sebelum orderDate po-immature
    { productId: "p-3", date: dayAt(10), quantity: 5 },
  ]);

  const metrics = computePoQualityMetrics({
    pos,
    salesLookup,
    daySeriesMs: [TODAY_MS],
  });

  const latest = metrics.dailyPoQuality[0];
  assert.ok(latest);
  // Matang = 1jt + 1jt = 2jt; nyangkut = 1jt -> 50%
  assert.equal(latest.maturedValue, 2_000_000);
  assert.equal(latest.stuckValue, 1_000_000);
  assert.equal(latest.stuckPct, 50);

  // Override: po-stuck (tagged, 1jt) dari total 7jt -> 14.3%
  assert.equal(metrics.latestTotalPoCount, 3);
  assert.equal(metrics.latestOverrideCount, 1);
  assert.equal(latest.overridePct, 14.3);

  assert.equal(metrics.topStuckPos.length, 1);
  assert.equal(metrics.topStuckPos[0]?.sku, "SKU-STUCK");
  assert.equal(metrics.recentOverrides.length, 1);
  assert.equal(metrics.recentOverrides[0]?.requester, "Budi");
});

test("computeSupplierLeadRanking menghitung Median, P75, dan % telat (>4h) dengan akurat", () => {
  const makePo = (id: string, supplierId: string, supplierName: string, leadDays: number): HealthPoRecord => ({
    id,
    poNumber: id,
    status: "RECEIVED",
    orderDate: dayAt(20 + leadDays),
    receivedDate: dayAt(20),
    supplierId,
    supplierName,
    warehouseId: "wh-1",
    note: null,
    totalInvoice: 100_000,
    items: [],
  });

  const ranking = computeSupplierLeadRanking(
    [
      makePo("1", "s-slow", "Toko Lambat", 2),
      makePo("2", "s-slow", "Toko Lambat", 5),
      makePo("3", "s-slow", "Toko Lambat", 6),
      makePo("4", "s-slow", "Toko Lambat", 7),
      makePo("5", "s-fast", "Toko Cepat", 2),
      makePo("6", "s-fast", "Toko Cepat", 3),
    ],
    TODAY_MS,
  );

  assert.equal(ranking.length, 2);
  // Terurut P75 tertinggi dulu
  assert.equal(ranking[0]?.supplierId, "s-slow");
  assert.equal(ranking[0]?.medianDays, 5.5);
  assert.equal(ranking[0]?.p75Days, 6.3);
  assert.equal(ranking[0]?.pctLateOver4d, 75);
  assert.equal(ranking[0]?.grade, "SLOW");

  assert.equal(ranking[1]?.supplierId, "s-fast");
  assert.equal(ranking[1]?.grade, "FAST");
});

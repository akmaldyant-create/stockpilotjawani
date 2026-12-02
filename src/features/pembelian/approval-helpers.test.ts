import assert from "node:assert/strict";
import test from "node:test";
import {
  buildApprovalPayload,
  computeGlobalApprovalSummary,
  computePoApprovalSummary,
  extractApprovalWarehouses,
  filterApprovalOrders,
  initDecisionsForOrders,
  setAllDecisionsForPo,
  type ApprovalPO,
} from "./approval-helpers";

const SAMPLE_ORDERS: ApprovalPO[] = [
  {
    id: "po-1",
    poNumber: "PO-2026-001",
    source: "shopee",
    orderDate: "2026-12-01T00:00:00.000Z",
    note: "Kirim cepat",
    shopeeOrderNo: "261201ABC",
    totalInvoice: 105000,
    supplier: { name: "Toko Maju" },
    warehouse: { id: "wh-b", name: "Gudang Bandung" },
    items: [
      {
        id: "item-1",
        quantity: 10,
        buyPrice: 5000,
        adjustedPrice: 5250,
        warehouseStock: 0,
        product: { id: "p-1", sku: "SKU-AA", name: "Kacamata Anak Biru", category: "Kids" },
      },
      {
        id: "item-2",
        quantity: 5,
        buyPrice: 10000,
        adjustedPrice: 10500,
        warehouseStock: 12,
        product: { id: "p-2", sku: "SKU-BB", name: "Kacamata Anak Pink", category: "Kids" },
      },
    ],
  },
  {
    id: "po-2",
    poNumber: "PO-2026-002",
    source: "wa",
    orderDate: "2026-12-02T00:00:00.000Z",
    note: null,
    shopeeOrderNo: null,
    totalInvoice: 40000,
    supplier: null,
    warehouse: { id: "wh-a", name: "Gudang Jakarta" },
    items: [
      {
        id: "item-3",
        quantity: 4,
        buyPrice: 10000,
        adjustedPrice: null,
        warehouseStock: null,
        product: { id: "p-3", sku: "SKU-CC", name: "Lap Microfiber", category: null },
      },
    ],
  },
];

test("initDecisionsForOrders menginisialisasi item baru menjadi approve dan mempertahankan pilihan lama", () => {
  const result = initDecisionsForOrders(SAMPLE_ORDERS, {
    "item-2": "reject",
    "item-old": "reject",
  });
  assert.deepEqual(result, {
    "item-1": "approve",
    "item-2": "reject",
    "item-3": "approve",
  });
});

test("setAllDecisionsForPo mengubah seluruh item dalam satu PO saja", () => {
  const initial = initDecisionsForOrders(SAMPLE_ORDERS, {});
  const updated = setAllDecisionsForPo(SAMPLE_ORDERS[0], "reject", initial);
  assert.deepEqual(updated, {
    "item-1": "reject",
    "item-2": "reject",
    "item-3": "approve",
  });
});

test("extractApprovalWarehouses mengembalikan daftar gudang unik terurut alfabetis", () => {
  const warehouses = extractApprovalWarehouses([
    ...SAMPLE_ORDERS,
    { ...SAMPLE_ORDERS[0], id: "po-3" },
  ]);
  assert.deepEqual(warehouses, [
    { id: "wh-b", name: "Gudang Bandung" },
    { id: "wh-a", name: "Gudang Jakarta" },
  ]);
});

test("filterApprovalOrders menyaring berdasarkan gudang dan kata kunci pencarian", () => {
  assert.equal(filterApprovalOrders(SAMPLE_ORDERS, "", "all").length, 2);
  assert.deepEqual(
    filterApprovalOrders(SAMPLE_ORDERS, "", "wh-a").map((p) => p.id),
    ["po-2"],
  );
  assert.deepEqual(
    filterApprovalOrders(SAMPLE_ORDERS, "261201abc", "all").map((p) => p.id),
    ["po-1"],
  );
  assert.deepEqual(
    filterApprovalOrders(SAMPLE_ORDERS, "microfiber", "all").map((p) => p.id),
    ["po-2"],
  );
  assert.deepEqual(
    filterApprovalOrders(SAMPLE_ORDERS, "toko maju", "wh-a"),
    [],
  );
});

test("computePoApprovalSummary menghitung skenario semua disetujui, sebagian ditolak, dan semua ditolak", () => {
  const po = SAMPLE_ORDERS[0];

  const allApproved = computePoApprovalSummary(po, {
    "item-1": "approve",
    "item-2": "approve",
  });
  assert.equal(allApproved.approvedCount, 2);
  assert.equal(allApproved.rejectedCount, 0);
  assert.equal(allApproved.approvedQtyTotal, 15);
  assert.equal(allApproved.estApprovedTotal, 105000);
  assert.equal(allApproved.totalBuyAll, 100000);
  assert.equal(allApproved.invoiceDiff, 5000);

  const partial = computePoApprovalSummary(po, {
    "item-1": "approve",
    "item-2": "reject",
  });
  assert.equal(partial.approvedCount, 1);
  assert.equal(partial.rejectedCount, 1);
  assert.equal(partial.approvedQtyTotal, 10);
  assert.equal(partial.estApprovedTotal, 52500);

  const allRejected = computePoApprovalSummary(po, {
    "item-1": "reject",
    "item-2": "reject",
  });
  assert.equal(allRejected.approvedCount, 0);
  assert.equal(allRejected.rejectedCount, 2);
  assert.equal(allRejected.approvedQtyTotal, 0);
  assert.equal(allRejected.estApprovedTotal, 0);
});

test("computeGlobalApprovalSummary mengagregasi seluruh PO di antrean", () => {
  const summary = computeGlobalApprovalSummary(SAMPLE_ORDERS, {
    "item-1": "approve",
    "item-2": "reject",
    "item-3": "approve",
  });
  assert.deepEqual(summary, {
    totalPos: 2,
    totalSkus: 3,
    approvedSkus: 2,
    rejectedSkus: 1,
    approvedUnits: 14,
    estApprovedTotal: 92500,
  });
});

test("buildApprovalPayload memetakan keputusan sesuai kontrak API approve", () => {
  const payload = buildApprovalPayload(SAMPLE_ORDERS[0], {
    "item-1": "approve",
    "item-2": "reject",
  });
  assert.deepEqual(payload, {
    decisions: [
      { itemId: "item-1", approved: true, approvedQty: 10 },
      { itemId: "item-2", approved: false, rejectNote: null },
    ],
  });
});

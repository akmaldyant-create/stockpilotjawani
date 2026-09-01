import assert from "node:assert/strict";
import test from "node:test";
import { groupRowsByOrderedKeys } from "./mapping-groups";
import {
  adjustOpnameSummaryForDirty,
  prepareSavedOpnameItems,
  SavedOpnameIncompleteError,
} from "./opname-pagination";
import { paginationMeta, parsePositiveInt } from "./pagination";

test("pagination memakai fallback untuk input invalid dan clamp halaman terakhir", () => {
  assert.equal(parsePositiveInt("abc", 1), 1);
  assert.equal(parsePositiveInt("-4", 1), 1);
  assert.deepEqual(paginationMeta(99, 50, 123), {
    page: 3,
    limit: 50,
    total: 123,
    totalPages: 3,
    skip: 100,
  });
});

test("pagination kosong tetap menghasilkan halaman satu", () => {
  assert.deepEqual(paginationMeta(7, 50, 0), {
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 1,
    skip: 0,
  });
});

test("semua komponen bundle tetap berada di grup halaman yang sama", () => {
  const rows = [
    { itemName: "Bundle A", sku: "SKU-1" },
    { itemName: "Bundle A", sku: "SKU-2" },
    { itemName: "Item B", sku: "SKU-3" },
  ];
  const page = groupRowsByOrderedKeys(["Bundle A"], rows, (row) => row.itemName);
  assert.deepEqual(page, [{ key: "Bundle A", rows: rows.slice(0, 2) }]);
});

test("dirty values dari halaman berbeda mengubah ringkasan seluruh sesi", () => {
  const result = adjustOpnameSummaryForDirty(
    { totalItems: 120, filledCount: 80, missingCount: 40, diffCount: 5 },
    { "page-1": "10", "page-3": "" },
    { "page-1": "", "page-3": "8" },
    {
      "page-1": { systemQty: 10, difference: null },
      "page-3": { systemQty: 8, difference: 0 },
    },
  );
  assert.deepEqual(result, { totalItems: 120, filledCount: 80, missingCount: 40, diffCount: 5 });
});

test("finalisasi saved menolak item kosong dan menghitung seluruh selisih", () => {
  assert.throws(
    () => prepareSavedOpnameItems([{ id: "a", productId: "p", systemQty: 2, physicalQty: null }]),
    (error) => error instanceof SavedOpnameIncompleteError && error.missingCount === 1,
  );
  const result = prepareSavedOpnameItems([
    { id: "a", productId: "p1", systemQty: 2, physicalQty: 2 },
    { id: "b", productId: "p2", systemQty: 3, physicalQty: 5 },
  ]);
  assert.equal(result.finalItems.length, 2);
  assert.deepEqual(result.adjustedItems.map((item) => item.id), ["b"]);
});

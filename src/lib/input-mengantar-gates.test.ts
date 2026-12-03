import assert from "node:assert/strict";
import test from "node:test";
import { parseShortages, resolvePostStockGate } from "./input-mengantar-gates";

test("parseShortages parses SKU without spaces", () => {
  const note = "SKU KEC-COCO @ gudang Bogor: butuh total 11 dari 11 order (A1, A2), stok cuma 0.";
  assert.deepEqual(parseShortages(note), [
    { sku: "KEC-COCO", warehouse: "Bogor", needed: 11, ordersCount: 11, available: 0 },
  ]);
});

test("parseShortages parses SKUs with spaces, commas, and slashes", () => {
  const note = [
    "SKU PKN-SLF-Hitam, 4XL @ gudang Depok: butuh total 3 dari 3 order (261201PERIH1, 261130WWVZ2, 261201CQNPE3), stok cuma 0.",
    "SKU PKN-SLF-Cream, XL/XXL @ gudang Depok: butuh total 2 dari 2 order (261130PIHCK4, 261202YSELP5), stok cuma 0.",
    "SKU KEC-ZLA-BLACK 07 @ gudang Depok: butuh total 6 dari 3 order (261201ARXPF6, 261201MRWBH7, 261202LXFW98), stok cuma 1.",
  ].join(" ");

  assert.deepEqual(parseShortages(note), [
    { sku: "PKN-SLF-Hitam, 4XL", warehouse: "Depok", needed: 3, ordersCount: 3, available: 0 },
    { sku: "PKN-SLF-Cream, XL/XXL", warehouse: "Depok", needed: 2, ordersCount: 2, available: 0 },
    { sku: "KEC-ZLA-BLACK 07", warehouse: "Depok", needed: 6, ordersCount: 3, available: 1 },
  ]);
});

test("parseShortages ignores null or non-matching text", () => {
  assert.deepEqual(parseShortages(null), []);
  assert.deepEqual(parseShortages("Gudang di Scalev tidak dikenali"), []);
});

test("resolvePostStockGate prioritizes kodepos, then pendingNotes, then assigneeIssue, then ready", () => {
  assert.deepEqual(
    resolvePostStockGate({
      kodeposValid: false,
      kodeposSuggestion: "12345",
      kodeposNote: "Kodepos salah",
      pendingNotes: true,
      assigneeIssue: "CS belum dipetakan",
    }),
    {
      bucket: "bad_kodepos",
      suggestedKodepos: "12345",
      validationNote: "Kodepos salah",
      needsReviewReason: null,
      suggestedWarehouse: null,
    },
  );

  assert.deepEqual(
    resolvePostStockGate({
      kodeposValid: true,
      pendingNotes: true,
      assigneeIssue: "CS belum dipetakan",
    }),
    {
      bucket: "needs_review",
      suggestedKodepos: null,
      validationNote: null,
      needsReviewReason: null,
      suggestedWarehouse: null,
    },
  );

  assert.deepEqual(
    resolvePostStockGate({
      kodeposValid: true,
      pendingNotes: false,
      assigneeIssue: "CS belum dipetakan",
    }),
    {
      bucket: "needs_review",
      suggestedKodepos: null,
      validationNote: "CS belum dipetakan",
      needsReviewReason: "assignee_unmapped",
      suggestedWarehouse: null,
    },
  );

  assert.deepEqual(
    resolvePostStockGate({
      kodeposValid: true,
      pendingNotes: false,
      assigneeIssue: null,
    }),
    {
      bucket: "ready",
      suggestedKodepos: null,
      validationNote: null,
      needsReviewReason: null,
      suggestedWarehouse: null,
    },
  );
});

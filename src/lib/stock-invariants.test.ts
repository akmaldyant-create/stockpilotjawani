import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { InsufficientStockError, recordOutflow } from "./stock-mutation";

test("recordOutflow selalu menolak stok tidak cukup dan tidak punya bypass allowNegative", async () => {
  const source = readFileSync(new URL("./stock-mutation.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /allowNegative/);

  let mutationUpserted = false;
  const mockTx = {
    inventory: {
      updateMany: async () => ({ count: 0 }),
    },
    stockMutation: {
      upsert: async () => {
        mutationUpserted = true;
      },
    },
  } as unknown as Prisma.TransactionClient;

  await assert.rejects(
    () => recordOutflow("prod-1", "wh-1", new Date("2026-12-01"), 2, mockTx),
    (err: unknown) =>
      err instanceof InsufficientStockError &&
      err.productId === "prod-1" &&
      err.warehouseId === "wh-1" &&
      err.requested === 2,
  );
  assert.equal(mutationUpserted, false);
});

test("Gate Stok dihapus total dan packing-scan tidak bisa di-bypass", () => {
  assert.equal(existsSync(new URL("./stock-gate.ts", import.meta.url)), false);
  assert.equal(
    existsSync(new URL("../app/api/inventory/stock-gate/route.ts", import.meta.url)),
    false,
  );

  const packingSrc = readFileSync(
    new URL("../app/api/packing-scan/route.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(packingSrc, /stock-gate|isStockGateOn|STOCK_GATE|allowNegative/);

  const invPageSrc = readFileSync(
    new URL("../app/(app)/inventory/page.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(invPageSrc, /stock-gate|Gate Stok|gateOn/);
});

test("endpoint mutasi manual & upload non-Shopee dinonaktifkan (410) tanpa menyentuh stok", () => {
  const disabledRoutes = [
    "../app/api/stock-mutations/route.ts",
    "../app/api/inventory/adjust/route.ts",
    "../app/api/upload/stock/route.ts",
    "../app/api/upload/gudang/route.ts",
    "../app/api/upload/scalev/route.ts",
    "../app/api/upload/sales/route.ts",
    "../app/api/upload/mengantar/route.ts",
  ];

  for (const relPath of disabledRoutes) {
    const src = readFileSync(new URL(relPath, import.meta.url), "utf8");
    assert.match(src, /status:\s*410/, `${relPath} harus mengembalikan HTTP 410`);
    assert.doesNotMatch(
      src,
      /recordOutflow|recordInflow|inventory\.upsert|inventory\.update/,
      `${relPath} tidak boleh memodifikasi stok`,
    );
  }
});

test("upload Shopee dan upload-helpers tidak punya direct outflow atau reverseOutflowsInRange", () => {
  const shopeeSrc = readFileSync(
    new URL("../app/api/upload/shopee/route.ts", import.meta.url),
    "utf8",
  );
  const helpersSrc = readFileSync(new URL("./upload-helpers.ts", import.meta.url), "utf8");

  assert.doesNotMatch(shopeeSrc, /recordOutflow|reverseOutflowsInRange|outflowMap|OUTFLOW_STATUSES/);
  assert.doesNotMatch(helpersSrc, /recordOutflow|reverseOutflowsInRange|allowNegative/);
});

test("import produk selalu inisialisasi stok 0 dan tidak menerima kolom stok awal", () => {
  const importSrc = readFileSync(new URL("../app/api/import/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(importSrc, /stock_kediri|stock_bogor|stock_depok|stockMovement\.create/);
  assert.match(importSrc, /quantity:\s*0/);
});

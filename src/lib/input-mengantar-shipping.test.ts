import assert from "node:assert/strict";
import test from "node:test";
import { scalevOrderIdsEligibleForShipped } from "./input-mengantar-shipping";

test("hanya order yang sudah mendapat resi Mengantar boleh menjadi kandidat shipped", () => {
  assert.deepEqual(
    scalevOrderIdsEligibleForShipped([
      { scalevOrderId: "order-ada-resi", resi: "JAW123" },
      { scalevOrderId: "order-tanpa-resi", resi: null },
      { scalevOrderId: "order-resi-kosong", resi: "   " },
      { scalevOrderId: "order-ada-resi", resi: "JAW123" },
    ]),
    ["order-ada-resi"],
  );
});

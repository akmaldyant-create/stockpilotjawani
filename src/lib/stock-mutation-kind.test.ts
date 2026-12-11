import assert from "node:assert/strict";
import test from "node:test";
import { mutationProductWhere, parseMutationKind } from "./stock-mutation-kind";

test("parseMutationKind defaults ke sellable dan memvalidasi consumable/all", () => {
  assert.equal(parseMutationKind(null), "sellable");
  assert.equal(parseMutationKind(undefined), "sellable");
  assert.equal(parseMutationKind("invalid"), "sellable");
  assert.equal(parseMutationKind("consumable"), "consumable");
  assert.equal(parseMutationKind("all"), "all");
});

test("mutationProductWhere memisahkan produk jualan dan kemasan", () => {
  assert.deepEqual(mutationProductWhere("sellable"), { isConsumable: false });
  assert.deepEqual(mutationProductWhere("consumable"), { isConsumable: true });
  assert.equal(mutationProductWhere("all"), undefined);
});

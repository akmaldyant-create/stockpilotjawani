import assert from "node:assert/strict";
import test from "node:test";
import {
  buildScalevMappingLookups,
  extractScalevOrderVariantLines,
  resolveScalevMappings,
} from "./scalev-mapping-resolve";

test("resolve mengutamakan variant_unique_id lalu fallback itemName", () => {
  const lookups = buildScalevMappingLookups([
    {
      itemName: "KOMPOR GUARD",
      scalevVariantUniqueId: "variant_aaa",
      qtyPerOrder: 1,
      product: { id: "p1", sku: "RMT-KOG" },
    },
    {
      itemName: "FACI LENS lama",
      scalevVariantUniqueId: null,
      qtyPerOrder: 2,
      product: { id: "p2", sku: "KCM-FCL" },
    },
  ]);

  assert.deepEqual(
    resolveScalevMappings(lookups, "variant_aaa", "nama beda sama sekali"),
    [{ id: "p1", sku: "RMT-KOG", qtyPerOrder: 1 }],
  );

  assert.deepEqual(
    resolveScalevMappings(lookups, null, "  Faci Lens Lama "),
    [{ id: "p2", sku: "KCM-FCL", qtyPerOrder: 2 }],
  );

  assert.equal(resolveScalevMappings(lookups, "variant_zzz", "tidak ada"), null);
});

test("extractScalevOrderVariantLines pakai variants ber-ID, fallback final_variants", () => {
  assert.deepEqual(
    extractScalevOrderVariantLines({
      variants: {
        "KOMPOR GUARD": {
          product: 1,
          quantity: 2,
          variant: 99,
          variant_unique_id: "variant_dvj",
        },
      },
      final_variants: { "KOMPOR GUARD": 9 },
    }),
    [{ itemName: "KOMPOR GUARD", scalevVariantUniqueId: "variant_dvj", quantity: 2 }],
  );

  assert.deepEqual(
    extractScalevOrderVariantLines({
      final_variants: { "Item CSV": 3 },
    }),
    [{ itemName: "Item CSV", scalevVariantUniqueId: null, quantity: 3 }],
  );
});

test("bundle: satu variant id memetakan banyak produk", () => {
  const lookups = buildScalevMappingLookups([
    {
      itemName: "BUNDLE A",
      scalevVariantUniqueId: "variant_bundle",
      qtyPerOrder: 1,
      product: { id: "p1", sku: "SKU-1" },
    },
    {
      itemName: "BUNDLE A",
      scalevVariantUniqueId: "variant_bundle",
      qtyPerOrder: 2,
      product: { id: "p2", sku: "SKU-2" },
    },
  ]);

  const hit = resolveScalevMappings(lookups, "variant_bundle", "BUNDLE A");
  assert.equal(hit?.length, 2);
  assert.deepEqual(
    hit?.map((p) => p.sku).sort(),
    ["SKU-1", "SKU-2"],
  );
});

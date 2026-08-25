import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { normalizeProductSku, productSchema } from "./validators";

test("menormalisasi SKU ke bentuk kanonik tanpa spasi tepi", () => {
  assert.equal(normalizeProductSku("  akh-hcs-ip 12  "), "AKH-HCS-IP 12");
  assert.equal(productSchema.parse({ sku: " kcm-ovl ", name: "Oval" }).sku, "KCM-OVL");
});

test("menolak SKU yang hanya berisi spasi", () => {
  assert.equal(productSchema.safeParse({ sku: "   ", name: "Kosong" }).success, false);
});

test("migration menggabungkan collision yang diaudit sebelum memasang unique index", async () => {
  const migration = await readFile(new URL(
    "../../prisma/migrations/20260825120000_enforce_normalized_product_sku/migration.sql",
    import.meta.url,
  ), "utf8");
  assert.match(migration, /Collision AKH-HCS-IP 12 berubah/);
  assert.match(migration, /quantity <> 0/);
  assert.match(migration, /UPDATE public\."GudangMapping"/);
  assert.match(migration, /CREATE UNIQUE INDEX "Product_sku_normalized_key"/);
  assert.match(migration, /upper\(btrim\(sku\)\)/);
  assert.doesNotMatch(migration, /cmoweonoo|cmoweqko/);
});

/**
 * Uji seed ke Postgres ephemeral lokal.
 * Guard tidak dilewati lewat env tersembunyi: tes ini memanggil seedPreviewData langsung.
 * CLI tetap menolak URL yang bukan branch preview (lihat scripts/smoke/seed-preview-guard.test.ts).
 *
 * Butuh SEED_TEST_DATABASE_URL dan SEED_TEST_DIRECT_URL yang menunjuk Postgres lokal,
 * bukan ref produksi atau branch preview sungguhan.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { compare } from "bcryptjs";
import { formatPreviewAccounts, PREVIEW_DB_REF, PRODUCTION_DB_REF, seedPreviewData } from "./seed-preview";

const databaseUrl = process.env.SEED_TEST_DATABASE_URL;
const password = "sandi-uji-lokal";

test("seed preview idempoten di Postgres lokal", { skip: databaseUrl ? false : "SEED_TEST_DATABASE_URL tidak di-set" }, async () => {
  if (!databaseUrl) return;
  if (databaseUrl.includes(PRODUCTION_DB_REF) || databaseUrl.includes(PREVIEW_DB_REF)) {
    throw new Error("SEED_TEST_DATABASE_URL tidak boleh menunjuk ref produksi atau branch preview");
  }
  process.env.DATABASE_URL = databaseUrl;
  process.env.DIRECT_URL = process.env.SEED_TEST_DIRECT_URL ?? databaseUrl;
  const db = new PrismaClient();
  try {
    const first = await seedPreviewData(db, password);
    const second = await seedPreviewData(db, password);
    assert.equal(formatPreviewAccounts(first).includes(password), false);
    assert.deepEqual(second.map((row) => row.email), first.map((row) => row.email));

    assert.equal(await db.warehouse.count({ where: { name: { in: ["Gudang Uji A", "Gudang Uji B"] } } }), 2);
    assert.equal(await db.user.count({ where: { email: { endsWith: "@uji.invalid" } } }), 7);
    assert.equal(await db.product.count({ where: { sku: { startsWith: "UJI-SKU-" } } }), 20);
    const sku = await db.product.findUnique({ where: { sku: "UJI-SKU-01" }, include: { inventory: true } });
    assert.equal(sku?.inventory.length, 2);
    assert.ok(sku?.inventory.some((row) => row.quantity === 0));

    const inactive = await db.user.findUnique({ where: { email: "nonaktif@uji.invalid" } });
    assert.equal(inactive?.isActive, false);
    assert.equal(await compare(password, inactive?.hashedPassword ?? ""), true);
    assert.equal(inactive?.plainPassword, null);

    for (const resi of ["uji-resi-kecil", "UJI%100_RESI", "UJI_RESI%002"]) {
      const row = await db.pendingReturn.findUnique({ where: { resi } });
      assert.ok(row, resi);
    }
    assert.equal(await db.outboundOrder.count({ where: { resi: { startsWith: "UJI-PACK-" } } }), 4);
    assert.ok(await db.dailySales.count({ where: { channel: "scalev" } }) >= 5);
    assert.equal(await db.inputMengantarHandlerMapping.count({ where: { scalevHandlerId: "uji-handler-1" } }), 1);

    const roles = new Set(first.map((row) => row.role));
    for (const role of ["OWNER", "WAREHOUSE_STAFF", "HEAD_ADVERTISER", "FINANCE", "STOCK_VIEWER"]) {
      assert.equal(roles.has(role as "OWNER"), true, role);
    }
    assert.equal(await db.user.count({ where: { email: "pemilik@uji.invalid" } }), 1);
  } finally {
    await db.$disconnect();
  }
});

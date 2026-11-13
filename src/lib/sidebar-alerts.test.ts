import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadSidebarAlertCounts, summarizeSidebarAlerts, type SidebarAlertRows } from "./sidebar-alerts";

const fixture: SidebarAlertRows = {
  negativeProducts: [{ productId: "p1" }, { productId: "p2" }],
  unmappedScalev: [{ itemName: "Sabun" }, { itemName: " sabun " }, { itemName: "Botol" }],
  unmappedGudang: [{ itemName: "SKU-1" }, { itemName: "SKU-2" }],
  unmappedShopee: [
    { skuInduk: "IND", namaVariasi: "Merah" },
    { skuInduk: "IND", namaVariasi: "Biru" },
  ],
  scalevMappings: [{ itemName: "sabun" }],
  gudangMappings: [{ gudangSku: "sku-1" }],
  shopeeMappings: [{ skuInduk: "ind", namaVariasi: "merah" }],
  pendingApprovals: 4,
  siapDiorder: 7,
};

test("badge sidebar pada fixture sama dengan agregasi lama", () => {
  // Sabun dan " sabun " sudah termap; Botol belum.
  // SKU-1 termap; SKU-2 belum. Variasi Merah termap; Biru belum. 1 + 1 + 1 = 3.
  // Badge Pembelian yang tampil adalah siapDiorder, bukan hitungan ROP.
  assert.deepEqual(summarizeSidebarAlerts(fixture), {
    pembelian: 0,
    stokMinus: 2,
    mapping: 3,
    pendingApprovals: 4,
    siapDiorder: 7,
  });
});

test("loader alert sidebar tidak menjalankan calculateRop dan mengembalikan angka fixture", async () => {
  const calls: { model: string; args: unknown }[] = [];
  const find = (model: string, rows: unknown) => ({
    findMany(args: object) {
      calls.push({ model, args });
      return Promise.resolve(rows);
    },
  });

  const db = {
    inventory: find("inventory", fixture.negativeProducts),
    unmappedItem: {
      findMany(args: object) {
        calls.push({ model: "unmappedItem", args });
        const source = (args as { where?: { source?: string | { in?: string[] } } }).where?.source;
        if (source === "gudang") return Promise.resolve(fixture.unmappedGudang);
        assert.deepEqual(source, { in: ["scalev", "mengantar"] });
        return Promise.resolve(fixture.unmappedScalev);
      },
    },
    unmappedShopeeItem: find("unmappedShopeeItem", fixture.unmappedShopee),
    scalevMapping: find("scalevMapping", fixture.scalevMappings),
    gudangMapping: find("gudangMapping", fixture.gudangMappings),
    shopeeMapping: find("shopeeMapping", fixture.shopeeMappings),
    purchaseOrder: {
      count(args: object) {
        calls.push({ model: "purchaseOrder", args });
        const status = (args as { where?: { status?: string } }).where?.status;
        if (status === "PENDING_APPROVAL") return Promise.resolve(fixture.pendingApprovals);
        if (status === "APPROVED") return Promise.resolve(fixture.siapDiorder);
        throw new Error(`status PO tidak dikenal: ${status}`);
      },
    },
    product: {
      findMany() {
        throw new Error("calculateRop tidak boleh memuat katalog");
      },
    },
    purchaseOrderItem: {
      groupBy() {
        throw new Error("groupBy ROP tidak boleh dijalankan");
      },
    },
  };

  const first = await loadSidebarAlertCounts(db);
  const second = await loadSidebarAlertCounts(db);

  assert.deepEqual(first, {
    pembelian: 0,
    stokMinus: 2,
    mapping: 3,
    pendingApprovals: 4,
    siapDiorder: 7,
  });
  assert.deepEqual(second, first);
  assert.equal(calls.length, 18);
  assert.deepEqual(
    calls.map((call) => call.model),
    [
      "inventory",
      "unmappedItem",
      "unmappedItem",
      "unmappedShopeeItem",
      "scalevMapping",
      "gudangMapping",
      "shopeeMapping",
      "purchaseOrder",
      "purchaseOrder",
      "inventory",
      "unmappedItem",
      "unmappedItem",
      "unmappedShopeeItem",
      "scalevMapping",
      "gudangMapping",
      "shopeeMapping",
      "purchaseOrder",
      "purchaseOrder",
    ],
  );
  assert.deepEqual(calls[0]?.args, {
    where: { quantity: { lt: 0 }, product: { isActive: true } },
    select: { productId: true },
    distinct: ["productId"],
  });
});

test("route sidebar tidak memanggil calculateRop", () => {
  const route = readFileSync(new URL("../app/api/sidebar-alerts/route.ts", import.meta.url), "utf8");
  const loader = readFileSync(new URL("./sidebar-alerts.ts", import.meta.url), "utf8");
  assert.match(route, /loadSidebarAlertCounts/);
  assert.doesNotMatch(route, /calculateRop\s*\(/);
  assert.doesNotMatch(loader, /calculateRop\s*\(/);
  assert.doesNotMatch(loader, /dailySales/);
});

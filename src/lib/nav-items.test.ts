import assert from "node:assert/strict";
import test from "node:test";
import type { UserRole } from "@prisma/client";
import { filterNavForRole, getBreadcrumbForPath, isNavActive } from "./nav-items";

test("OWNER melihat 4 seksi utama (12 item) + Panduan di footer", () => {
  const { sections, footerItems } = filterNavForRole("OWNER" as UserRole, undefined);
  assert.deepEqual(
    sections.map((s) => s.title),
    ["Operasional", "Inventaris", "Transaksi", "Integrasi & Sistem"]
  );
  const allLabels = sections.flatMap((s) => s.items.map((i) => i.label));
  assert.deepEqual(allLabels, [
    "Dashboard",
    "Packing & Retur",
    "Input Mengantar",
    "Stok",
    "Produk",
    "Transfer Stok",
    "Stock Opname",
    "Penjualan",
    "Pembelian",
    "Mapping",
    "Upload Data",
    "Pengaturan",
  ]);
  assert.deepEqual(footerItems.map((i) => i.label), ["Panduan"]);
});

test("WAREHOUSE_STAFF hanya melihat Packing & Retur, Transfer Stok, Stock Opname", () => {
  const { sections, footerItems } = filterNavForRole("WAREHOUSE_STAFF" as UserRole, undefined);
  assert.deepEqual(
    sections.flatMap((s) => s.items.map((i) => i.label)),
    ["Packing & Retur", "Transfer Stok", "Stock Opname"]
  );
  assert.equal(footerItems.length, 0);
});

test("HEAD_ADVERTISER melihat menu Approval yang langsung mengarah ke /approval", () => {
  const { sections } = filterNavForRole("HEAD_ADVERTISER" as UserRole, undefined);
  const items = sections.flatMap((s) => s.items);
  assert.equal(items.length, 1);
  assert.equal(items[0].label, "Approval");
  assert.equal(items[0].href, "/approval");
  assert.equal(items[0].alertKey, "approval");
});

test("STOCK_VIEWER hanya melihat Stok di seksi Inventaris", () => {
  const { sections, footerItems } = filterNavForRole("STOCK_VIEWER" as UserRole, ["products", "approval"]);
  const items = sections.flatMap((s) => s.items);
  assert.equal(items.length, 1);
  assert.equal(items[0].label, "Stok");
  assert.equal(items[0].href, "/inventory");
  assert.equal(footerItems.length, 0);
});

test("isNavActive menyalakan item gabungan pada semua sub-route terkait", () => {
  const { sections, footerItems } = filterNavForRole("OWNER" as UserRole, undefined);
  const allItems = [...sections.flatMap((s) => s.items), ...footerItems];
  const byId = (id: string) => allItems.find((i) => i.id === id)!;

  assert.equal(isNavActive("/packing-scan/retur/riwayat", byId("packing-retur"), allItems), true);
  assert.equal(isNavActive("/mutasi", byId("stok"), allItems), true);
  assert.equal(isNavActive("/audit", byId("stok"), allItems), true);
  assert.equal(isNavActive("/import", byId("produk"), allItems), true);
  assert.equal(isNavActive("/approval", byId("pembelian"), allItems), true);
  assert.equal(isNavActive("/settings/users", byId("pengaturan"), allItems), true);
  assert.equal(isNavActive("/mutasi", byId("produk"), allItems), false);
});

test("getBreadcrumbForPath mengembalikan jalur breadcrumb yang tepat", () => {
  const trail = getBreadcrumbForPath("/packing-scan/retur");
  assert.equal(trail.section, "Operasional");
  assert.deepEqual(trail.items, [
    { label: "Packing & Retur", href: "/packing-scan" },
    { label: "Scan Retur" },
  ]);

  const prodEdit = getBreadcrumbForPath("/products/abc-123/edit");
  assert.deepEqual(prodEdit.items, [
    { label: "Produk", href: "/products" },
    { label: "Edit Produk" },
  ]);
});

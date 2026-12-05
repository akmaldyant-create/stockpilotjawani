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
    "Kesehatan Stok",
    "Packing & Retur",
    "Input Mengantar",
    "Stok",
    "Produk",
    "Transfer Stok",
    "Stock Opname",
    "Pembelian",
    "Mapping",
    "Upload Data",
    "Pengaturan",
  ]);
  assert.deepEqual(footerItems.map((i) => i.label), ["Panduan"]);
});

test("WAREHOUSE_STAFF melihat menu gudang termasuk Pembelian (terima PO gudang) tanpa Approval", () => {
  const { sections, footerItems } = filterNavForRole("WAREHOUSE_STAFF" as UserRole, undefined);
  assert.deepEqual(
    sections.flatMap((s) => s.items.map((i) => i.label)),
    ["Packing & Retur", "Stok", "Transfer Stok", "Stock Opname", "Pembelian"]
  );
  assert.equal(footerItems.length, 0);
});

test("PACKER hanya melihat Packing & Retur", () => {
  const { sections, footerItems } = filterNavForRole("PACKER" as UserRole, undefined);
  assert.deepEqual(
    sections.flatMap((s) => s.items.map((i) => i.label)),
    ["Packing & Retur"]
  );
  assert.equal(footerItems.length, 0);
});

test("INPUT_STAFF hanya melihat Input Mengantar dan Stok", () => {
  const { sections, footerItems } = filterNavForRole("INPUT_STAFF" as UserRole, undefined);
  assert.deepEqual(
    sections.flatMap((s) => s.items.map((i) => i.label)),
    ["Input Mengantar", "Stok"]
  );
  assert.equal(footerItems.length, 0);
});

test("HEAD_ADVERTISER melihat Dashboard, Kesehatan Stok, Stok, dan Approval", () => {
  const { sections } = filterNavForRole("HEAD_ADVERTISER" as UserRole, undefined);
  const items = sections.flatMap((s) => s.items);
  assert.deepEqual(items.map((i) => i.label), ["Dashboard", "Kesehatan Stok", "Stok", "Approval"]);
  const approval = items.find((i) => i.label === "Approval")!;
  assert.equal(approval.href, "/approval");
  assert.equal(approval.alertKey, "approval");
});

test("FINANCE melihat Dashboard, Kesehatan Stok, Stok, dan Pembelian", () => {
  const { sections } = filterNavForRole("FINANCE" as UserRole, undefined);
  assert.deepEqual(
    sections.flatMap((s) => s.items.map((i) => i.label)),
    ["Dashboard", "Kesehatan Stok", "Stok", "Pembelian"]
  );
});

test("peran dengan page.dashboard tanpa cost.view tidak melihat Kesehatan Stok", () => {
  const { sections } = filterNavForRole(
    {
      roleKey: "CUSTOM_OPS",
      permissions: ["page.dashboard", "page.inventory"],
      warehouseScoped: false,
      warehouseId: null,
      roleActive: true,
    },
    undefined,
  );
  assert.deepEqual(
    sections.flatMap((s) => s.items.map((i) => i.label)),
    ["Dashboard", "Stok"]
  );
});

test("OPS_ADMIN melihat semua operasional harian tanpa Pengaturan/User Management dan tanpa Approval", () => {
  const { sections } = filterNavForRole("OPS_ADMIN" as UserRole, undefined);
  const items = sections.flatMap((s) => s.items);
  assert.equal(items.some((i) => i.id === "pengaturan"), true);
  assert.deepEqual(items.find((i) => i.id === "pengaturan")?.activeFeatures, ["scalev-stores"]);
  assert.deepEqual(items.find((i) => i.id === "pembelian")?.activeFeatures, ["pembelian"]);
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
  assert.equal(isNavActive("/settings/roles", byId("pengaturan"), allItems), true);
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

  const approvalTrail = getBreadcrumbForPath("/approval");
  assert.equal(approvalTrail.section, "Transaksi");
  assert.deepEqual(approvalTrail.items, [
    { label: "Pembelian", href: "/pembelian" },
    { label: "Perlu Persetujuan" },
  ]);

  const healthTrail = getBreadcrumbForPath("/kesehatan-stok");
  assert.equal(healthTrail.section, "Operasional");
  assert.deepEqual(healthTrail.items, [{ label: "Kesehatan Stok" }]);
});

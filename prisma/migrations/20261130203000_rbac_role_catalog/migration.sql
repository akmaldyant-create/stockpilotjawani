-- RBAC Fase 1 PR 1a: katalog peran dan izin. Additive.
-- Tidak mengubah enum UserRole. Tidak mengisi User.roleKey (tetap NULL).
-- DDL tabel/kolom/indeks/FK dihasilkan Prisma migrate diff (konvensi nama constraint).
-- CHECK, RLS, dan seed ditambahkan di atas DDL itu.
-- Empat peran legacy (nilai enum lama) disimpan builtin=true dan legacy=true:
-- mereka bukan peran custom. Label = ROLE_LABEL + ' (lama)'.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "roleKey" TEXT;

-- CreateTable
CREATE TABLE "RoleDefinition" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "builtin" BOOLEAN NOT NULL DEFAULT false,
    "legacy" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "assignableFromHq" BOOLEAN NOT NULL DEFAULT true,
    "warehouseScoped" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoleDefinition_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "roleKey" TEXT NOT NULL,
    "permission" TEXT NOT NULL,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleKey","permission")
);

-- CreateIndex
CREATE INDEX "User_roleKey_idx" ON "User"("roleKey");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_roleKey_fkey" FOREIGN KEY ("roleKey") REFERENCES "RoleDefinition"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_roleKey_fkey" FOREIGN KEY ("roleKey") REFERENCES "RoleDefinition"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- Kontrak roleKey Stokin: huruf besar, 2–32 karakter. Prisma tidak memodelkan CHECK.
ALTER TABLE "RoleDefinition" ADD CONSTRAINT "RoleDefinition_key_format" CHECK ("key" ~ '^[A-Z][A-Z0-9_]{1,31}$');

-- RLS menyala tanpa policy, sama seperti tabel lain: Data API anon/authenticated tidak membaca.
-- Koneksi Prisma (pemilik tabel) tidak terkena RLS selama FORCE ROW LEVEL SECURITY tidak dipakai.
ALTER TABLE "RoleDefinition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RolePermission" ENABLE ROW LEVEL SECURITY;

-- 11 peran: 7 katalog (OWNER..GUDANG_LUAR) + 4 legacy.
-- Kolom: key, label, description, builtin, legacy, active, assignableFromHq, warehouseScoped.
INSERT INTO "RoleDefinition" (
    "key",
    "label",
    "description",
    "builtin",
    "legacy",
    "active",
    "assignableFromHq",
    "warehouseScoped"
) VALUES
  ('OWNER', 'Admin', '', true, false, true, true, false),
  ('INVENTORY_CONTROL', 'Inventory Control', '', true, false, true, true, false),
  ('HEAD_ADVERTISER', 'Advertiser', '', true, false, true, true, false),
  ('FINANCE', 'Finance', '', true, false, true, true, false),
  ('OPS_ADMIN', 'Operasional', '', true, false, true, true, false),
  ('CS', 'CS', '', true, false, true, true, false),
  ('GUDANG_LUAR', 'Gudang luar', '', true, false, true, false, true),
  ('WAREHOUSE_STAFF', 'Staff Gudang (lama)', '', true, true, true, true, true),
  ('PACKER', 'Staff Packing (lama)', '', true, true, true, true, true),
  ('INPUT_STAFF', 'Staff Input (lama)', '', true, true, true, true, false),
  ('STOCK_VIEWER', 'Viewer Stok (lama)', '', true, true, true, true, false);

-- Seed izin. Peran lama mengikuti predikat yang ada di kode. Peran baru mengikuti daftar yang disetujui.
-- stock.mutate = POST /api/stock-mutations (isOpsOrAbove). opname.correct = koreksi SO satu kali (isOpsOrAbove).
-- Keduanya hanya OWNER dan OPS_ADMIN. Kolom permission tidak punya CHECK.
INSERT INTO "RolePermission" ("roleKey", "permission") VALUES
  ('OWNER', 'page.dashboard'),
  ('OWNER', 'page.packing-scan'),
  ('OWNER', 'page.input-mengantar'),
  ('OWNER', 'page.upload'),
  ('OWNER', 'page.inventory'),
  ('OWNER', 'page.products'),
  ('OWNER', 'page.mutasi'),
  ('OWNER', 'page.stock-opname'),
  ('OWNER', 'page.stock-transfer'),
  ('OWNER', 'page.sales'),
  ('OWNER', 'page.pembelian'),
  ('OWNER', 'page.approval'),
  ('OWNER', 'page.mapping'),
  ('OWNER', 'page.scalev-stores'),
  ('OWNER', 'page.import'),
  ('OWNER', 'page.panduan'),
  ('OWNER', 'page.audit'),
  ('OWNER', 'page.user-management'),
  ('OWNER', 'cost.view'),
  ('OWNER', 'po.create'),
  ('OWNER', 'po.approve'),
  ('OWNER', 'po.pay'),
  ('OWNER', 'po.receive'),
  ('OWNER', 'po.attach_invoice'),
  ('OWNER', 'po.attach_proof'),
  ('OWNER', 'po.delete'),
  ('OWNER', 'packing.scan'),
  ('OWNER', 'transfer.manage'),
  ('OWNER', 'transfer.delete'),
  ('OWNER', 'opname.manage'),
  ('OWNER', 'opname.correct'),
  ('OWNER', 'stock.adjust'),
  ('OWNER', 'stock.mutate'),
  ('OWNER', 'mengantar.input'),
  ('OWNER', 'master.manage'),
  ('OWNER', 'catalog.view'),
  ('OWNER', 'movements.view'),
  ('OWNER', 'warehouse.all'),
  ('OWNER', 'reorder.manage'),
  ('OWNER', 'users.manage'),
  ('OWNER', 'roles.manage'),
  ('OWNER', 'data.reset'),
  ('INVENTORY_CONTROL', 'page.dashboard'),
  ('INVENTORY_CONTROL', 'page.inventory'),
  ('INVENTORY_CONTROL', 'page.products'),
  ('INVENTORY_CONTROL', 'page.mutasi'),
  ('INVENTORY_CONTROL', 'page.pembelian'),
  ('INVENTORY_CONTROL', 'page.panduan'),
  ('INVENTORY_CONTROL', 'cost.view'),
  ('INVENTORY_CONTROL', 'po.create'),
  ('INVENTORY_CONTROL', 'po.attach_invoice'),
  ('INVENTORY_CONTROL', 'master.manage'),
  ('INVENTORY_CONTROL', 'catalog.view'),
  ('INVENTORY_CONTROL', 'movements.view'),
  ('INVENTORY_CONTROL', 'warehouse.all'),
  ('HEAD_ADVERTISER', 'page.dashboard'),
  ('HEAD_ADVERTISER', 'page.inventory'),
  ('HEAD_ADVERTISER', 'page.sales'),
  ('HEAD_ADVERTISER', 'page.approval'),
  ('HEAD_ADVERTISER', 'cost.view'),
  ('HEAD_ADVERTISER', 'po.approve'),
  ('HEAD_ADVERTISER', 'catalog.view'),
  ('HEAD_ADVERTISER', 'movements.view'),
  ('FINANCE', 'page.dashboard'),
  ('FINANCE', 'page.inventory'),
  ('FINANCE', 'page.mutasi'),
  ('FINANCE', 'page.sales'),
  ('FINANCE', 'page.pembelian'),
  ('FINANCE', 'cost.view'),
  ('FINANCE', 'po.pay'),
  ('FINANCE', 'po.attach_invoice'),
  ('FINANCE', 'po.attach_proof'),
  ('FINANCE', 'catalog.view'),
  ('FINANCE', 'movements.view'),
  ('OPS_ADMIN', 'page.dashboard'),
  ('OPS_ADMIN', 'page.packing-scan'),
  ('OPS_ADMIN', 'page.input-mengantar'),
  ('OPS_ADMIN', 'page.upload'),
  ('OPS_ADMIN', 'page.inventory'),
  ('OPS_ADMIN', 'page.products'),
  ('OPS_ADMIN', 'page.mutasi'),
  ('OPS_ADMIN', 'page.stock-opname'),
  ('OPS_ADMIN', 'page.stock-transfer'),
  ('OPS_ADMIN', 'page.sales'),
  ('OPS_ADMIN', 'page.pembelian'),
  ('OPS_ADMIN', 'page.mapping'),
  ('OPS_ADMIN', 'page.scalev-stores'),
  ('OPS_ADMIN', 'page.import'),
  ('OPS_ADMIN', 'page.panduan'),
  ('OPS_ADMIN', 'page.audit'),
  ('OPS_ADMIN', 'cost.view'),
  ('OPS_ADMIN', 'po.create'),
  ('OPS_ADMIN', 'po.receive'),
  ('OPS_ADMIN', 'po.attach_invoice'),
  ('OPS_ADMIN', 'packing.scan'),
  ('OPS_ADMIN', 'transfer.manage'),
  ('OPS_ADMIN', 'opname.manage'),
  ('OPS_ADMIN', 'opname.correct'),
  ('OPS_ADMIN', 'stock.adjust'),
  ('OPS_ADMIN', 'stock.mutate'),
  ('OPS_ADMIN', 'mengantar.input'),
  ('OPS_ADMIN', 'master.manage'),
  ('OPS_ADMIN', 'catalog.view'),
  ('OPS_ADMIN', 'movements.view'),
  ('OPS_ADMIN', 'warehouse.all'),
  ('CS', 'page.dashboard'),
  ('CS', 'page.inventory'),
  ('CS', 'page.sales'),
  ('CS', 'page.panduan'),
  ('CS', 'catalog.view'),
  ('GUDANG_LUAR', 'page.packing-scan'),
  ('GUDANG_LUAR', 'page.stock-opname'),
  ('GUDANG_LUAR', 'packing.scan'),
  ('GUDANG_LUAR', 'opname.manage'),
  ('WAREHOUSE_STAFF', 'page.packing-scan'),
  ('WAREHOUSE_STAFF', 'page.inventory'),
  ('WAREHOUSE_STAFF', 'page.mutasi'),
  ('WAREHOUSE_STAFF', 'page.stock-opname'),
  ('WAREHOUSE_STAFF', 'page.stock-transfer'),
  ('WAREHOUSE_STAFF', 'page.pembelian'),
  ('WAREHOUSE_STAFF', 'po.receive'),
  ('WAREHOUSE_STAFF', 'packing.scan'),
  ('WAREHOUSE_STAFF', 'transfer.manage'),
  ('WAREHOUSE_STAFF', 'opname.manage'),
  ('WAREHOUSE_STAFF', 'stock.adjust'),
  ('WAREHOUSE_STAFF', 'catalog.view'),
  ('WAREHOUSE_STAFF', 'movements.view'),
  ('PACKER', 'page.packing-scan'),
  ('PACKER', 'packing.scan'),
  ('INPUT_STAFF', 'page.input-mengantar'),
  ('INPUT_STAFF', 'page.inventory'),
  ('INPUT_STAFF', 'mengantar.input'),
  ('STOCK_VIEWER', 'page.inventory');

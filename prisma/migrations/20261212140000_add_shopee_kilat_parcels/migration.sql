-- Expand-first migration: tambah tabel konsinyasi Shopee Kilat & seed gudang virtual "Shopee Kilat".
-- Bersifat additive: tidak mengubah atau menghapus tabel/kolom yang sudah ada.

CREATE TYPE "ShopeeKilatStatus" AS ENUM ('PENDING_SEND', 'IN_CONSIGNMENT', 'SOLD', 'RETURNED_UNSOLD', 'RETURNED_RTS');

CREATE TABLE "ShopeeKilatParcel" (
    "id" TEXT NOT NULL,
    "resi" TEXT NOT NULL,
    "reservationNo" TEXT,
    "skuInduk" TEXT NOT NULL,
    "namaVariasi" TEXT NOT NULL,
    "rawQty" INTEGER NOT NULL DEFAULT 1,
    "fromWarehouseId" TEXT,
    "virtualWarehouseId" TEXT NOT NULL,
    "returnWarehouseId" TEXT,
    "status" "ShopeeKilatStatus" NOT NULL DEFAULT 'PENDING_SEND',
    "shopeeOrderNo" TEXT,
    "returnLogId" TEXT,
    "uploadedById" TEXT,
    "scannedById" TEXT,
    "packedByName" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "soldAt" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopeeKilatParcel_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ShopeeKilatParcelItem" (
    "id" TEXT NOT NULL,
    "parcelId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "ShopeeKilatParcelItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShopeeKilatParcel_resi_key" ON "ShopeeKilatParcel"("resi");
CREATE UNIQUE INDEX "ShopeeKilatParcel_returnLogId_key" ON "ShopeeKilatParcel"("returnLogId");
CREATE INDEX "ShopeeKilatParcel_status_idx" ON "ShopeeKilatParcel"("status");
CREATE INDEX "ShopeeKilatParcel_fromWarehouseId_idx" ON "ShopeeKilatParcel"("fromWarehouseId");
CREATE INDEX "ShopeeKilatParcel_virtualWarehouseId_idx" ON "ShopeeKilatParcel"("virtualWarehouseId");
CREATE INDEX "ShopeeKilatParcel_sentAt_idx" ON "ShopeeKilatParcel"("sentAt");
CREATE INDEX "ShopeeKilatParcel_reservationNo_idx" ON "ShopeeKilatParcel"("reservationNo");

CREATE INDEX "ShopeeKilatParcelItem_parcelId_idx" ON "ShopeeKilatParcelItem"("parcelId");
CREATE INDEX "ShopeeKilatParcelItem_productId_idx" ON "ShopeeKilatParcelItem"("productId");

ALTER TABLE "ShopeeKilatParcel"
    ADD CONSTRAINT "ShopeeKilatParcel_fromWarehouseId_fkey"
    FOREIGN KEY ("fromWarehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ShopeeKilatParcel"
    ADD CONSTRAINT "ShopeeKilatParcel_virtualWarehouseId_fkey"
    FOREIGN KEY ("virtualWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ShopeeKilatParcel"
    ADD CONSTRAINT "ShopeeKilatParcel_returnWarehouseId_fkey"
    FOREIGN KEY ("returnWarehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ShopeeKilatParcelItem"
    ADD CONSTRAINT "ShopeeKilatParcelItem_parcelId_fkey"
    FOREIGN KEY ("parcelId") REFERENCES "ShopeeKilatParcel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ShopeeKilatParcelItem"
    ADD CONSTRAINT "ShopeeKilatParcelItem_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Warehouse" ("id", "name", "city", "address", "isActive", "createdAt", "updatedAt")
VALUES (
    'wh_shopee_kilat',
    'Shopee Kilat',
    'Virtual / Hub Shopee',
    'Gudang konsinyasi virtual Shopee Pengiriman Kilat',
    true,
    NOW(),
    NOW()
)
ON CONFLICT ("name") DO NOTHING;

-- Pesanan Shopee boleh mengantre tanpa gudang. Gudang diisi saat scan packing.
ALTER TABLE "OutboundOrder" ALTER COLUMN "warehouseId" DROP NOT NULL;

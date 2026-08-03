-- Siklus kerja Input Mengantar dan alokasi lunak yang dijembatani ke Packing lewat resi.
-- Inventory tetap hanya berubah saat scan Packing; tabel ini mencegah stok yang sedang
-- menunggu Packing dialokasikan kembali pada siklus berikutnya.
CREATE TABLE "InputMengantarRun" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "closeReason" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "InputMengantarRun_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "InputMengantarOrder" ADD COLUMN "runId" TEXT;

CREATE TABLE "InputMengantarAllocation" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "scalevOrderId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "resi" TEXT,
    "warehouseId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ALLOCATED',
    "releaseReason" TEXT,
    "allocatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "awaitingPackingAt" TIMESTAMP(3),
    "packedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    CONSTRAINT "InputMengantarAllocation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "InputMengantarAllocationItem" (
    "id" TEXT NOT NULL,
    "allocationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "InputMengantarAllocationItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "InputMengantarRun_status_idx" ON "InputMengantarRun"("status");
CREATE INDEX "InputMengantarRun_startedAt_idx" ON "InputMengantarRun"("startedAt");
CREATE INDEX "InputMengantarOrder_runId_idx" ON "InputMengantarOrder"("runId");
CREATE UNIQUE INDEX "InputMengantarAllocation_resi_key" ON "InputMengantarAllocation"("resi");
CREATE UNIQUE INDEX "InputMengantarAllocation_runId_scalevOrderId_key" ON "InputMengantarAllocation"("runId", "scalevOrderId");
CREATE INDEX "InputMengantarAllocation_scalevOrderId_idx" ON "InputMengantarAllocation"("scalevOrderId");
CREATE INDEX "InputMengantarAllocation_status_idx" ON "InputMengantarAllocation"("status");
CREATE INDEX "InputMengantarAllocation_warehouseId_status_idx" ON "InputMengantarAllocation"("warehouseId", "status");
CREATE UNIQUE INDEX "InputMengantarAllocationItem_allocationId_productId_key" ON "InputMengantarAllocationItem"("allocationId", "productId");
CREATE INDEX "InputMengantarAllocationItem_productId_idx" ON "InputMengantarAllocationItem"("productId");

ALTER TABLE "InputMengantarOrder"
ADD CONSTRAINT "InputMengantarOrder_runId_fkey"
FOREIGN KEY ("runId") REFERENCES "InputMengantarRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "InputMengantarAllocation"
ADD CONSTRAINT "InputMengantarAllocation_runId_fkey"
FOREIGN KEY ("runId") REFERENCES "InputMengantarRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InputMengantarAllocationItem"
ADD CONSTRAINT "InputMengantarAllocationItem_allocationId_fkey"
FOREIGN KEY ("allocationId") REFERENCES "InputMengantarAllocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

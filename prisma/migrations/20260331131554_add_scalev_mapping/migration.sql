-- CreateTable
CREATE TABLE "ScalevMapping" (
    "id" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScalevMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ScalevMapping_itemName_key" ON "ScalevMapping"("itemName");

-- CreateIndex
CREATE INDEX "ScalevMapping_itemName_idx" ON "ScalevMapping"("itemName");

-- CreateIndex
CREATE INDEX "ScalevMapping_productId_idx" ON "ScalevMapping"("productId");

-- AddForeignKey
ALTER TABLE "ScalevMapping" ADD CONSTRAINT "ScalevMapping_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

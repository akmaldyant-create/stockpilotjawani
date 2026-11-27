import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { dbContext } from "@/lib/prisma";
import { calculateRop, type RopResult } from "@/lib/rop";

/**
 * Referensi calculateRop sebelum inventory dan sales dipecah dari `include`.
 * Hanya hidup di tes. Bentuk keluaran harus sama dengan implementasi baru.
 */
const BUFFER_DAYS = { rising: 7, stable: 5, falling: 2 } as const;
const VELOCITY_SPIKE_RATIO = 1.5;

type LegacyProduct = {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  leadTimeDays: number;
  reorderEnabled: boolean;
  inventory: { quantity: number; warehouse: { name: string } }[];
  dailySales: { date: Date; quantity: number }[];
};

function calculateRopLegacy(
  products: LegacyProduct[],
  poByProduct: Map<string, number>,
  pendingByProduct: Map<string, number>,
): RopResult[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const fourteenDaysAgo = new Date(today);
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const threeDaysAgo = new Date(today);
  threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);

  return products.map((product) => {
    const salesData = product.dailySales;
    const daysWithData = salesData.length;
    const sales3d = salesData.filter((s) => new Date(s.date) >= threeDaysAgo);
    const sales7d = salesData.filter((s) => new Date(s.date) >= sevenDaysAgo);
    const sales14d = salesData.filter((s) => new Date(s.date) >= fourteenDaysAgo);
    const total3d = sales3d.reduce((sum, s) => sum + s.quantity, 0);
    const total7d = sales7d.reduce((sum, s) => sum + s.quantity, 0);
    const total14d = sales14d.reduce((sum, s) => sum + s.quantity, 0);
    const total30d = salesData.reduce((sum, s) => sum + s.quantity, 0);
    const avg3d = total3d / 3;
    const avg7d = total7d / 7;
    const avg14d = total14d / 14;
    const avg30d = daysWithData > 0 ? total30d / 30 : 0;

    let weightedSum = 0;
    for (const sale of salesData) {
      const saleDate = new Date(sale.date);
      const daysAgo = Math.floor((today.getTime() - saleDate.getTime()) / (1000 * 60 * 60 * 24));
      const weight = daysAgo <= 7 ? 3 : daysAgo <= 14 ? 2 : 1;
      weightedSum += sale.quantity * weight;
    }
    const weightedDays = Math.min(sales7d.length, 7) * 3
      + Math.min(sales14d.length - sales7d.length, 7) * 2
      + Math.max(daysWithData - sales14d.length, 0) * 1;
    const smartAvg = weightedDays > 0 ? weightedSum / weightedDays : 0;

    let momentum: RopResult["momentum"] = "stable";
    if (avg14d > 0) {
      const ratio = avg7d / avg14d;
      if (ratio > 1.2) momentum = "rising";
      else if (ratio < 0.8) momentum = "falling";
    } else if (avg7d > 0) {
      momentum = "rising";
    }

    const leadTime = product.leadTimeDays;
    const totalStock = product.inventory.reduce((sum, inv) => sum + inv.quantity, 0);
    const poActiveQty = poByProduct.get(product.id) ?? 0;
    const poPendingQty = pendingByProduct.get(product.id) ?? 0;
    const effectiveStock = totalStock + poActiveQty;
    const reorderEnabled = product.reorderEnabled;
    const hadRecentStockout = totalStock === 0;

    let velocity: number;
    if (momentum === "rising") velocity = Math.max(smartAvg, avg3d);
    else if (momentum === "falling") velocity = hadRecentStockout ? smartAvg : Math.min(smartAvg, avg3d);
    else velocity = smartAvg;

    const bufferDays = BUFFER_DAYS[momentum];
    const coverageDays = leadTime + bufferDays;
    const isColdStart = daysWithData > 0 && daysWithData < 7;
    const targetStock = isColdStart ? velocity * (leadTime + 2) : velocity * coverageDays;
    const rop = velocity * leadTime;

    let orderQty: number;
    if (!reorderEnabled) orderQty = 0;
    else if (daysWithData === 0) orderQty = 0;
    else if (effectiveStock > rop) orderQty = 0;
    else orderQty = Math.ceil(Math.max(0, targetStock - effectiveStock));

    const doi = smartAvg > 0 ? totalStock / smartAvg : (totalStock > 0 ? 999 : 0);
    let status: RopResult["status"];
    if (daysWithData === 0) status = "NO_DATA";
    else if (!reorderEnabled) status = "PAUSED";
    else if (totalStock === 0) status = "OUT_OF_STOCK";
    else if (orderQty > 0) status = "REORDER";
    else if (momentum === "falling" && doi > 20) status = "SLOW_MOVING";
    else if (doi > 30) status = "OVERSTOCK";
    else status = "OK";

    const adOffHint = reorderEnabled && avg3d === 0 && momentum === "falling" && totalStock > 0 && daysWithData > 0;
    const resumeHint = !reorderEnabled && avg3d > 0;
    const velocitySpikeHint = reorderEnabled && smartAvg > 0 && avg3d > smartAvg * VELOCITY_SPIKE_RATIO && daysWithData >= 7;

    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      leadTimeDays: leadTime,
      smartAvg,
      avg3d,
      avg7d,
      avg14d,
      avg30d,
      velocity,
      rop,
      orderQty,
      poActiveQty,
      poPendingQty,
      targetDays: coverageDays,
      totalStock,
      stockByWarehouse: product.inventory.map((inv) => ({
        warehouseName: inv.warehouse.name,
        quantity: inv.quantity,
      })),
      status,
      momentum,
      reorderEnabled,
      adOffHint,
      resumeHint,
      velocitySpikeHint,
    };
  });
}

type ProductFixture = {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  leadTimeDays: number;
  reorderEnabled: boolean;
  isActive: boolean;
};

type InventoryFixture = { productId: string; warehouseId: string; quantity: number };
type SaleFixture = { productId: string; date: Date; quantity: number };
type PoFixture = { productId: string; quantity: number };

function daysAgo(n: number): Date {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  day.setDate(day.getDate() - n);
  return day;
}

function byName<T extends { name: string }>(a: T, b: T): number {
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}

function buildFixture() {
  const products: ProductFixture[] = [
    { id: "zebra", sku: "ZBRA", name: "Zebra", category: "X", unit: "pcs", leadTimeDays: 9, reorderEnabled: true, isActive: false },
    { id: "nangka", sku: "NGK", name: "Nangka", category: null, unit: "pcs", leadTimeDays: 4, reorderEnabled: true, isActive: true },
    { id: "mangga", sku: "MGG", name: "Mangga", category: "Buah", unit: "pack", leadTimeDays: 5, reorderEnabled: true, isActive: true },
    { id: "kelapa", sku: "KLP", name: "Kelapa", category: "Buah", unit: "pcs", leadTimeDays: 6, reorderEnabled: true, isActive: true },
    { id: "jeruk", sku: "JRK", name: "Jeruk", category: "Buah", unit: "pcs", leadTimeDays: 5, reorderEnabled: true, isActive: true },
    { id: "durian", sku: "DRN", name: "Durian", category: "Buah", unit: "pcs", leadTimeDays: 2, reorderEnabled: true, isActive: true },
    { id: "ceri", sku: "CRI", name: "Ceri", category: null, unit: "pcs", leadTimeDays: 5, reorderEnabled: true, isActive: true },
    { id: "belimbing", sku: "BLB", name: "Belimbing", category: "Buah", unit: "ikat", leadTimeDays: 3, reorderEnabled: false, isActive: true },
    { id: "apel", sku: "APL", name: "Apel", category: null, unit: "pcs", leadTimeDays: 7, reorderEnabled: true, isActive: true },
  ];
  const warehouses = [
    { id: "w-depok", name: "Depok" },
    { id: "w-kediri", name: "Kediri" },
    { id: "w-bogor", name: "Bogor" },
  ];
  const inventory: InventoryFixture[] = [
    { productId: "apel", warehouseId: "w-depok", quantity: 0 },
    { productId: "apel", warehouseId: "w-kediri", quantity: 4 },
    { productId: "belimbing", warehouseId: "w-bogor", quantity: 2 },
    { productId: "durian", warehouseId: "w-kediri", quantity: 1 },
    { productId: "jeruk", warehouseId: "w-kediri", quantity: 80 },
    { productId: "jeruk", warehouseId: "w-bogor", quantity: 40 },
    { productId: "kelapa", warehouseId: "w-kediri", quantity: 500 },
    { productId: "mangga", warehouseId: "w-bogor", quantity: 10 },
    { productId: "mangga", warehouseId: "w-depok", quantity: 0 },
    { productId: "nangka", warehouseId: "w-kediri", quantity: 2 },
    { productId: "zebra", warehouseId: "w-kediri", quantity: 999 },
  ];
  const sales: SaleFixture[] = [
    { productId: "apel", date: daysAgo(40), quantity: 50 },
    { productId: "belimbing", date: daysAgo(1), quantity: 6 },
    { productId: "ceri", date: daysAgo(1), quantity: 3 },
    { productId: "ceri", date: daysAgo(6), quantity: 2 },
    { productId: "ceri", date: daysAgo(12), quantity: 2 },
    { productId: "ceri", date: daysAgo(20), quantity: 1 },
    { productId: "durian", date: daysAgo(0), quantity: 9 },
    { productId: "durian", date: daysAgo(0), quantity: 4 },
    { productId: "durian", date: daysAgo(1), quantity: 8 },
    { productId: "durian", date: daysAgo(2), quantity: 7 },
    { productId: "durian", date: daysAgo(5), quantity: 2 },
    { productId: "durian", date: daysAgo(8), quantity: 1 },
    { productId: "durian", date: daysAgo(10), quantity: 1 },
    { productId: "durian", date: daysAgo(16), quantity: 1 },
    { productId: "jeruk", date: daysAgo(10), quantity: 6 },
    { productId: "jeruk", date: daysAgo(12), quantity: 8 },
    { productId: "jeruk", date: daysAgo(18), quantity: 9 },
    { productId: "jeruk", date: daysAgo(22), quantity: 4 },
    { productId: "kelapa", date: daysAgo(1), quantity: 2 },
    { productId: "kelapa", date: daysAgo(4), quantity: 2 },
    { productId: "kelapa", date: daysAgo(8), quantity: 2 },
    { productId: "kelapa", date: daysAgo(13), quantity: 2 },
    { productId: "kelapa", date: daysAgo(20), quantity: 2 },
    { productId: "mangga", date: daysAgo(30), quantity: 4 },
    { productId: "mangga", date: daysAgo(2), quantity: 2 },
    { productId: "mangga", date: daysAgo(6), quantity: 2 },
    { productId: "mangga", date: daysAgo(11), quantity: 2 },
    { productId: "mangga", date: daysAgo(19), quantity: 1 },
    { productId: "nangka", date: daysAgo(1), quantity: 1 },
    { productId: "nangka", date: daysAgo(2), quantity: 2 },
    { productId: "nangka", date: daysAgo(4), quantity: 1 },
    { productId: "zebra", date: daysAgo(1), quantity: 80 },
  ];
  const activePOs: PoFixture[] = [
    { productId: "ceri", quantity: 8 },
    { productId: "zebra", quantity: 50 },
  ];
  const pendingPOs: PoFixture[] = [
    { productId: "durian", quantity: 4 },
    { productId: "zebra", quantity: 100 },
  ];
  return { products, warehouses, inventory, sales, activePOs, pendingPOs };
}

function nestLikeInclude(fixture: ReturnType<typeof buildFixture>): LegacyProduct[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const thirtyDaysAgo = new Date(today);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const warehouseName = new Map(fixture.warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  return fixture.products
    .filter((product) => product.isActive)
    .sort(byName)
    .map((product) => ({
      id: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      leadTimeDays: product.leadTimeDays,
      reorderEnabled: product.reorderEnabled,
      inventory: fixture.inventory
        .filter((row) => row.productId === product.id)
        .map((row) => ({
          quantity: row.quantity,
          warehouse: { name: warehouseName.get(row.warehouseId) ?? "" },
        })),
      dailySales: fixture.sales
        .filter((row) => row.productId === product.id && row.date >= thirtyDaysAgo)
        .map((row) => ({ date: row.date, quantity: row.quantity })),
    }));
}

function maxArrayLength(value: unknown): number {
  if (Array.isArray(value)) {
    return Math.max(value.length, ...value.map(maxArrayLength));
  }
  if (value && typeof value === "object") {
    return Math.max(0, ...Object.values(value).map(maxArrayLength));
  }
  return 0;
}

test("calculateRop baru sama dengan referensi include pada fixture yang sama", async () => {
  const fixture = buildFixture();
  const calls: { op: string; args: unknown }[] = [];
  const productById = new Map(fixture.products.map((product) => [product.id, product]));
  const db = {
    purchaseOrderItem: {
      groupBy(args: { where: { purchaseOrder: { status: { in: string[] } } } }) {
        calls.push({ op: "purchaseOrderItem.groupBy", args });
        const key = [...args.where.purchaseOrder.status.in].sort().join(",");
        const rows = key === "ORDERED,PAID"
          ? fixture.activePOs
          : key === "APPROVED,PENDING_APPROVAL"
            ? fixture.pendingPOs
            : null;
        if (!rows) throw new Error(`groupBy tidak dikenal: ${key}`);
        return Promise.resolve(rows.map((row) => ({ productId: row.productId, _sum: { quantity: row.quantity } })));
      },
    },
    product: {
      findMany(args: { where?: { isActive?: boolean }; orderBy?: { name?: "asc" | "desc" } }) {
        calls.push({ op: "product.findMany", args });
        let rows = fixture.products.filter((product) => args.where?.isActive === undefined || product.isActive === args.where.isActive);
        if (args.orderBy?.name === "asc") rows = [...rows].sort(byName);
        return Promise.resolve(rows.map((product) => ({
          id: product.id,
          sku: product.sku,
          name: product.name,
          category: product.category,
          unit: product.unit,
          leadTimeDays: product.leadTimeDays,
          reorderEnabled: product.reorderEnabled,
        })));
      },
    },
    inventory: {
      findMany(args: { where?: { product?: { isActive?: boolean } } }) {
        calls.push({ op: "inventory.findMany", args });
        const activeOnly = args.where?.product?.isActive === true;
        return Promise.resolve(fixture.inventory.filter((row) => !activeOnly || productById.get(row.productId)?.isActive));
      },
    },
    warehouse: {
      findMany(args: unknown) {
        calls.push({ op: "warehouse.findMany", args });
        return Promise.resolve(fixture.warehouses.map((warehouse) => ({ id: warehouse.id, name: warehouse.name })));
      },
    },
    dailySales: {
      findMany(args: { where?: { product?: { isActive?: boolean }; date?: { gte?: Date } } }) {
        calls.push({ op: "dailySales.findMany", args });
        const activeOnly = args.where?.product?.isActive === true;
        const gte = args.where?.date?.gte;
        return Promise.resolve(
          fixture.sales
            .filter((sale) => {
              if (activeOnly && !productById.get(sale.productId)?.isActive) return false;
              if (gte && sale.date < gte) return false;
              return true;
            })
            .map((sale) => ({ productId: sale.productId, date: sale.date, quantity: sale.quantity })),
        );
      },
    },
  };

  const nested = nestLikeInclude(fixture);
  const poByProduct = new Map(fixture.activePOs.map((row) => [row.productId, row.quantity]));
  const pendingByProduct = new Map(fixture.pendingPOs.map((row) => [row.productId, row.quantity]));
  const legacy = calculateRopLegacy(nested, poByProduct, pendingByProduct);
  const actual = await dbContext.run(db as unknown as PrismaClient, () => calculateRop());

  assert.deepEqual(actual, legacy);
  assert.deepEqual(actual.map((row) => row.sku), ["APL", "BLB", "CRI", "DRN", "JRK", "KLP", "MGG", "NGK"]);
  assert.equal(actual.some((row) => row.sku === "ZBRA"), false);

  const apel = actual.find((row) => row.sku === "APL");
  assert.ok(apel);
  assert.equal(apel.status, "NO_DATA");
  assert.equal(apel.orderQty, 0);
  assert.equal(apel.totalStock, 4);
  assert.equal(apel.poActiveQty, 0);
  assert.equal(apel.smartAvg, 0);
  assert.deepEqual(apel.stockByWarehouse, [
    { warehouseName: "Depok", quantity: 0 },
    { warehouseName: "Kediri", quantity: 4 },
  ]);

  const belimbing = actual.find((row) => row.sku === "BLB");
  assert.equal(belimbing?.status, "PAUSED");
  assert.equal(belimbing?.resumeHint, true);
  assert.equal(belimbing?.orderQty, 0);

  const ceri = actual.find((row) => row.sku === "CRI");
  assert.equal(ceri?.status, "OUT_OF_STOCK");
  assert.equal(ceri?.totalStock, 0);
  assert.equal(ceri?.poActiveQty, 8);
  assert.equal(ceri?.poPendingQty, 0);

  const durian = actual.find((row) => row.sku === "DRN");
  assert.equal(durian?.poPendingQty, 4);
  assert.equal(durian?.poActiveQty, 0);

  assert.deepEqual(calls.map((call) => call.op), [
    "purchaseOrderItem.groupBy",
    "purchaseOrderItem.groupBy",
    "product.findMany",
    "inventory.findMany",
    "warehouse.findMany",
    "dailySales.findMany",
  ]);
  for (const call of calls) {
    assert.ok(maxArrayLength(call.args) < 1_000, `${call.op} membawa daftar id`);
  }
});

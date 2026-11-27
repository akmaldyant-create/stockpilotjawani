import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { dbContext } from "@/lib/prisma";
import { summarizeReceived, type ReceivedPoInput } from "@/lib/supplier-performance";
import { assembleSupplierPerformance, loadSupplierPerformance } from "@/lib/supplier-performance-load";

type SupplierFixture = {
  id: string;
  name: string;
  contact: string | null;
  shopeeUrl: string | null;
  note: string | null;
};

type OrderFixture = {
  id: string;
  supplierId: string | null;
  poNumber: string;
  orderDate: Date;
  receivedDate: Date | null;
  status: "RECEIVED" | "ORDERED";
};

type ItemFixture = {
  purchaseOrderId: string;
  quantity: number;
  receivedQty: number | null;
  damagedQty: number;
  productId: string;
};

type ProductFixture = { id: string; sku: string; name: string };

/**
 * Pemetaan route lama: supplier diurutkan nama, PO diterima lewat relasi supplier,
 * item mengikuti urutan query, lalu summarizeReceived.
 */
function legacySupplierPerformance(input: {
  suppliers: SupplierFixture[];
  orders: OrderFixture[];
  items: ItemFixture[];
  products: ProductFixture[];
}) {
  const productById = new Map(input.products.map((product) => [product.id, product]));
  const suppliers = [...input.suppliers].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return suppliers.map((supplier) => {
    const pos: ReceivedPoInput[] = input.orders
      .filter((order) => order.status === "RECEIVED" && order.supplierId === supplier.id)
      .map((order) => ({
        id: order.id,
        poNumber: order.poNumber,
        orderDate: order.orderDate,
        receivedDate: order.receivedDate,
        items: input.items
          .filter((item) => item.purchaseOrderId === order.id)
          .map((item) => {
            const product = productById.get(item.productId);
            if (!product) throw new Error(`produk ${item.productId} hilang`);
            return {
              quantity: item.quantity,
              receivedQty: item.receivedQty,
              damagedQty: item.damagedQty,
              sku: product.sku,
              name: product.name,
            };
          }),
      }));
    return {
      id: supplier.id,
      name: supplier.name,
      contact: supplier.contact,
      shopeeUrl: supplier.shopeeUrl,
      note: supplier.note,
      ...summarizeReceived(pos),
    };
  });
}

function buildFixture() {
  const day = (iso: string) => new Date(iso);
  const suppliers: SupplierFixture[] = [
    { id: "s-gamma", name: "Gamma", contact: null, shopeeUrl: null, note: null },
    { id: "s-beta", name: "Beta", contact: "0813", shopeeUrl: null, note: "lambat" },
    { id: "s-alfa", name: "Alfa", contact: "0812", shopeeUrl: "https://shopee.example/alfa", note: null },
  ];
  const products: ProductFixture[] = [
    { id: "p1", sku: "KCM", name: "Kacamata" },
    { id: "p2", sku: "BOT", name: "Botol" },
    { id: "p-unused", sku: "ZZZ", name: "Tidak Dipakai" },
  ];
  const orders: OrderFixture[] = [
    { id: "po-1", supplierId: "s-alfa", poNumber: "PO-1", orderDate: day("2026-05-01T00:00:00.000Z"), receivedDate: day("2026-05-06T00:00:00.000Z"), status: "RECEIVED" },
    { id: "po-2", supplierId: "s-alfa", poNumber: "PO-2", orderDate: day("2026-05-01T00:00:00.000Z"), receivedDate: day("2026-05-08T00:00:00.000Z"), status: "RECEIVED" },
    { id: "po-3", supplierId: "s-beta", poNumber: "PO-3", orderDate: day("2026-06-01T00:00:00.000Z"), receivedDate: day("2026-06-04T00:00:00.000Z"), status: "RECEIVED" },
    { id: "po-4", supplierId: "s-beta", poNumber: "PO-4", orderDate: day("2026-06-02T00:00:00.000Z"), receivedDate: null, status: "RECEIVED" },
    { id: "po-orphan", supplierId: null, poNumber: "PO-ORPHAN", orderDate: day("2026-04-01T00:00:00.000Z"), receivedDate: day("2026-04-20T00:00:00.000Z"), status: "RECEIVED" },
    { id: "po-open", supplierId: "s-alfa", poNumber: "PO-OPEN", orderDate: day("2026-05-01T00:00:00.000Z"), receivedDate: null, status: "ORDERED" },
  ];
  const items: ItemFixture[] = [
    { purchaseOrderId: "po-1", quantity: 10, receivedQty: 8, damagedQty: 1, productId: "p1" },
    { purchaseOrderId: "po-1", quantity: 0, receivedQty: 0, damagedQty: 0, productId: "p2" },
    { purchaseOrderId: "po-2", quantity: 5, receivedQty: 3, damagedQty: 1, productId: "p1" },
    { purchaseOrderId: "po-3", quantity: 4, receivedQty: 4, damagedQty: 0, productId: "p2" },
    { purchaseOrderId: "po-4", quantity: 3, receivedQty: null, damagedQty: 0, productId: "p2" },
    { purchaseOrderId: "po-orphan", quantity: 1000, receivedQty: 0, damagedQty: 0, productId: "p1" },
    { purchaseOrderId: "po-open", quantity: 5000, receivedQty: 0, damagedQty: 0, productId: "p1" },
  ];
  return { suppliers, products, orders, items };
}

test("performa supplier baru sama dengan pemetaan include lama", async () => {
  const fixture = buildFixture();
  const calls: string[] = [];
  const orderById = new Map(fixture.orders.map((order) => [order.id, order]));
  const db = {
    supplier: {
      findMany(args: { orderBy?: { name?: "asc" | "desc" } }) {
        calls.push("supplier.findMany");
        const rows = [...fixture.suppliers];
        if (args.orderBy?.name === "asc") rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        return Promise.resolve(rows);
      },
    },
    purchaseOrder: {
      findMany(args: { where?: { status?: string } }) {
        calls.push("purchaseOrder.findMany");
        const status = args.where?.status;
        return Promise.resolve(
          fixture.orders
            .filter((order) => status === undefined || order.status === status)
            .map((order) => ({
              id: order.id,
              supplierId: order.supplierId,
              poNumber: order.poNumber,
              orderDate: order.orderDate,
              receivedDate: order.receivedDate,
            })),
        );
      },
    },
    purchaseOrderItem: {
      findMany(args: { where?: { purchaseOrder?: { status?: string }; purchaseOrderId?: { in?: string[] } } }) {
        calls.push("purchaseOrderItem.findMany");
        if (args.where?.purchaseOrderId?.in && args.where.purchaseOrderId.in.length > 1_000) {
          throw new Error("daftar id item terlalu panjang");
        }
        const status = args.where?.purchaseOrder?.status;
        return Promise.resolve(
          fixture.items.filter((item) => {
            if (!status) return true;
            return orderById.get(item.purchaseOrderId)?.status === status;
          }),
        );
      },
    },
    product: {
      findMany(args: { where?: { id?: { in?: string[] } } }) {
        calls.push("product.findMany");
        const ids = args.where?.id?.in;
        if (ids && ids.length > 1_000) throw new Error("daftar id produk terlalu panjang");
        return Promise.resolve(ids ? fixture.products.filter((product) => ids.includes(product.id)) : fixture.products);
      },
    },
  };

  const legacy = legacySupplierPerformance(fixture);
  const actual = await dbContext.run(db as unknown as PrismaClient, () => loadSupplierPerformance());

  assert.deepEqual(actual, legacy);
  assert.deepEqual(actual.map((row) => row.name), ["Alfa", "Beta", "Gamma"]);
  const alfa = actual[0];
  assert.ok(alfa);
  assert.equal(alfa.receivedCount, 2);
  assert.equal(alfa.orderedQty, 15);
  assert.equal(alfa.stockedQty, 11);
  assert.equal(alfa.gapQty, 4);
  assert.equal(alfa.damagedQty, 2);
  assert.equal(alfa.medianLeadDays, 6);
  assert.equal(alfa.meanLeadDays, 6);
  assert.deepEqual(alfa.gapPos.map((po) => po.poNumber), ["PO-1", "PO-2"]);
  assert.deepEqual(alfa.skus.map((sku) => sku.sku), ["BOT", "KCM"]);
  assert.equal(alfa.contact, "0812");
  assert.equal(actual[1]?.receivedCount, 2);
  assert.equal(actual[1]?.gapQty, 0);
  assert.equal(actual[2]?.receivedCount, 0);
  assert.equal(actual.some((row) => row.gapQty >= 1000), false);
  assert.deepEqual(calls, [
    "supplier.findMany",
    "purchaseOrder.findMany",
    "purchaseOrderItem.findMany",
    "product.findMany",
  ]);
});

test("produk yang tertinggal diambil per 1000 id dan produk hilang tidak menggagalkan respons", async () => {
  const day = new Date("2026-05-01T00:00:00.000Z");
  const received = new Date("2026-05-04T00:00:00.000Z");
  const missingCount = 1_001;
  const items = Array.from({ length: missingCount }, (_, index) => ({
    purchaseOrderId: "po-1",
    quantity: 1,
    receivedQty: 1,
    damagedQty: 0,
    productId: `p-${index}`,
  }));
  const chunkSizes: number[] = [];
  const db = {
    supplier: {
      findMany() {
        return Promise.resolve([{ id: "s-1", name: "Alfa", contact: null, shopeeUrl: null, note: null }]);
      },
    },
    purchaseOrder: {
      findMany() {
        return Promise.resolve([{
          id: "po-1",
          supplierId: "s-1",
          poNumber: "PO-1",
          orderDate: day,
          receivedDate: received,
        }]);
      },
    },
    purchaseOrderItem: {
      findMany() {
        return Promise.resolve(items);
      },
    },
    product: {
      findMany(args: { where?: { id?: { in?: string[] } } }) {
        const ids = args.where?.id?.in;
        if (!ids) return Promise.resolve([]);
        chunkSizes.push(ids.length);
        return Promise.resolve(
          ids.filter((id) => id !== "p-0").map((id) => ({ id, sku: id, name: id })),
        );
      },
    },
  };

  const rows = await dbContext.run(db as unknown as PrismaClient, () => loadSupplierPerformance());
  assert.deepEqual(chunkSizes, [1_000, 1]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.orderedQty, missingCount);
  assert.equal(rows[0]?.skus.some((sku) => sku.sku === ""), false);
  assert.equal(rows[0]?.skus.some((sku) => sku.sku === "p-1"), true);
  assert.equal(rows[0]?.skus.length, missingCount - 1);

  const deleted = assembleSupplierPerformance(
    [{ id: "s-1", name: "Alfa", contact: null, shopeeUrl: null, note: null }],
    [{ id: "po-1", supplierId: "s-1", poNumber: "PO-1", orderDate: day, receivedDate: received }],
    [{ purchaseOrderId: "po-1", quantity: 4, receivedQty: 3, damagedQty: 0, productId: "hilang" }],
    [],
  );
  assert.equal(deleted[0]?.orderedQty, 4);
  assert.equal(deleted[0]?.gapQty, 1);
  assert.deepEqual(deleted[0]?.skus, []);
});

import { prisma } from "@/lib/prisma";
import { summarizeReceived } from "@/lib/supplier-performance";

type SupplierRow = {
  id: string;
  name: string;
  contact: string | null;
  shopeeUrl: string | null;
  note: string | null;
};

type OrderRow = {
  id: string;
  supplierId: string | null;
  poNumber: string;
  orderDate: Date;
  receivedDate: Date | null;
};

type ItemRow = {
  purchaseOrderId: string;
  quantity: number;
  receivedQty: number | null;
  damagedQty: number;
  productId: string;
};

type ProductRow = { id: string; sku: string; name: string };

/**
 * PO diterima dan item-nya dimuat terpisah, difilter lewat relasi status,
 * bukan `IN` berisi ribuan id. Urutan baris query dipertahankan saat dikelompokkan
 * supaya urutan tie-break `gapPos` tetap sama dengan include lama.
 * File ini server-only: panel pembelian mengimpor tipe dari modul murni.
 */
export async function loadSupplierPerformance() {
  const [suppliers, orders, items, products] = await Promise.all([
    prisma.supplier.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        contact: true,
        shopeeUrl: true,
        note: true,
      },
    }),
    prisma.purchaseOrder.findMany({
      where: { status: "RECEIVED" },
      select: {
        id: true,
        supplierId: true,
        poNumber: true,
        orderDate: true,
        receivedDate: true,
      },
    }),
    prisma.purchaseOrderItem.findMany({
      where: { purchaseOrder: { status: "RECEIVED" } },
      select: {
        purchaseOrderId: true,
        quantity: true,
        receivedQty: true,
        damagedQty: true,
        productId: true,
      },
    }),
    prisma.product.findMany({
      where: {
        purchaseOrderItems: { some: { purchaseOrder: { status: "RECEIVED" } } },
      },
      select: { id: true, sku: true, name: true },
    }),
  ]);

  return assembleSupplierPerformance(suppliers, orders, items, products);
}

export function assembleSupplierPerformance(
  suppliers: SupplierRow[],
  orders: OrderRow[],
  items: ItemRow[],
  products: ProductRow[],
) {
  const productById = new Map(products.map((product) => [product.id, product]));
  const itemsByPo = new Map<string, ItemRow[]>();
  for (const item of items) {
    const list = itemsByPo.get(item.purchaseOrderId);
    if (list) list.push(item);
    else itemsByPo.set(item.purchaseOrderId, [item]);
  }
  const ordersBySupplier = new Map<string, OrderRow[]>();
  for (const order of orders) {
    if (!order.supplierId) continue;
    const list = ordersBySupplier.get(order.supplierId);
    if (list) list.push(order);
    else ordersBySupplier.set(order.supplierId, [order]);
  }

  return suppliers.map((supplier) => {
    const pos = ordersBySupplier.get(supplier.id) ?? [];
    const stats = summarizeReceived(
      pos.map((po) => ({
        id: po.id,
        poNumber: po.poNumber,
        orderDate: po.orderDate,
        receivedDate: po.receivedDate,
        items: (itemsByPo.get(po.id) ?? []).map((item) => {
          const product = productById.get(item.productId);
          if (!product) throw new Error(`Produk ${item.productId} tidak ditemukan untuk PO diterima`);
          return {
            quantity: item.quantity,
            receivedQty: item.receivedQty,
            damagedQty: item.damagedQty,
            sku: product.sku,
            name: product.name,
          };
        }),
      })),
    );
    return {
      id: supplier.id,
      name: supplier.name,
      contact: supplier.contact,
      shopeeUrl: supplier.shopeeUrl,
      note: supplier.note,
      ...stats,
    };
  });
}

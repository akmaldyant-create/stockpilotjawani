import { prisma } from "@/lib/prisma";
import { MIN_RELIABLE_90D, MIN_RELIABLE_RECEIVED, summarizeReceived } from "@/lib/supplier-performance";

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

/** Satu pernyataan tidak boleh membawa lebih dari ini. Sisa id hanya muncul saat dua baca tidak sejajar. */
const PRODUCT_ID_CHUNK = 1_000;

/**
 * PO diterima dan item-nya dimuat terpisah, difilter lewat relasi status,
 * bukan `IN` berisi ribuan id. Urutan baris query dipertahankan saat dikelompokkan
 * supaya urutan tie-break `gapPos` tetap sama dengan include lama.
 * File ini server-only: panel pembelian mengimpor tipe dari modul murni.
 */
export async function loadSupplierPerformance(options?: { days?: number }) {
  const days = options?.days && options.days > 0 ? options.days : null;
  const cutoff = days ? new Date(Date.now() - days * 86_400_000) : null;
  const orderWhere = cutoff
    ? { status: "RECEIVED" as const, receivedDate: { gte: cutoff } }
    : { status: "RECEIVED" as const };
  const minReliable = days && days <= 90 ? MIN_RELIABLE_90D : MIN_RELIABLE_RECEIVED;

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
      where: orderWhere,
      select: {
        id: true,
        supplierId: true,
        poNumber: true,
        orderDate: true,
        receivedDate: true,
      },
    }),
    prisma.purchaseOrderItem.findMany({
      where: { purchaseOrder: orderWhere },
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
        purchaseOrderItems: { some: { purchaseOrder: orderWhere } },
      },
      select: { id: true, sku: true, name: true },
    }),
  ]);

  return assembleSupplierPerformance(
    suppliers,
    orders,
    items,
    await withMissingProducts(items, products),
    { minReliable },
  );
}

/**
 * Query produk memakai filter EXISTS, jadi bisa ketinggalan dari item yang
 * baru saja diterima. Id yang kurang diambil per bagian, bukan satu IN besar.
 * Produk yang sudah terhapus tidak menggagalkan seluruh respons.
 */
async function withMissingProducts(items: ItemRow[], products: ProductRow[]): Promise<ProductRow[]> {
  const known = new Set(products.map((product) => product.id));
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (known.has(item.productId) || seen.has(item.productId)) continue;
    seen.add(item.productId);
    missing.push(item.productId);
  }
  if (missing.length === 0) return products;

  const extra: ProductRow[] = [];
  for (let offset = 0; offset < missing.length; offset += PRODUCT_ID_CHUNK) {
    const rows = await prisma.product.findMany({
      where: { id: { in: missing.slice(offset, offset + PRODUCT_ID_CHUNK) } },
      select: { id: true, sku: true, name: true },
    });
    extra.push(...rows);
  }
  return products.concat(extra);
}

export function assembleSupplierPerformance(
  suppliers: SupplierRow[],
  orders: OrderRow[],
  items: ItemRow[],
  products: ProductRow[],
  options?: { minReliable?: number },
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
          return {
            quantity: item.quantity,
            receivedQty: item.receivedQty,
            damagedQty: item.damagedQty,
            sku: product?.sku ?? "",
            name: product?.name ?? "",
          };
        }),
      })),
      options,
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

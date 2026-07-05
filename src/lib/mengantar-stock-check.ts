// Cek gudang & stok sebelum order Input Mengantar dikirim ke Mengantar. Dipanggil
// dari send/route.ts SEBELUM order dikelompokkan per gudang+kurir. Fungsi murni
// (tidak menulis ke DB) — pola sama seperti validateKodeposBatch() di kodepos.ts,
// supaya bisa dites langsung lewat script tsx tanpa efek samping.
//
// Aturan (lihat plan "Cek Gudang & Stok Sebelum Kirim ke Mengantar"):
//  1. Gudang di Scalev (origin) tidak punya stok tapi gudang lain punya → "needs_review"
//     (gudang_mismatch), TIDAK auto-pindah — manusia yang konfirmasi.
//  2. Total kebutuhan stok di 1 gudang untuk SEMUA order yang mau dikirim bareng melebihi
//     stok yang ada (termasuk kasus rebutan antar order) → SEMUA order yang nyumbang ke
//     situ masuk "stok_kurang", bukan cuma sebagian — sistem tidak boleh diam-diam milih
//     pemenang.
//  3. Barang yang namanya belum ke-mapping ke Product/SKU → diblokir ("needs_review",
//     unmapped_item).

import type { PrismaClient } from "@prisma/client";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";

export type LineItem = { name: string; qty: number };

export type OrderForStockCheck = {
  scalevOrderId: string;
  orderId: string;
  origin: string | null;
  goodsDesc: string | null;
  quantity: number | null;
  lineItems: unknown;
  // ScalevStore.id (cuid) hasil resolve saat "Tarik Order" — dipakai buat nentuin barang
  // belum ke-mapping ditandai source "scalev" (kalau tokonya requireMapping) atau
  // "mengantar" (fallback, biar tetap kelihatan di suatu tempat).
  storeId: string | null;
};

export type StockClassification =
  | { status: "proceed" }
  | { status: "needs_review"; reason: "gudang_mismatch"; suggestedWarehouse: string | null; note: string }
  | { status: "needs_review"; reason: "unmapped_item"; note: string; unmappedNames: string[] }
  | { status: "needs_review"; reason: "origin_unrecognized"; note: string }
  | { status: "needs_review"; reason: "legacy_unresolvable"; note: string }
  | { status: "stok_kurang"; note: string };

/**
 * Ambil rincian barang [{name, qty}] dari 1 order. Prioritas kolom `lineItems`
 * (diisi saat "Tarik Order" sejak fitur ini ada). Order lama tanpa lineItems: fallback
 * ke goodsDesc, TAPI hanya kalau isinya persis 1 nama barang (data real menunjukkan
 * hampir semua order memang 1 barang) — kalau 0 atau 2+ nama, jangan menebak pembagian
 * qty-nya, kembalikan null (dianggap "legacy_unresolvable").
 */
function resolveLineItems(o: OrderForStockCheck): LineItem[] | null {
  if (Array.isArray(o.lineItems) && o.lineItems.length > 0) {
    const parsed: LineItem[] = [];
    for (const raw of o.lineItems as unknown[]) {
      if (raw && typeof raw === "object" && "name" in raw && "qty" in raw) {
        const name = String((raw as { name: unknown }).name ?? "").trim();
        const qty = Number((raw as { qty: unknown }).qty) || 0;
        if (name && qty > 0) parsed.push({ name, qty });
      }
    }
    if (parsed.length > 0) return parsed;
  }

  const names = (o.goodsDesc ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (names.length === 1) {
    return [{ name: names[0], qty: o.quantity ?? 1 }];
  }
  return null;
}

export async function classifyOrdersForSend(
  prisma: PrismaClient,
  orders: OrderForStockCheck[],
): Promise<Map<string, StockClassification>> {
  const result = new Map<string, StockClassification>();
  if (orders.length === 0) return result;

  // Tahap 0: resolve rincian barang; order yang gagal (legacy_unresolvable) langsung
  // diklasifikasi, sisanya lanjut.
  const lineItemsByOrder = new Map<string, LineItem[]>();
  const stage0: OrderForStockCheck[] = [];
  for (const o of orders) {
    const items = resolveLineItems(o);
    if (!items) {
      result.set(o.scalevOrderId, {
        status: "needs_review",
        reason: "legacy_unresolvable",
        note: 'Order ini ditarik sebelum fitur cek stok ada dan berisi beberapa barang sekaligus, jadi rincian per-barangnya tidak lengkap. Klik "Tarik Order Hari Ini" lagi supaya datanya lengkap, baru bisa dicek.',
      });
      continue;
    }
    lineItemsByOrder.set(o.scalevOrderId, items);
    stage0.push(o);
  }
  if (stage0.length === 0) return result;

  // Tahap 1: cocokkan nama barang ke Product lewat ScalevMapping (1 query, tabelnya
  // kecil — pola sama seperti upload/mengantar/route.ts). 1 nama bisa map ke banyak
  // produk (bundle), masing-masing punya qtyPerOrder sendiri.
  const mappings = await prisma.scalevMapping.findMany({
    include: { product: { select: { id: true, sku: true } } },
  });
  const mappingLookup = new Map<string, { productId: string; sku: string; qtyPerOrder: number }[]>();
  for (const m of mappings) {
    const key = m.itemName.toLowerCase().trim();
    const entry = { productId: m.product.id, sku: m.product.sku, qtyPerOrder: m.qtyPerOrder };
    const existing = mappingLookup.get(key);
    if (existing) existing.push(entry);
    else mappingLookup.set(key, [entry]);
  }

  const skuByProductId = new Map<string, string>();
  const demandByOrder = new Map<string, Map<string, number>>(); // scalevOrderId -> (productId -> qty)
  const stage1: OrderForStockCheck[] = [];

  for (const o of stage0) {
    const items = lineItemsByOrder.get(o.scalevOrderId)!;
    const unmapped: string[] = [];
    const demand = new Map<string, number>();
    for (const item of items) {
      const products = mappingLookup.get(item.name.toLowerCase().trim());
      if (!products || products.length === 0) {
        unmapped.push(item.name);
        continue;
      }
      for (const p of products) {
        skuByProductId.set(p.productId, p.sku);
        demand.set(p.productId, (demand.get(p.productId) ?? 0) + item.qty * p.qtyPerOrder);
      }
    }
    if (unmapped.length > 0) {
      result.set(o.scalevOrderId, {
        status: "needs_review",
        reason: "unmapped_item",
        note: `Barang "${unmapped.join(", ")}" belum ada pemetaan ke produk/SKU, jadi stoknya belum bisa dicek. Lengkapi dulu pemetaannya di halaman Pemetaan Produk.`,
        unmappedNames: unmapped,
      });
      continue;
    }
    demandByOrder.set(o.scalevOrderId, demand);
    stage1.push(o);
  }
  if (stage1.length === 0) return result;

  // Tahap 2: muat gudang aktif + stok yang relevan (2 query, semua batched).
  const warehouses = await prisma.warehouse.findMany({ where: { isActive: true } });
  const whIdByName = new Map(warehouses.map((w) => [w.name, w.id] as const));
  const whNameById = new Map(warehouses.map((w) => [w.id, w.name] as const));

  const allProductIds = [...new Set(stage1.flatMap((o) => [...demandByOrder.get(o.scalevOrderId)!.keys()]))];
  const inventoryRows = await prisma.inventory.findMany({
    where: { productId: { in: allProductIds }, warehouseId: { in: warehouses.map((w) => w.id) } },
  });
  const stockMap = new Map<string, number>();
  for (const r of inventoryRows) stockMap.set(`${r.productId}_${r.warehouseId}`, Math.max(0, r.quantity));
  const stockOf = (productId: string, warehouseId: string) => stockMap.get(`${productId}_${warehouseId}`) ?? 0;

  // Tahap 3 (per order, tanpa query DB tambahan): cek apakah gudang yang tertulis di
  // Scalev sendirian sudah cukup. Kalau tidak, cari 1 gudang lain yang standalone cukup
  // (bukan diadu sama order lain dulu — itu baru dicek di tahap agregasi berikutnya).
  const forAggregation: { order: OrderForStockCheck; warehouseId: string; demand: Map<string, number> }[] = [];

  for (const o of stage1) {
    const demand = demandByOrder.get(o.scalevOrderId)!;
    const claimedName = parseOriginToWarehouse(o.origin ?? "");
    const claimedId = claimedName ? whIdByName.get(claimedName) : undefined;
    if (!claimedName || !claimedId) {
      result.set(o.scalevOrderId, {
        status: "needs_review",
        reason: "origin_unrecognized",
        note: `Nama gudang asal dari Scalev ("${o.origin ?? "-"}") tidak dikenali sebagai salah satu gudang aktif (Kediri/Bogor/Depok). Pilih gudang yang benar secara manual.`,
      });
      continue;
    }

    const standaloneSufficient = (warehouseId: string) =>
      [...demand.entries()].every(([productId, qty]) => stockOf(productId, warehouseId) >= qty);

    if (standaloneSufficient(claimedId)) {
      forAggregation.push({ order: o, warehouseId: claimedId, demand });
      continue;
    }

    const alternatives = warehouses
      .filter((w) => w.id !== claimedId && standaloneSufficient(w.id))
      .map((w) => ({
        warehouse: w,
        surplus: Math.min(...[...demand.entries()].map(([pid, qty]) => stockOf(pid, w.id) - qty)),
      }))
      .sort((a, b) => b.surplus - a.surplus);

    if (alternatives.length > 0) {
      const best = alternatives[0].warehouse;
      const skuList = [...demand.keys()].map((pid) => skuByProductId.get(pid) ?? pid).join(", ");
      result.set(o.scalevOrderId, {
        status: "needs_review",
        reason: "gudang_mismatch",
        suggestedWarehouse: best.name,
        note: `Gudang di Scalev: ${claimedName}, tapi stok SKU ${skuList} tidak cukup di sana. Stok cukup di gudang ${best.name} — cek & pindahkan manual kalau memang benar.`,
      });
      continue;
    }

    // Tidak ada gudang manapun (termasuk yang tertulis) yang sendirian cukup — ini
    // stockout beneran, bukan salah gudang. Lanjut ke tahap agregasi pakai gudang yang
    // tertulis, biar munculnya di "stok_kurang" dengan catatan yang jujur.
    forAggregation.push({ order: o, warehouseId: claimedId, demand });
  }
  if (forAggregation.length === 0) return result;

  // Tahap 4: jumlahkan total kebutuhan per (produk, gudang) di SELURUH order yang mau
  // dikirim bareng. Kalau total > stok, SEMUA order yang nyumbang ke situ (bukan cuma
  // sebagian) masuk "stok_kurang" — order tunggal yang butuhnya sendiri sudah melebihi
  // stok otomatis kena jalur yang sama (jadi "1 order" di catatannya).
  const totalDemand = new Map<string, number>(); // `${productId}_${warehouseId}` -> qty
  const contributors = new Map<string, { orderId: string; scalevOrderId: string }[]>();
  for (const { order, warehouseId, demand } of forAggregation) {
    for (const [productId, qty] of demand) {
      const key = `${productId}_${warehouseId}`;
      totalDemand.set(key, (totalDemand.get(key) ?? 0) + qty);
      const list = contributors.get(key) ?? [];
      list.push({ orderId: order.orderId, scalevOrderId: order.scalevOrderId });
      contributors.set(key, list);
    }
  }

  const shortNoteByOrder = new Map<string, string[]>();
  for (const [key, total] of totalDemand) {
    const available = stockMap.get(key) ?? 0;
    if (total <= available) continue;
    const [productId, warehouseId] = key.split("_");
    const sku = skuByProductId.get(productId) ?? productId;
    const whName = whNameById.get(warehouseId) ?? warehouseId;
    const list = contributors.get(key)!;
    const orderIdList = list.map((c) => c.orderId).join(", ");
    const line = `SKU ${sku} @ gudang ${whName}: butuh total ${total} dari ${list.length} order (${orderIdList}), stok cuma ${available}.`;
    for (const c of list) {
      const arr = shortNoteByOrder.get(c.scalevOrderId) ?? [];
      arr.push(line);
      shortNoteByOrder.set(c.scalevOrderId, arr);
    }
  }

  for (const { order } of forAggregation) {
    const notes = shortNoteByOrder.get(order.scalevOrderId);
    result.set(order.scalevOrderId, notes ? { status: "stok_kurang", note: notes.join(" ") } : { status: "proceed" });
  }

  return result;
}

/**
 * Catat barang yang belum ke-mapping ke UnmappedItem (dipakai halaman Pemetaan Produk).
 * Dipisah dari applyStockGate() supaya bisa dipanggil juga dari pull/route.ts, yang
 * mengklasifikasi order SEBELUM baris InputMengantarOrder-nya ada di DB (jadi gak bisa
 * lewat applyStockGate yang nge-update baris existing).
 */
export async function recordUnmappedItems(
  prisma: PrismaClient,
  entries: { name: string; storeId: string | null }[],
): Promise<void> {
  if (entries.length === 0) return;

  // Barang belum ke-mapping ditandai source="scalev" (nongol di tab Scalev di halaman
  // Pemetaan Produk) kalau tokonya requireMapping — datanya memang dari Scalev. Kalau
  // toko gak ketemu/gak requireMapping, fallback ke source="mengantar" biar tetap
  // kelihatan di suatu tempat (bukan hilang diam-diam).
  const storeIds = [...new Set(entries.map((e) => e.storeId).filter((x): x is string => x != null))];
  const stores = storeIds.length
    ? await prisma.scalevStore.findMany({ where: { id: { in: storeIds } }, select: { id: true, requireMapping: true } })
    : [];
  const requireMappingById = new Map(stores.map((s) => [s.id, s.requireMapping]));

  const groups = new Map<string, { source: string; storeId: string | null; names: Set<string> }>();
  for (const e of entries) {
    const requireMapping = e.storeId ? requireMappingById.get(e.storeId) === true : false;
    const source = requireMapping ? "scalev" : "mengantar";
    const storeId = requireMapping ? e.storeId : null;
    const key = `${source}|${storeId ?? ""}`;
    const g = groups.get(key) ?? { source, storeId, names: new Set<string>() };
    g.names.add(e.name);
    groups.set(key, g);
  }

  await Promise.all([...groups.values()].map((g) => bulkUpsertUnmappedItems(g.names, g.source, g.storeId)));
}

export type ApplyStockGateResult<T> = {
  proceedRows: T[];
  divertedRows: T[];
  diverted: { needsReview: number; stokKurang: number };
};

/**
 * Jalankan classifyOrdersForSend() DAN tulis hasilnya ke DB (bucket, validationNote,
 * needsReviewReason, suggestedWarehouse untuk order yang dialihkan; UnmappedItem untuk
 * barang yang belum ke-mapping). Dipakai di dua tempat: pull/route.ts (revalidasi bucket
 * "ready" tiap kali "Tarik Order" diklik) dan send/route.ts mode non-dryRun (gerbang
 * terakhir sebelum benar-benar kirim ke Mengantar).
 */
export async function applyStockGate<T extends OrderForStockCheck>(
  prisma: PrismaClient,
  rows: T[],
): Promise<ApplyStockGateResult<T>> {
  const classification = await classifyOrdersForSend(prisma, rows);
  const divertedRows = rows.filter((r) => classification.get(r.scalevOrderId)?.status !== "proceed");
  const proceedRows = rows.filter((r) => classification.get(r.scalevOrderId)?.status === "proceed");
  const diverted = { needsReview: 0, stokKurang: 0 };

  if (divertedRows.length === 0) return { proceedRows, divertedRows, diverted };

  diverted.needsReview = divertedRows.filter((r) => classification.get(r.scalevOrderId)?.status === "needs_review").length;
  diverted.stokKurang = divertedRows.filter((r) => classification.get(r.scalevOrderId)?.status === "stok_kurang").length;

  const unmappedEntries: { name: string; storeId: string | null }[] = [];
  await Promise.all(
    divertedRows.map((r) => {
      const c = classification.get(r.scalevOrderId)!;
      if (c.status === "proceed") return null; // tidak mungkin terjadi (sudah difilter), jaga TS narrowing
      if (c.status === "stok_kurang") {
        return prisma.inputMengantarOrder.update({
          where: { scalevOrderId: r.scalevOrderId },
          data: { bucket: "stok_kurang", validationNote: c.note, needsReviewReason: null, suggestedWarehouse: null },
        });
      }
      if (c.reason === "unmapped_item") c.unmappedNames.forEach((n) => unmappedEntries.push({ name: n, storeId: r.storeId }));
      return prisma.inputMengantarOrder.update({
        where: { scalevOrderId: r.scalevOrderId },
        data: {
          bucket: "needs_review",
          validationNote: c.note,
          needsReviewReason: c.reason,
          suggestedWarehouse: c.reason === "gudang_mismatch" ? c.suggestedWarehouse : null,
        },
      });
    }),
  );

  await recordUnmappedItems(prisma, unmappedEntries);

  return { proceedRows, divertedRows, diverted };
}

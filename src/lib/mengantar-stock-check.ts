// Cek gudang & stok sebelum order Input Mengantar dikirim ke Mengantar. Dipanggil
// dari send/route.ts SEBELUM order dikelompokkan per gudang+kurir. Fungsi murni
// (tidak menulis ke DB) — pola sama seperti validateKodeposBatch() di kodepos.ts,
// supaya bisa dites langsung lewat script tsx tanpa efek samping.
//
// Semua hambatan di gerbang pertama tetap berada di bucket "stok_kurang" (ditampilkan sebagai
// "Masalah Stok"): stok habis/kalah prioritas, gudang salah/tidak dikenali, produk belum
// dipetakan, atau rincian barang lama tidak bisa dibaca. Bucket "needs_review" hanya untuk
// notes, setelah order lolos stok DAN kodepos.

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
  // === Kunci prioritas fulfillment (dipakai saat stok rebutan di Tahap 4) ===
  // Waktu konfirmasi order di Scalev. Order lebih awal (per HARI, zona WIB) didahulukan.
  confirmedAt: Date | null;
  // "cod" → didahulukan di antara order tanggal sama (barang keluar tanpa dibayar dulu).
  paymentMethod: string | null;
  // Skor penerima Mengantar (0-10) ditampilkan untuk semua order sebagai bahan pengecekan.
  // Dalam alokasi stok, skor HANYA menjadi tiebreak antar COD pada tanggal yang sama.
  receiverScoreRate: number | null;
};

// Zona WIB (UTC+7) — "tanggal konfirmasi" dihitung sebagai hari kalender Indonesia, bukan UTC
// (mis. 2026-07-07T23:00Z = 2026-07-08 06:00 WIB → dihitung sebagai tanggal 8, bukan 7).
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
function confirmedDayKey(d: Date | null): number {
  if (!d) return Number.POSITIVE_INFINITY; // tanpa tanggal konfirmasi = prioritas paling akhir
  const wib = new Date(d.getTime() + WIB_OFFSET_MS);
  return Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate());
}

/**
 * Urutan prioritas fulfillment saat stok rebutan. Return < 0 kalau `a` lebih didahulukan.
 * Aturan (dari Akmal): 1) tanggal konfirmasi lebih awal (per hari WIB) → 2) COD dulu →
 * 3) khusus sesama COD, skor penerima lebih tinggi (null paling bawah) → 4) tiebreak
 * deterministik: waktu konfirmasi persis lalu scalevOrderId (biar hasilnya stabil & bisa direproduksi).
 */
export function comparePriority(a: OrderForStockCheck, b: OrderForStockCheck): number {
  const da = confirmedDayKey(a.confirmedAt);
  const db = confirmedDayKey(b.confirmedAt);
  if (da !== db) return da - db; // 1. tanggal lebih awal dulu

  const codA = a.paymentMethod === "cod";
  const codB = b.paymentMethod === "cod";
  if (codA !== codB) return codA ? -1 : 1; // 2. COD dulu

  if (codA && codB) {
    const sa = a.receiverScoreRate;
    const sb = b.receiverScoreRate;
    if (sa !== sb) {
      if (sa == null) return 1; // 3. tanpa histori → paling bawah (dahulukan yang punya histori)
      if (sb == null) return -1;
      return sb - sa; // skor lebih tinggi dulu
    }
  }

  const ta = a.confirmedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const tb = b.confirmedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  if (ta !== tb) return ta - tb; // 4a. waktu konfirmasi persis
  return a.scalevOrderId < b.scalevOrderId ? -1 : a.scalevOrderId > b.scalevOrderId ? 1 : 0; // 4b. id
}

export type StockClassification =
  | { status: "proceed" }
  | { status: "stok_kurang"; reason: "gudang_mismatch"; suggestedWarehouse: string | null; note: string }
  | { status: "stok_kurang"; reason: "unmapped_item"; note: string; unmappedNames: string[] }
  | { status: "stok_kurang"; reason: "origin_unrecognized"; note: string }
  | { status: "stok_kurang"; reason: "legacy_unresolvable"; note: string }
  | { status: "stok_kurang"; reason: "insufficient_stock"; note: string };

export type StockAllocation = {
  warehouseId: string;
  warehouseName: string;
  items: { productId: string; quantity: number }[];
};

export type StockCheckOptions = {
  // Alokasi run sebelumnya yang sudah dikirim ke Mengantar tetapi belum di-scan Packing.
  // Nilai ini mengurangi kapasitas pembagian tanpa mengubah Inventory fisik.
  reservedStock?: ReadonlyMap<string, number>;
};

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

export type ClassifyDetailed = {
  classification: Map<string, StockClassification>;
  allocations: Map<string, StockAllocation>;
  // scalevOrderId order yang bersaing di (produk, gudang) yang stoknya oversubscribe —
  // dipakai lapisan orchestrator agar seluruh calon pemenang memperoleh skor sebelum
  // klasifikasi akhir (skor non-COD hanya untuk tampilan).
  contendedOrderIds: Set<string>;
};

/**
 * Versi lengkap yang JUGA membalikkan daftar order yang bersaing (contended) — dipakai
 * mengantar-prioritize.ts. Untuk pemakaian biasa (map bucket saja), pakai
 * classifyOrdersForSend() di bawah.
 */
export async function classifyOrdersForSendDetailed(
  prisma: PrismaClient,
  orders: OrderForStockCheck[],
  opts: StockCheckOptions = {},
): Promise<ClassifyDetailed> {
  const result = new Map<string, StockClassification>();
  const allocations = new Map<string, StockAllocation>();
  const contendedOrderIds = new Set<string>();
  if (orders.length === 0) return { classification: result, allocations, contendedOrderIds };

  // Tahap 0: resolve rincian barang; order yang gagal (legacy_unresolvable) langsung
  // diklasifikasi, sisanya lanjut.
  const lineItemsByOrder = new Map<string, LineItem[]>();
  const stage0: OrderForStockCheck[] = [];
  for (const o of orders) {
    const items = resolveLineItems(o);
    if (!items) {
      result.set(o.scalevOrderId, {
        status: "stok_kurang",
        reason: "legacy_unresolvable",
        note: 'Order ini ditarik sebelum fitur cek stok ada dan berisi beberapa barang sekaligus, jadi rincian per-barangnya tidak lengkap. Klik "Tarik Order Hari Ini" lagi supaya datanya lengkap, baru bisa dicek.',
      });
      continue;
    }
    lineItemsByOrder.set(o.scalevOrderId, items);
    stage0.push(o);
  }
  if (stage0.length === 0) return { classification: result, allocations, contendedOrderIds };

  // Tahap 1: cocokkan nama barang ke Product lewat ScalevMapping yang relevan saja.
  // 1 nama bisa map ke banyak produk (bundle), masing-masing punya qtyPerOrder sendiri.
  const uniqueItemNames = [
    ...new Set(
      stage0.flatMap((o) =>
        (lineItemsByOrder.get(o.scalevOrderId) ?? [])
          .map((item) => item.name.toLowerCase().trim())
          .filter(Boolean),
      ),
    ),
  ];
  const mappingLookup = new Map<string, { productId: string; sku: string; qtyPerOrder: number }[]>();
  const addMappingEntry = (itemName: string, productId: string, sku: string, qtyPerOrder: number) => {
    const key = itemName.toLowerCase().trim();
    const entry = { productId, sku, qtyPerOrder };
    const existing = mappingLookup.get(key);
    if (existing) existing.push(entry);
    else mappingLookup.set(key, [entry]);
  };

  if (typeof prisma.$queryRaw === "function") {
    const MAPPING_CHUNK_SIZE = 500;
    for (let i = 0; i < uniqueItemNames.length; i += MAPPING_CHUNK_SIZE) {
      const chunk = uniqueItemNames.slice(i, i + MAPPING_CHUNK_SIZE);
      const rows = await prisma.$queryRaw<
        Array<{ itemName: string; qtyPerOrder: number; productId: string; sku: string }>
      >`
        SELECT sm."itemName", sm."qtyPerOrder"::int AS "qtyPerOrder", p."id" AS "productId", p."sku"
        FROM "ScalevMapping" sm
        INNER JOIN "Product" p ON p."id" = sm."productId"
        WHERE lower(btrim(sm."itemName")) = ANY(${chunk}::text[])
      `;
      for (const r of rows) {
        addMappingEntry(r.itemName, r.productId, r.sku, r.qtyPerOrder);
      }
    }
  } else {
    const mappings = await prisma.scalevMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    });
    for (const m of mappings) {
      addMappingEntry(m.itemName, m.product.id, m.product.sku, m.qtyPerOrder);
    }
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
        status: "stok_kurang",
        reason: "unmapped_item",
        note: `Barang "${unmapped.join(", ")}" belum ada pemetaan ke produk/SKU, jadi stoknya belum bisa dicek. Lengkapi dulu pemetaannya di halaman Pemetaan Produk.`,
        unmappedNames: unmapped,
      });
      continue;
    }
    demandByOrder.set(o.scalevOrderId, demand);
    stage1.push(o);
  }
  if (stage1.length === 0) return { classification: result, allocations, contendedOrderIds };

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
  const effectiveStockMap = new Map(stockMap);
  for (const [key, quantity] of opts.reservedStock ?? []) {
    effectiveStockMap.set(key, Math.max(0, (effectiveStockMap.get(key) ?? 0) - Math.max(0, quantity)));
  }
  const stockOf = (productId: string, warehouseId: string) => effectiveStockMap.get(`${productId}_${warehouseId}`) ?? 0;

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
        status: "stok_kurang",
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
        status: "stok_kurang",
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
  if (forAggregation.length === 0) return { classification: result, allocations, contendedOrderIds };

  // Tahap 4: ALOKASI STOK PER PRIORITAS (bukan lagi "semua kalah"). Order diurut dari
  // prioritas tertinggi (lihat comparePriority: tanggal konfirmasi → COD → skor penerima),
  // lalu stok dibagikan dari atas. Tiap order yang SEMUA barangnya masih kebagian sisa stok
  // "menang" (proceed) dan sisa stok dipotong; yang tidak muat → "stok_kurang". Order besar
  // yang tak muat DILEWATI (loop tetap lanjut), jadi order kecil berprioritas lebih rendah
  // tetap bisa dapat sisa stok — stok tidak nganggur.

  // 4a. Agregasi kebutuhan per (produk, gudang) untuk deteksi contended + catatan per-SKU.
  //     Format catatan DIPERTAHANKAN persis (parser di tabel Stok Kurang mengandalkannya).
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
  const contendedKeys = new Set<string>();
  const noteByKey = new Map<string, string>();
  for (const [key, total] of totalDemand) {
    const available = effectiveStockMap.get(key) ?? 0;
    if (total <= available) continue; // cukup buat semua → bukan rebutan
    contendedKeys.add(key);
    const [productId, warehouseId] = key.split("_"); // cuid tidak mengandung "_", aman di-split
    const sku = skuByProductId.get(productId) ?? productId;
    const whName = whNameById.get(warehouseId) ?? warehouseId;
    const list = contributors.get(key)!;
    const orderIdList = list.map((c) => c.orderId).join(", ");
    noteByKey.set(key, `SKU ${sku} @ gudang ${whName}: butuh total ${total} dari ${list.length} order (${orderIdList}), stok cuma ${available}.`);
  }

  // 4b. Alokasi greedy mengikuti urutan prioritas.
  const sorted = [...forAggregation].sort((a, b) => comparePriority(a.order, b.order));
  const remaining = new Map(effectiveStockMap); // stok fisik dikurangi alokasi menunggu Packing
  for (const { order, warehouseId, demand } of sorted) {
    // Tandai order yang bersaing agar seluruh calon pemenang ikut dicek skornya.
    for (const productId of demand.keys()) {
      if (contendedKeys.has(`${productId}_${warehouseId}`)) {
        contendedOrderIds.add(order.scalevOrderId);
        break;
      }
    }

    const canFulfill = [...demand.entries()].every(
      ([pid, qty]) => (remaining.get(`${pid}_${warehouseId}`) ?? 0) >= qty,
    );
    if (canFulfill) {
      for (const [pid, qty] of demand) {
        const k = `${pid}_${warehouseId}`;
        remaining.set(k, (remaining.get(k) ?? 0) - qty);
      }
      result.set(order.scalevOrderId, { status: "proceed" });
      allocations.set(order.scalevOrderId, {
        warehouseId,
        warehouseName: whNameById.get(warehouseId) ?? warehouseId,
        items: [...demand.entries()].map(([productId, quantity]) => ({ productId, quantity })),
      });
    } else {
      // Kalah rebutan: catat SKU yang bikin dia gak muat (pakai catatan agregat per-key).
      const lines: string[] = [];
      for (const productId of demand.keys()) {
        const note = noteByKey.get(`${productId}_${warehouseId}`);
        if (note && !lines.includes(note)) lines.push(note);
      }
      result.set(order.scalevOrderId, { status: "stok_kurang", reason: "insufficient_stock", note: lines.join(" ") });
    }
  }

  return { classification: result, allocations, contendedOrderIds };
}

/** Klasifikasi bucket saja (map scalevOrderId → status). Wrapper murni dari versi Detailed. */
export async function classifyOrdersForSend(
  prisma: PrismaClient,
  orders: OrderForStockCheck[],
  opts: StockCheckOptions = {},
): Promise<Map<string, StockClassification>> {
  return (await classifyOrdersForSendDetailed(prisma, orders, opts)).classification;
}

/**
 * Catat barang yang belum ke-mapping ke UnmappedItem (dipakai halaman Pemetaan Produk).
 * Dipisah dari klasifikasi supaya bisa dipanggil pull/route.ts setelah hasil gerbang stok
 * diketahui, tanpa mencampur efek samping ke algoritme pembagian stok.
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

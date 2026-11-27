import { normalizeMengantarClaimStatus } from "@/lib/mengantar-claim-status";

// Filter "sampai gudang shipper" per ekspedisi — hasil verifikasi via tracking_id.history:
//
//   J&T:        pod_code "402"                      — last event "[RTS] Package returned to seller"
//   SiCepat:    pod_code "RETURN TO SHIPPER"        — last event "Paket di kembalikan di [gudang]"
//   iDexpress:  pod_code "Return POD Scan"          — last event "Return package has been received by HAVANA STORE"
//   Ninja:      pod_code "Returned to Sender"       — last event "[RTS] Returned to Sender"
//   JNE:        pod_code "R10"                      — masih di pipeline retur, dianggap = bakal sampai (per keputusan user)
//   Lion:       pod_code "POD" AND status "RTS"     — last event "Paketmu telah sampai di tujuan & diterima oleh [Nama] (KAR)"
//
// Yang di-skip: CR1, POD (DELIVERED ke buyer), 401 (DELIVERY RETURN gateway), dst.
//
// spx: hanya pod_code "6003" + status "RTS" (audit 10.000 RTS, history
// "Pesanan dikembalikan ke Pengirim"). 4001 DELIVERED dan kode masih jalan
// (6001, 2001, 2006, 1001) ditolak. Huruf kurir persis "spx". Sap tetap ditolak.
export interface SkippedPodBucket {
  courier: string;
  podCode: string;
  status: string;
  count: number;
}

const SKIPPED_POD_LABEL_MAX = 80;

function isPinnedSkipCourier(courier: string): boolean {
  const folded = courier.toLowerCase();
  return folded === "spx" || folded === "sap";
}

function skippedPodLabel(value: string | undefined): string {
  const trimmed = (value ?? "").trim();
  const label = trimmed || "(none)";
  return label.length <= SKIPPED_POD_LABEL_MAX ? label : label.slice(0, SKIPPED_POD_LABEL_MAX);
}

/**
 * Ringkasan order yang tidak lolos gate gudang, diurutkan dari yang terbanyak.
 * Kombinasi `spx`/`Sap` ikut disimpan walau di luar top-N, dengan batas yang sama,
 * supaya sync production bisa dibaca tanpa menebak kode kurir.
 */
export function addSkippedPodOrder(
  counts: Map<string, SkippedPodBucket>,
  order: { courier?: string; pod_code?: string; status?: string },
): void {
  const courier = skippedPodLabel(order.courier);
  const podCode = skippedPodLabel(order.pod_code);
  const status = skippedPodLabel(order.status);
  const key = `${courier}\0${podCode}\0${status}`;
  const existing = counts.get(key);
  if (existing) existing.count += 1;
  else counts.set(key, { courier, podCode, status, count: 1 });
}

/** Ringkasan dari hitungan yang sudah digabung. Hasilnya sama dengan mengulang seluruh order. */
export function summarizePodCounts(
  counts: Iterable<SkippedPodBucket>,
  limit = 20,
): { buckets: SkippedPodBucket[]; truncated: number } {
  const cap = Math.max(1, Math.trunc(limit));
  const sorted = [...counts].sort((a, b) => b.count - a.count || a.courier.localeCompare(b.courier) || a.podCode.localeCompare(b.podCode));
  const top = sorted.slice(0, cap);
  const included = new Set(top.map((bucket) => `${bucket.courier}\0${bucket.podCode}\0${bucket.status}`));
  const pinned = sorted
    .filter((bucket) => isPinnedSkipCourier(bucket.courier) && !included.has(`${bucket.courier}\0${bucket.podCode}\0${bucket.status}`))
    .slice(0, cap);
  const buckets = [...top, ...pinned];
  return { buckets, truncated: sorted.length - buckets.length };
}

export function summarizeSkippedPodCodes(
  orders: { courier?: string; pod_code?: string; status?: string }[],
  limit = 20,
): { buckets: SkippedPodBucket[]; truncated: number } {
  const counts = new Map<string, SkippedPodBucket>();
  for (const order of orders) addSkippedPodOrder(counts, order);
  return summarizePodCounts(counts.values(), limit);
}

export function isReturnAtWarehouse(o: { courier?: string; pod_code?: string; status?: string }): boolean {
  const c = o.courier ?? "";
  const p = o.pod_code ?? "";
  const s = o.status ?? "";
  if (c === "JT" && p === "402") return true;
  if (c === "SiCepat" && p === "RETURN TO SHIPPER") return true;
  if (c === "iDexpress" && p === "Return POD Scan") return true;
  if (c === "Ninja" && p === "Returned to Sender") return true;
  if (c === "JNE" && p === "R10") return true;
  if (c === "lion" && p === "POD" && s === "RTS") return true;
  if (c === "spx" && p === "6003" && s === "RTS") return true;
  return false;
}

/** Strip kutip scanner, rapikan spasi, dan samakan huruf besar. */
export function normalizeResi(raw: string): string {
  return raw.replace(/^'+/, "").trim().toUpperCase();
}

/** Resi berhuruf bisa tersimpan dengan kapital berbeda. Angka murni tidak perlu fallback. */
export function resiNeedsCaseFallback(resi: string): boolean {
  return /[A-Za-z]/.test(resi);
}

/**
 * PostgreSQL menerjemahkan `equals` + `mode: insensitive` menjadi ILIKE.
 * `%`, `_`, dan `\` di resi harus lolos sebagai huruf biasa, bukan pola.
 */
export function escapeResiForIlike(resi: string): string {
  return resi.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function foldedResiEquals(resi: string): { equals: string; mode: "insensitive" } {
  return { equals: escapeResiForIlike(resi), mode: "insensitive" };
}

/** Resi yang sudah terikat PendingReturn tidak boleh dicatat ke gudang yang dikirim klien. */
export function warehouseForKnownResi<T extends { warehouseId: string; channel: string }>(
  requestedWarehouseId: string | undefined,
  requestedChannel: string | undefined,
  pending: T | null,
): { warehouseId: string | undefined; channel: string | undefined } {
  if (pending) return { warehouseId: pending.warehouseId, channel: pending.channel };
  return { warehouseId: requestedWarehouseId, channel: requestedChannel };
}

export async function findStoredResi<T>(
  resi: string,
  exact: () => Promise<T | null>,
  folded: () => Promise<T | null>,
): Promise<T | null> {
  const row = await exact();
  if (row || !resiNeedsCaseFallback(resi)) return row;
  return folded();
}

// Mengantar menandai waktu dengan "Z" padahal nilainya WIB. Geser -7 jam supaya
// Date benar-benar UTC dan tampilan id-ID cocok dengan dashboard Mengantar.
const MENGANTAR_WIB_SHIFT_MS = 7 * 3600 * 1000;

export function parseMengantarArrivedAt(lastStatusChange?: string | null): Date | null {
  if (!lastStatusChange) return null;
  const raw = new Date(lastStatusChange);
  if (Number.isNaN(raw.getTime())) return null;
  return new Date(raw.getTime() - MENGANTAR_WIB_SHIFT_MS);
}

export function parseSingleProduct(desc: string): { name: string; qty: number } {
  const match = desc.match(/\((\d+)\s*Pcs\)\s*$/i);
  if (match) {
    const name = desc.slice(0, match.index!).trim();
    return { name, qty: parseInt(match[1]) };
  }
  return { name: desc.trim(), qty: 1 };
}

export function parseGoodsDescription(desc: string): { name: string; qty: number }[] {
  if (!desc.trim()) return [];
  const segments: string[] = [];
  let remaining = desc;
  while (remaining.length > 0) {
    const match = remaining.match(/\(\d+\s*Pcs\)\s*,\s*/i);
    if (match && match.index !== undefined) {
      const endIdx = match.index + match[0].length;
      const segment = remaining.slice(0, match.index + match[0].trimEnd().length).replace(/,\s*$/, "").trim();
      segments.push(segment);
      remaining = remaining.slice(endIdx).trim();
    } else {
      segments.push(remaining.trim());
      break;
    }
  }
  return segments.filter(Boolean).map(parseSingleProduct);
}

export function indexScalevMappings(
  rows: { itemName: string; qtyPerOrder: number; product: { id: string } }[],
): Map<string, { id: string; qtyPerOrder: number }[]> {
  const mappingLookup = new Map<string, { id: string; qtyPerOrder: number }[]>();
  for (const row of rows) {
    const key = row.itemName.toLowerCase().trim();
    const entry = { id: row.product.id, qtyPerOrder: row.qtyPerOrder };
    const existing = mappingLookup.get(key);
    if (existing) existing.push(entry);
    else mappingLookup.set(key, [entry]);
  }
  return mappingLookup;
}

export function buildDraftItemsFromGoodsDesc(
  goodsDesc: string,
  mappingLookup: Map<string, { id: string; qtyPerOrder: number }[]>,
): { items: { productId: string; quantity: number }[]; unmappedNames: string[] } {
  const items: { productId: string; quantity: number }[] = [];
  const unmappedNames: string[] = [];
  const seen = new Set<string>();
  for (const { name: productName, qty } of goodsDesc ? parseGoodsDescription(goodsDesc) : []) {
    if (!productName) continue;
    const products = mappingLookup.get(productName.toLowerCase().trim());
    if (!products) {
      if (!seen.has(productName)) {
        seen.add(productName);
        unmappedNames.push(productName);
      }
      continue;
    }
    for (const product of products) {
      const actualQty = qty * product.qtyPerOrder;
      const existingItem = items.find((item) => item.productId === product.id);
      if (existingItem) existingItem.quantity += actualQty;
      else items.push({ productId: product.id, quantity: actualQty });
    }
  }
  return { items, unmappedNames };
}

export interface RtsDraft {
  resi: string;
  warehouseId: string;
  rawItemName: string;
  claimStatus: string | null;
  arrivedAt: Date | null;
  items: { productId: string; quantity: number }[];
}

export function buildRtsDraft(
  order: {
    cnote_no?: string;
    GOODS_DESC?: string;
    lastStatusChange?: string | null;
    claimStatus?: unknown;
  },
  warehouseId: string,
  mappingLookup: Map<string, { id: string; qtyPerOrder: number }[]>,
): { draft: RtsDraft; unmappedNames: string[] } | null {
  const resi = normalizeResi(order.cnote_no ?? "");
  if (!resi) return null;
  const rawItemName = (order.GOODS_DESC ?? "").trim();
  const built = buildDraftItemsFromGoodsDesc(rawItemName, mappingLookup);
  return {
    draft: {
      resi,
      warehouseId,
      rawItemName,
      claimStatus: normalizeMengantarClaimStatus(order.claimStatus),
      arrivedAt: parseMengantarArrivedAt(order.lastStatusChange),
      items: built.items,
    },
    unmappedNames: built.unmappedNames,
  };
}

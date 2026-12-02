import {
  AlertTriangle,
  CheckCircle2,
  MapPinOff,
  PackageCheck,
  PackageX,
  Trash2,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { isJavaBaliProvince } from "@/lib/region";

export type Row = {
  id: string;
  scalevOrderId: string;
  orderId: string;
  bucket: string;
  receiverName: string | null;
  receiverPhone: string | null;
  province: string | null;
  city: string | null;
  kecamatan: string | null;
  postalCode: string | null;
  notes: string | null;
  courier: string | null;
  courierService: string | null;
  origin: string | null;
  weight: number | null;
  quantity: number | null;
  goodsDesc: string | null;
  codAmount: number;
  suggestedKodepos: string | null;
  validationNote: string | null;
  suggestedWarehouse: string | null;
  needsReviewReason: string | null;
  resi: string | null;
  sentAt: string | null;
  sendError: string | null;
  receiverScoreRate: number | null;
  receiverScoreTotal: number | null;
  receiverScoreRts: number | null;
  receiverScoreUndelivered: number | null;
  receiverScoreCheckedAt: string | null;
  paymentMethod: string | null;
  scalevHandlerId: string | null;
  scalevHandlerName: string | null;
  scalevHandlerEmail: string | null;
  mengantarAssigneeId: string | null;
  confirmedAt: string | null;
  pulledAt: string;
  kodeposCandidates: { kodepos: string; kelurahan: string; kecamatan: string; city: string }[];
};

export type Bucket = "ready" | "needs_review" | "bad_kodepos" | "stok_kurang" | "sent" | "failed" | "excluded";

export type ListResp = {
  buckets: Record<Bucket, Row[]>;
  counts: Record<Bucket, number>;
  lastPulledAt: string | null;
  activeRunId?: string | null;
};

export type SkuShortage = {
  sku: string;
  warehouse: string;
  needed: number;
  ordersCount: number;
  available: number;
};

export type StokKurangGroup = {
  key: string;
  label: string;
  issueReason: string;
  shortages: SkuShortage[];
  rows: Row[];
  oldestPulledAt: string;
};

export const TAB_META: Record<Bucket, { label: string; icon: LucideIcon; tone: string; dotTone: string }> = {
  ready: { label: "Siap Input", icon: CheckCircle2, tone: "text-success", dotTone: "bg-success-solid" },
  needs_review: { label: "Perlu Dicek", icon: AlertTriangle, tone: "text-warning", dotTone: "bg-warning-solid" },
  bad_kodepos: { label: "Kodepos Bermasalah", icon: MapPinOff, tone: "text-danger", dotTone: "bg-danger-solid" },
  stok_kurang: { label: "Masalah Stok", icon: PackageX, tone: "text-danger", dotTone: "bg-danger-solid" },
  sent: { label: "Terkirim", icon: PackageCheck, tone: "text-info", dotTone: "bg-info-solid" },
  failed: { label: "Gagal", icon: XCircle, tone: "text-danger", dotTone: "bg-danger-solid" },
  excluded: { label: "Dihapus", icon: Trash2, tone: "text-neutral", dotTone: "bg-neutral-solid" },
};

export const STOCK_ISSUE_META: Record<string, { label: string; description: string }> = {
  insufficient_stock: { label: "Stok tidak cukup", description: "stok habis atau kalah urutan prioritas" },
  unmapped_item: { label: "Produk belum dipetakan", description: "produk belum terhubung ke SKU Stokin" },
  gudang_mismatch: { label: "Gudang perlu dipindahkan", description: "stok tersedia di gudang lain" },
  origin_unrecognized: { label: "Gudang asal tidak dikenali", description: "nama gudang Scalev perlu dipilih manual" },
  legacy_unresolvable: { label: "Data order lama tidak lengkap", description: "rincian barang belum dapat diperiksa" },
  other: { label: "Masalah stok lainnya", description: "data order perlu diperiksa" },
};

export function fmtDate(s: string | null): string {
  if (!s) return "-";
  try {
    return new Date(s).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "-";
  }
}

/** Tanggal saja (tanpa jam) di zona WIB — dipakai kolom "Tgl Konfirmasi". */
export function fmtDateOnly(s: string | null): string {
  if (!s) return "-";
  try {
    return new Date(s).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Jakarta" });
  } catch {
    return "-";
  }
}

// Hari kalender WIB (UTC+7) dari timestamp konfirmasi — dipakai buat urutan prioritas
// yang PERSIS sama dengan server (mengantar-stock-check.ts: comparePriority).
function confirmedDayKey(s: string | null): number {
  if (!s) return Number.POSITIVE_INFINITY;
  const t = new Date(s).getTime();
  if (isNaN(t)) return Number.POSITIVE_INFINITY;
  const wib = new Date(t + 7 * 60 * 60 * 1000);
  return Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate());
}

/** Urutan prioritas fulfillment untuk TAMPILAN — cermin dari comparePriority di server:
 *  tanggal konfirmasi (per hari) → COD dulu → skor COD lebih tinggi → waktu persis → id. */
export function comparePriorityRow(a: Row, b: Row): number {
  const da = confirmedDayKey(a.confirmedAt);
  const db = confirmedDayKey(b.confirmedAt);
  if (da !== db) return da - db;
  const codA = a.paymentMethod === "cod";
  const codB = b.paymentMethod === "cod";
  if (codA !== codB) return codA ? -1 : 1;
  if (codA && codB) {
    const sa = a.receiverScoreRate;
    const sb = b.receiverScoreRate;
    if (sa !== sb) {
      if (sa == null) return 1;
      if (sb == null) return -1;
      return sb - sa;
    }
  }
  const ta = a.confirmedAt ? new Date(a.confirmedAt).getTime() : Number.POSITIVE_INFINITY;
  const tb = b.confirmedAt ? new Date(b.confirmedAt).getTime() : Number.POSITIVE_INFINITY;
  if (ta !== tb) return ta - tb;
  return a.scalevOrderId < b.scalevOrderId ? -1 : a.scalevOrderId > b.scalevOrderId ? 1 : 0;
}

export function scoreTier(rate: number | null): "success" | "warning" | "danger" {
  if (rate === null || rate >= 8) return "success";
  if (rate >= 6) return "warning";
  return "danger";
}

/** Buruk DAN luar Jawa-Bali (ongkir/RTS lebih mahal) → order yang wajib dicek manual. */
export function isRiskyReceiver(r: Row): boolean {
  if (!r.receiverScoreCheckedAt || !r.receiverScoreTotal) return false;
  return scoreTier(r.receiverScoreRate) === "danger" && !isJavaBaliProvince(r.province);
}

/** Parse baris catatan stok dari classifyOrdersForSend() (mengantar-stock-check.ts). */
export function parseShortages(note: string | null): SkuShortage[] {
  if (!note) return [];
  const re = /SKU\s+(\S+)\s+@\s+gudang\s+([^:]+):\s+butuh total\s+(\d+)\s+dari\s+(\d+)\s+order\s+\([^)]*\),\s+stok cuma\s+(\d+)\./g;
  const out: SkuShortage[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(note))) {
    out.push({ sku: m[1], warehouse: m[2].trim(), needed: Number(m[3]), ordersCount: Number(m[4]), available: Number(m[5]) });
  }
  return out;
}

export function stockIssueReason(r: Row, shortages = parseShortages(r.validationNote)): string {
  if (shortages.length > 0) return "insufficient_stock";
  return r.needsReviewReason && r.needsReviewReason in STOCK_ISSUE_META ? r.needsReviewReason : "other";
}

export function shortWarehouseName(origin: string | null): string {
  const upper = (origin ?? "").toUpperCase();
  if (upper.includes("KEDIRI")) return "Kediri";
  if (upper.includes("BOGOR")) return "Bogor";
  if (upper.includes("DEPOK")) return "Depok";
  return origin?.trim() || "Gudang asal";
}

export function mismatchSkuLabel(note: string | null): string {
  const match = note?.match(/stok SKU (.+?) tidak cukup/i);
  return match?.[1]?.trim() || "SKU belum diketahui";
}

/** Kelompokkan order masalah stok per SKU. */
export function buildStokKurangGroups(rows: Row[]): StokKurangGroup[] {
  const groups = new Map<string, StokKurangGroup>();
  for (const r of rows) {
    const shortages = parseShortages(r.validationNote);
    const reason = stockIssueReason(r, shortages);
    const keys = shortages.length > 0 ? [...new Set(shortages.map((s) => `sku:${s.sku}`))] : [`issue:${reason}`];
    for (const groupKey of keys) {
      const sku = groupKey.startsWith("sku:") ? groupKey.slice(4) : null;
      let g = groups.get(groupKey);
      if (!g) {
        g = {
          key: groupKey,
          label: sku ?? STOCK_ISSUE_META[reason].label,
          issueReason: sku ? "insufficient_stock" : reason,
          shortages: [],
          rows: [],
          oldestPulledAt: r.pulledAt,
        };
        groups.set(groupKey, g);
      }
      for (const s of shortages.filter((x) => x.sku === sku)) {
        if (!g.shortages.some((x) => x.sku === s.sku && x.warehouse === s.warehouse)) g.shortages.push(s);
      }
      g.rows.push(r);
      if (r.pulledAt < g.oldestPulledAt) g.oldestPulledAt = r.pulledAt;
    }
  }
  const list = [...groups.values()];
  for (const g of list) g.rows.sort(comparePriorityRow);
  list.sort((a, b) => b.rows.length - a.rows.length || comparePriorityRow(a.rows[0], b.rows[0]));
  return list;
}

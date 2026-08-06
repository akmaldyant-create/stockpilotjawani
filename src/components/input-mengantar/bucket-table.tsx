"use client";

import { Fragment, useState, useMemo } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  MapPinOff,
  PackageCheck,
  PackageX,
  Search,
  Trash2,
  Undo2,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { isJavaBaliProvince } from "@/lib/region";
import Link from "next/link";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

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

function scoreTier(rate: number | null): "success" | "warning" | "danger" {
  if (rate === null || rate >= 8) return "success";
  if (rate >= 6) return "warning";
  return "danger";
}

/** Buruk DAN luar Jawa-Bali (ongkir/RTS lebih mahal) → order yang wajib dicek manual. */
function isRiskyReceiver(r: Row): boolean {
  if (!r.receiverScoreCheckedAt || !r.receiverScoreTotal) return false;
  return scoreTier(r.receiverScoreRate) === "danger" && !isJavaBaliProvince(r.province);
}

/** Skor di-cache untuk semua calon order saat proses Tarik Order. */
function ReceiverScoreCell({ r }: { r: Row }) {
  if (!r.receiverScoreCheckedAt) {
    return (
      <Badge variant="neutral">Belum dicek</Badge>
    );
  }
  if (!r.receiverScoreTotal) {
    return (
      <div className="flex flex-col gap-0.5">
        <Badge variant="neutral">Belum ada histori</Badge>
        <span className="text-[10px] text-muted-foreground">dicek saat tarik order</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-0.5">
      <Badge variant={scoreTier(r.receiverScoreRate)}>{r.receiverScoreRate?.toFixed(1)}/10</Badge>
      <span className="text-[10px] text-muted-foreground">
        {r.receiverScoreTotal} order
        {r.receiverScoreRts ? ` · ${r.receiverScoreRts} RTS` : ""}
        {r.receiverScoreUndelivered ? ` · ${r.receiverScoreUndelivered} gagal` : ""}
      </span>
    </div>
  );
}

/** Isian kodepos dengan saran: pas tampil langsung keisi kandidat pertama (kalau input masih
 * kosong), dan pas diketik muncul daftar kandidat lain (kodepos + kelurahan/kecamatan) yang
 * cocok dengan digit yang sudah diketik — bantu pilih kodepos yang benar tanpa nebak-nebak. */
function KodeposAutocomplete({
  value,
  candidates,
  onChange,
  ariaLabel,
}: {
  value: string;
  candidates: Row["kodeposCandidates"];
  onChange: (v: string) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const filtered = value ? candidates.filter((c) => c.kodepos.startsWith(value)) : candidates;

  return (
    <div className="relative">
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="kodepos"
        aria-label={ariaLabel}
        inputMode="numeric"
        className="h-8 w-24 font-mono text-[12px]"
      />
      {open && filtered.length > 0 && (
        <div className="absolute z-10 mt-1 max-h-40 w-60 overflow-y-auto rounded-lg border border-border bg-popover py-1 shadow-md">
          {filtered.map((c) => (
            <button
              key={`${c.kodepos}-${c.kelurahan}`}
              type="button"
              className="block w-full px-2 py-1 text-left text-[11px] hover:bg-muted"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(c.kodepos);
                setOpen(false);
              }}
            >
              <span className="font-mono font-medium text-popover-foreground">{c.kodepos}</span>
              <span className="text-muted-foreground"> — {c.kelurahan}, {c.kecamatan}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type SkuShortage = { sku: string; warehouse: string; needed: number; ordersCount: number; available: number };

/** Parse baris catatan stok dari classifyOrdersForSend() (mengantar-stock-check.ts), mis.
 * "SKU ABC123 @ gudang Kediri: butuh total 10 dari 3 order (ORD-1, ORD-2, ORD-3), stok cuma 4."
 * Bisa lebih dari 1 match kalau 1 order butuh beberapa SKU yang sama-sama kurang. */
function parseShortages(note: string | null): SkuShortage[] {
  if (!note) return [];
  const re = /SKU\s+(\S+)\s+@\s+gudang\s+([^:]+):\s+butuh total\s+(\d+)\s+dari\s+(\d+)\s+order\s+\([^)]*\),\s+stok cuma\s+(\d+)\./g;
  const out: SkuShortage[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(note))) {
    out.push({ sku: m[1], warehouse: m[2].trim(), needed: Number(m[3]), ordersCount: Number(m[4]), available: Number(m[5]) });
  }
  return out;
}

type StokKurangGroup = {
  key: string;
  label: string;
  issueReason: string;
  shortages: SkuShortage[];
  rows: Row[];
  oldestPulledAt: string;
};

const STOCK_ISSUE_META: Record<string, { label: string; description: string }> = {
  insufficient_stock: { label: "Stok tidak cukup", description: "stok habis atau kalah urutan prioritas" },
  unmapped_item: { label: "Produk belum dipetakan", description: "produk belum terhubung ke SKU StockPilot" },
  gudang_mismatch: { label: "Gudang perlu dipindahkan", description: "stok tersedia di gudang lain" },
  origin_unrecognized: { label: "Gudang asal tidak dikenali", description: "nama gudang Scalev perlu dipilih manual" },
  legacy_unresolvable: { label: "Data order lama tidak lengkap", description: "rincian barang belum dapat diperiksa" },
  other: { label: "Masalah stok lainnya", description: "data order perlu diperiksa" },
};

function stockIssueReason(r: Row, shortages = parseShortages(r.validationNote)): string {
  if (shortages.length > 0) return "insufficient_stock";
  return r.needsReviewReason && r.needsReviewReason in STOCK_ISSUE_META ? r.needsReviewReason : "other";
}

function shortWarehouseName(origin: string | null): string {
  const upper = (origin ?? "").toUpperCase();
  if (upper.includes("KEDIRI")) return "Kediri";
  if (upper.includes("BOGOR")) return "Bogor";
  if (upper.includes("DEPOK")) return "Depok";
  return origin?.trim() || "Gudang asal";
}

function mismatchSkuLabel(note: string | null): string {
  const match = note?.match(/stok SKU (.+?) tidak cukup/i);
  return match?.[1]?.trim() || "SKU belum diketahui";
}

/** Kelompokkan order masalah stok per SKU. Tidak ada aksi bypass manual; order hanya dapat
 * maju setelah penyebab gerbang stok selesai dan evaluator menyatakan stoknya lolos.
 *
 * 1 order bisa kurang di LEBIH DARI 1 SKU sekaligus (mis. varian bundle "ALL IN" yang butuh
 * beberapa produk yang semuanya kebetulan lagi kurang) — order itu HARUS muncul di semua
 * grup SKU yang relevan, bukan cuma SKU pertama yang disebut di catatannya. Kalau cuma
 * dimasukkan ke grup pertama, grup SKU lain jadi kelihatan "kurang order" padahal order-nya
 * ada tapi nyasar ke grup lain. */
function buildStokKurangGroups(rows: Row[]): StokKurangGroup[] {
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
  // Di dalam grup, order tetap mengikuti prioritas fulfillment agar giliran stoknya jelas.
  // Antargrup diurutkan dari jumlah order bermasalah terbanyak supaya masalah dengan
  // dampak operasional terbesar langsung terlihat di bagian paling atas.
  for (const g of list) g.rows.sort(comparePriorityRow);
  list.sort((a, b) => b.rows.length - a.rows.length || comparePriorityRow(a.rows[0], b.rows[0]));
  return list;
}

export const TAB_META: Record<Bucket, { label: string; icon: LucideIcon; tone: string }> = {
  ready: { label: "Siap Input", icon: CheckCircle2, tone: "text-success" },
  needs_review: { label: "Perlu Dicek", icon: AlertTriangle, tone: "text-warning" },
  bad_kodepos: { label: "Kodepos Bermasalah", icon: MapPinOff, tone: "text-danger" },
  stok_kurang: { label: "Masalah Stok", icon: PackageX, tone: "text-danger" },
  sent: { label: "Terkirim", icon: PackageCheck, tone: "text-info" },
  failed: { label: "Gagal", icon: XCircle, tone: "text-danger" },
  excluded: { label: "Dihapus", icon: Trash2, tone: "text-neutral" },
};

export function BucketTable({ bucket, rows, onFixed }: { bucket: Bucket; rows: Row[]; onFixed: () => void }) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [warehouseFilter, setWarehouseFilter] = useState("all");
  const [issueFilter, setIssueFilter] = useState("all");
  // Grup masalah stok tertutup by default. Key stabil per SKU atau jenis masalah.
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  function labelForBucket(value: string): string {
    return value in TAB_META ? TAB_META[value as Bucket].label : value;
  }

  function toggleStockGroup(key: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleSelected(scalevOrderId: string) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(scalevOrderId)) next.delete(scalevOrderId);
      else next.add(scalevOrderId);
      return next;
    });
  }

  async function submitExclude(scalevOrderId: string, orderId: string) {
    if (!confirm(`Keluarkan order ${orderId} dari siklus ini?\n\nSlot stoknya langsung diberikan ke prioritas berikutnya. Order dapat dinilai lagi pada tarikan berikutnya.`)) return;
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/exclude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      const replacements = Array.isArray(json.promoted) ? json.promoted : [];
      const replacementText = replacements.length > 0
        ? ` ${replacements.map((item: { orderId: string; bucket: string }) => `${item.orderId} menggantikan → ${labelForBucket(item.bucket)}`).join(", ")}.`
        : " Belum ada order pengganti yang seluruh SKU-nya muat.";
      toast.success(`Order ${orderId} dikeluarkan dari siklus.${replacementText}`);
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus order");
    } finally {
      setFixingId(null);
    }
  }

  async function submitRestore(scalevOrderId: string, orderId: string) {
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`Order ${orderId} dikembalikan ke ${labelForBucket(json.bucket)}`);
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal mengembalikan order");
    } finally {
      setFixingId(null);
    }
  }

  async function submitFixGudang(scalevOrderId: string, orderId: string, warehouseName: string) {
    if (!confirm(`Pindahkan order ${orderId} ke gudang ${warehouseName}?\n\nSetelah dipindahkan, seluruh gerbang akan diperiksa ulang.`)) return;
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/fix-gudang", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId, warehouseName }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`Gudang diubah ke ${json.origin} → ${labelForBucket(json.bucket)}`);
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memindahkan gudang");
    } finally {
      setFixingId(null);
    }
  }

  async function submitBulkKodepos(targetRows: Row[]) {
    if (targetRows.length === 0) return toast.error("Pilih minimal satu order");
    const editsToSave = targetRows.map((row) => ({
      scalevOrderId: row.scalevOrderId,
      postalCode: (edits[row.scalevOrderId] ?? row.suggestedKodepos ?? row.kodeposCandidates[0]?.kodepos ?? "").trim(),
    }));
    const invalidCount = editsToSave.filter((item) => !/^\d{5}$/.test(item.postalCode)).length;
    if (invalidCount > 0) return toast.error(`${invalidCount} order belum memiliki kodepos 5 digit`);
    setFixingId("bulk");
    try {
      const res = await fetch("/api/input-mengantar/fix-kodepos/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ edits: editsToSave }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`${json.moved?.length ?? 0} order lanjut, ${json.invalid?.length ?? 0} kodepos masih perlu diperbaiki`);
      setSelectedIds(new Set());
      onFixed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menyimpan kodepos");
    } finally {
      setFixingId(null);
    }
  }

  async function submitBulkNotes(targetRows: Row[]) {
    if (targetRows.length === 0) return toast.error("Pilih minimal satu order");
    setFixingId("bulk");
    try {
      const res = await fetch("/api/input-mengantar/move/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderIds: targetRows.map((row) => row.scalevOrderId) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`${json.moved?.length ?? 0} order sudah dicek → Siap Input`);
      if ((json.diverted?.length ?? 0) > 0) toast.warning(`${json.diverted.length} order kembali ke Kodepos Bermasalah`);
      if ((json.blockedAssignee?.length ?? 0) > 0) toast.warning(`${json.blockedAssignee.length} order masih menunggu mapping CS Mengantar`);
      setSelectedIds(new Set());
      onFixed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menandai notes");
    } finally {
      setFixingId(null);
    }
  }

  const warehouseOptions = useMemo(
    () => [...new Set(rows.map((r) => r.origin?.trim()).filter((value): value is string => Boolean(value)))].sort(),
    [rows],
  );
  const issueOptions = useMemo(() => [...new Set(rows.map((r) => stockIssueReason(r)))], [rows]);

  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("id-ID");
    return rows.filter((r) => {
      if (query) {
        const haystack = [
          r.orderId,
          r.receiverName,
          r.kecamatan,
          r.city,
          r.postalCode,
          r.goodsDesc,
          r.validationNote,
          r.notes,
          r.scalevHandlerName,
          r.scalevHandlerEmail,
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase("id-ID");
        if (!haystack.includes(query)) return false;
      }
      if (paymentFilter === "cod" && r.paymentMethod !== "cod") return false;
      if (paymentFilter === "non_cod" && r.paymentMethod === "cod") return false;
      if (warehouseFilter !== "all" && r.origin?.trim() !== warehouseFilter) return false;
      if (issueFilter !== "all" && stockIssueReason(r) !== issueFilter) return false;
      return true;
    });
  }, [issueFilter, paymentFilter, rows, search, warehouseFilter]);

  const groupedStokKurang = useMemo(
    () => (bucket === "stok_kurang" ? buildStokKurangGroups(filteredRows) : []),
    [bucket, filteredRows],
  );

  // Di keranjang Siap Input, tampilkan urut prioritas fulfillment juga (paling atas = paling
  // didahulukan) biar konsisten dengan urutan alokasi stok.
  const displayRows = useMemo(
    () => (bucket === "ready" ? [...filteredRows].sort(comparePriorityRow) : filteredRows),
    [bucket, filteredRows],
  );
  const selectable = bucket === "bad_kodepos" || bucket === "needs_review";
  const selectableRows = bucket === "needs_review"
    ? filteredRows.filter((row) => row.needsReviewReason !== "assignee_unmapped" && Boolean(row.notes?.trim()))
    : filteredRows;
  const selectedVisibleRows = selectableRows.filter((row) => selectedIds.has(row.scalevOrderId));
  const allVisibleSelected = selectable && selectableRows.length > 0 && selectedVisibleRows.length === selectableRows.length;

  function toggleAllVisible() {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (allVisibleSelected) selectableRows.forEach((row) => next.delete(row.scalevOrderId));
      else selectableRows.forEach((row) => next.add(row.scalevOrderId));
      return next;
    });
  }

  const showPaymentFilter = bucket === "ready";
  const showWarehouseFilter = (bucket === "ready" || bucket === "stok_kurang") && warehouseOptions.length > 1;
  const showIssueFilter = bucket === "stok_kurang";
  const hasActiveFilters = Boolean(search) || paymentFilter !== "all" || warehouseFilter !== "all" || issueFilter !== "all";
  const showScoreColumn = bucket === "ready";

  function renderStockIssue(r: Row, groupSku?: string) {
    const shortages = parseShortages(r.validationNote).filter((shortage) => !groupSku || shortage.sku === groupSku);
    if (shortages.length > 0) {
      return (
        <div className="flex flex-col gap-0.5">
          {shortages.map((shortage) => (
            <span key={`${shortage.sku}-${shortage.warehouse}`} className="text-[12px] text-danger">
              Gudang {shortage.warehouse} · butuh {shortage.needed} · stok {shortage.available}
            </span>
          ))}
        </div>
      );
    }
    if (r.needsReviewReason === "gudang_mismatch") {
      const sourceWarehouse = shortWarehouseName(r.origin);
      const skuLabel = mismatchSkuLabel(r.validationNote);
      return (
        <div className="flex flex-col items-start gap-1">
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 font-medium"
            disabled={fixingId === r.scalevOrderId || !r.suggestedWarehouse}
            onClick={() => r.suggestedWarehouse && submitFixGudang(r.scalevOrderId, r.orderId, r.suggestedWarehouse)}
          >
            {fixingId === r.scalevOrderId ? "..." : `Ganti gudang ${sourceWarehouse} → ${r.suggestedWarehouse ?? "-"}`}
          </Button>
          <p className="max-w-[300px] truncate text-[11px] text-muted-foreground">SKU {skuLabel}</p>
        </div>
      );
    }
    if (r.needsReviewReason === "origin_unrecognized") {
      return (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-danger line-clamp-2">{r.validationNote}</span>
          <div className="flex gap-1">
            {["Kediri", "Bogor", "Depok"].map((wh) => (
              <Button
                key={wh}
                size="sm"
                variant="outline"
                disabled={fixingId === r.scalevOrderId}
                onClick={() => submitFixGudang(r.scalevOrderId, r.orderId, wh)}
              >
                {wh}
              </Button>
            ))}
          </div>
        </div>
      );
    }
    if (r.needsReviewReason === "unmapped_item") {
      return (
        <div className="flex items-start gap-2">
          <span className="text-[12px] text-danger line-clamp-2 flex-1">{r.validationNote}</span>
          <Link href="/mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "shrink-0" })}>
            Buka Pemetaan
          </Link>
        </div>
      );
    }
    if (r.needsReviewReason === "legacy_unresolvable") {
      return <span className="text-[12px] text-danger line-clamp-2">{r.validationNote}</span>;
    }
    return <span className="text-[12px] text-danger line-clamp-2">{r.validationNote ?? "Menunggu stok tersedia sesuai urutan prioritas."}</span>;
  }

  function renderRow(r: Row, groupSku?: string) {
    const risky = bucket === "ready" && isRiskyReceiver(r);
    const rowSelectable = bucket === "bad_kodepos" || (bucket === "needs_review" && r.needsReviewReason !== "assignee_unmapped" && Boolean(r.notes?.trim()));
    return (
          <TableRow key={r.id} className={risky ? "bg-danger-muted/60 hover:bg-danger-muted" : undefined}>
            {selectable && (
              <TableCell className="w-10">
                <input
                  type="checkbox"
                  checked={selectedIds.has(r.scalevOrderId)}
                  onChange={() => toggleSelected(r.scalevOrderId)}
                  disabled={!rowSelectable}
                  aria-label={`Pilih order ${r.orderId}`}
                  className="h-4 w-4 rounded border-border accent-primary"
                />
              </TableCell>
            )}
            <TableCell className="font-mono text-[12px]">{r.orderId}</TableCell>
            <TableCell className="max-w-[160px] truncate">
              <span className="inline-flex items-center gap-1">
                {risky && <AlertTriangle className="h-3 w-3 text-danger shrink-0" />}
                {r.receiverName ?? "-"}
              </span>
            </TableCell>
            <TableCell className="text-[12px]">
              {r.kecamatan ?? "-"}
              <span className="text-muted-foreground">, {r.city ?? "-"}</span>
            </TableCell>
            {bucket !== "stok_kurang" && (
              <TableCell className="font-mono text-[12px]">
                {bucket === "bad_kodepos" ? (
                  <span className="text-danger">{r.postalCode ?? "kosong"}</span>
                ) : (
                  r.postalCode ?? "-"
                )}
              </TableCell>
            )}
            {bucket === "bad_kodepos" && (
              <TableCell>
                <div className="flex items-center gap-1.5">
                  <KodeposAutocomplete
                    value={edits[r.scalevOrderId] ?? r.suggestedKodepos ?? r.kodeposCandidates[0]?.kodepos ?? ""}
                    candidates={r.kodeposCandidates}
                    onChange={(v) => setEdits((s) => ({ ...s, [r.scalevOrderId]: v }))}
                    ariaLabel={`Kodepos pengganti untuk order ${r.orderId}`}
                  />
                </div>
                {r.suggestedKodepos ? (
                  <span className="text-[10px] text-muted-foreground">Saran sistem berdasarkan kecamatan: {r.suggestedKodepos}</span>
                ) : (
                  <span className="text-[10px] text-muted-foreground">{r.validationNote ?? "cek manual"}</span>
                )}
              </TableCell>
            )}
            {bucket === "stok_kurang" && <TableCell className="max-w-[360px]">{renderStockIssue(r, groupSku)}</TableCell>}
            {bucket === "needs_review" && (
              <TableCell className="max-w-[320px]">
                {r.needsReviewReason === "assignee_unmapped" ? (
                  <div className="flex items-start gap-2">
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-[12px] text-danger line-clamp-2">{r.validationNote ?? "CS belum dipetakan ke Mengantar"}</span>
                      <span className="text-[10px] text-muted-foreground">
                        Handler Scalev: {r.scalevHandlerName ?? "-"}{r.scalevHandlerEmail ? ` · ${r.scalevHandlerEmail}` : ""}
                      </span>
                    </div>
                    <Link href="/input-mengantar/handler-mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "shrink-0" })}>
                      Mapping
                    </Link>
                  </div>
                ) : (
                  <span className="text-[12px] text-warning line-clamp-2">{r.notes}</span>
                )}
              </TableCell>
            )}
            {(bucket === "ready" || bucket === "sent") && (
              <TableCell className="text-[12px]">
                <div className="flex flex-col gap-0.5">
                  <span>{r.scalevHandlerName ?? r.scalevHandlerEmail ?? "-"}</span>
                  {r.scalevHandlerName && r.scalevHandlerEmail ? (
                    <span className="text-[10px] text-muted-foreground">{r.scalevHandlerEmail}</span>
                  ) : null}
                </div>
              </TableCell>
            )}
            {(bucket === "ready" || bucket === "sent") && (
              <TableCell className="text-[12px]">
                {r.courier ?? "-"}
                {r.courierService ? <span className="text-muted-foreground"> {r.courierService}</span> : null}
              </TableCell>
            )}
            {bucket === "ready" && (
              <TableCell className="text-[12px] whitespace-nowrap">{fmtDateOnly(r.confirmedAt)}</TableCell>
            )}
            {showScoreColumn && (
              <TableCell>
                <ReceiverScoreCell r={r} />
              </TableCell>
            )}
            {bucket === "sent" && <TableCell className="font-mono text-[12px]">{r.resi ?? "-"}</TableCell>}
            {bucket === "failed" && (
              <TableCell className="max-w-[240px]">
                <span className="text-[11px] text-danger line-clamp-2">{r.sendError ?? "-"}</span>
              </TableCell>
            )}
            {bucket !== "stok_kurang" && <TableCell className="text-right tabular-nums">{r.quantity ?? "-"}</TableCell>}
            {bucket === "needs_review" && (
              <TableCell className="text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger hover:bg-danger-muted hover:text-danger"
                  aria-label={`Keluarkan order ${r.orderId} dari siklus`}
                  disabled={fixingId !== null}
                  onClick={() => submitExclude(r.scalevOrderId, r.orderId)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {fixingId === r.scalevOrderId ? "..." : "Keluarkan"}
                </Button>
              </TableCell>
            )}
            {bucket === "ready" && (
              <TableCell className="text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger hover:bg-danger-muted hover:text-danger"
                  aria-label={`Keluarkan order ${r.orderId} dari Siap Input`}
                  disabled={fixingId === r.scalevOrderId}
                  onClick={() => submitExclude(r.scalevOrderId, r.orderId)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {fixingId === r.scalevOrderId ? "..." : "Keluarkan"}
                </Button>
              </TableCell>
            )}
            {bucket === "excluded" && (
              <TableCell className="text-right">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={fixingId === r.scalevOrderId}
                  onClick={() => submitRestore(r.scalevOrderId, r.orderId)}
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  {fixingId === r.scalevOrderId ? "..." : "Kembalikan"}
                </Button>
              </TableCell>
            )}
            {bucket === "stok_kurang" && (
              <TableCell className="text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger hover:bg-danger-muted hover:text-danger"
                  aria-label={`Keluarkan order ${r.orderId} dari Masalah Stok`}
                  disabled={fixingId === r.scalevOrderId}
                  onClick={() => submitExclude(r.scalevOrderId, r.orderId)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {fixingId === r.scalevOrderId ? "..." : "Keluarkan"}
                </Button>
              </TableCell>
            )}
          </TableRow>
    );
  }

  const stockColumnCount = 5;

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-3 py-2">
        <div className="relative min-w-[260px] max-w-sm flex-1">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari Order ID, penerima, SKU, atau tujuan..."
            aria-label="Cari order Input Mengantar"
            className="h-8 pl-8 text-[12px]"
          />
        </div>

        {showIssueFilter && (
          <Select value={issueFilter} onValueChange={(value) => setIssueFilter(value ?? "all")}>
            <SelectTrigger className="w-[210px] text-[12px]" aria-label="Filter jenis masalah stok">
              <SelectValue>
                {(value: string | null) => (value && value !== "all" ? STOCK_ISSUE_META[value]?.label : "Semua masalah stok")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua masalah stok</SelectItem>
              {issueOptions.map((value) => (
                <SelectItem key={value} value={value}>{STOCK_ISSUE_META[value].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {showWarehouseFilter && (
          <Select value={warehouseFilter} onValueChange={(value) => setWarehouseFilter(value ?? "all")}>
            <SelectTrigger className="w-[170px] text-[12px]" aria-label="Filter gudang">
              <SelectValue>
                {(value: string | null) => (!value || value === "all" ? "Semua gudang" : value)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua gudang</SelectItem>
              {warehouseOptions.map((warehouse) => (
                <SelectItem key={warehouse} value={warehouse}>{warehouse}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {showPaymentFilter && (
          <Select value={paymentFilter} onValueChange={(value) => setPaymentFilter(value ?? "all")}>
            <SelectTrigger className="w-[145px] text-[12px]" aria-label="Filter pembayaran">
              <SelectValue>
                {(value: string | null) => (value === "cod" ? "COD" : value === "non_cod" ? "Non-COD" : "Semua pembayaran")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua pembayaran</SelectItem>
              <SelectItem value="cod">COD</SelectItem>
              <SelectItem value="non_cod">Non-COD</SelectItem>
            </SelectContent>
          </Select>
        )}

        {hasActiveFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setPaymentFilter("all");
              setWarehouseFilter("all");
              setIssueFilter("all");
            }}
          >
            <X className="h-3.5 w-3.5" />
            Reset filter
          </Button>
        )}

        {selectable && (
          <>
            <Button variant="outline" size="sm" onClick={toggleAllVisible} disabled={fixingId === "bulk" || selectableRows.length === 0}>
              {allVisibleSelected ? "Batal pilih semua" : `Pilih semua yang bisa dicek (${selectableRows.length})`}
            </Button>
            {bucket === "bad_kodepos" && (
              <Button size="sm" onClick={() => submitBulkKodepos(selectedVisibleRows)} disabled={fixingId === "bulk" || selectedVisibleRows.length === 0}>
                {fixingId === "bulk" ? "Menyimpan..." : `Simpan & Lanjut (${selectedVisibleRows.length})`}
              </Button>
            )}
            {bucket === "needs_review" && (
              <Button size="sm" onClick={() => submitBulkNotes(selectedVisibleRows)} disabled={fixingId === "bulk" || selectedVisibleRows.length === 0}>
                {fixingId === "bulk" ? "Menyimpan..." : `Tandai Sudah Dicek (${selectedVisibleRows.length})`}
              </Button>
            )}
          </>
        )}

        <span className="ml-auto whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
          {hasActiveFilters ? `Menampilkan ${filteredRows.length} dari ${rows.length} order` : `${rows.length} order`}
        </span>
      </div>

      {filteredRows.length === 0 ? (
        <div className="py-12 text-center text-[12px] text-muted-foreground">
          Tidak ada order yang cocok dengan pencarian atau filter.
        </div>
      ) : (
        <div className="max-h-[calc(100vh-360px)] min-h-[220px] overflow-auto [&>[data-slot=table-container]]:overflow-visible">
          <Table className="[&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2 [&_th]:text-[10px] [&_th]:uppercase [&_th]:tracking-wider">
            <TableHeader className="sticky top-0 z-10 shadow-sm">
              <TableRow className="bg-muted/90 hover:bg-muted/90">
                {selectable && (
                  <TableHead className="w-10">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      aria-label="Pilih semua order yang tampil"
                      className="h-4 w-4 rounded border-border accent-primary"
                    />
                  </TableHead>
                )}
                <TableHead>Order ID</TableHead>
                <TableHead>Penerima</TableHead>
                <TableHead>Tujuan</TableHead>
                {bucket !== "stok_kurang" && <TableHead>Kodepos</TableHead>}
                {bucket === "bad_kodepos" && <TableHead>Perbaiki Kodepos</TableHead>}
                {bucket === "stok_kurang" && <TableHead>Masalah / Tindakan</TableHead>}
                {bucket === "needs_review" && <TableHead>Notes / Masalah CS</TableHead>}
                {(bucket === "ready" || bucket === "sent") && <TableHead>CS</TableHead>}
                {(bucket === "ready" || bucket === "sent") && <TableHead>Kurir</TableHead>}
                {bucket === "ready" && <TableHead>Tgl Konfirmasi</TableHead>}
                {showScoreColumn && <TableHead>Skor Penerima</TableHead>}
                {bucket === "sent" && <TableHead>Resi</TableHead>}
                {bucket === "failed" && <TableHead>Error</TableHead>}
                {bucket !== "stok_kurang" && <TableHead className="text-right">Qty</TableHead>}
                {(bucket === "ready" || bucket === "needs_review" || bucket === "excluded" || bucket === "stok_kurang") && <TableHead className="text-right">Aksi</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {bucket === "stok_kurang"
                ? groupedStokKurang.map((group) => {
                    const isExpanded = expandedGroups.has(group.key);
                    const groupSku = group.key.startsWith("sku:") ? group.key.slice(4) : undefined;
                    const detail =
                      group.shortages.length > 0
                        ? group.shortages
                            .map((shortage) => `gudang ${shortage.warehouse}: butuh ${shortage.needed} dari ${shortage.ordersCount} order, stok ${shortage.available}`)
                            .join(" · ")
                        : STOCK_ISSUE_META[group.issueReason].description;
                    return (
                      <Fragment key={group.key}>
                        <TableRow className="bg-muted/40 select-none hover:bg-muted/60">
                          <TableCell colSpan={stockColumnCount} className="p-0">
                            <button
                              type="button"
                              className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[11px] font-semibold normal-case tracking-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                              onClick={() => toggleStockGroup(group.key)}
                              aria-expanded={isExpanded}
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              )}
                              <PackageX className="h-3.5 w-3.5 shrink-0 text-danger" />
                              {group.label}
                              <span className="font-normal text-muted-foreground">· {group.rows.length} order · {detail}</span>
                            </button>
                          </TableCell>
                        </TableRow>
                        {isExpanded && group.rows.map((row) => renderRow(row, groupSku))}
                      </Fragment>
                    );
                  })
                : displayRows.map((row) => renderRow(row))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
  Upload,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
  ArrowRight,
  Pause,
  Play,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { errorToastOptions } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRp } from "@/lib/format";
import { effectiveFeatures } from "@/lib/features";
import { FilterEmptyState, NextStepEmptyState } from "@/components/list-empty-state";

interface RopItem {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  smartAvg: number;
  avg3d: number;
  rop: number;
  orderQty: number;
  poActiveQty: number;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  status: "OUT_OF_STOCK" | "REORDER" | "SLOW_MOVING" | "OVERSTOCK" | "OK" | "NO_DATA" | "PAUSED";
  momentum: "rising" | "falling" | "stable";
  reorderEnabled?: boolean;
  adOffHint?: boolean;
  resumeHint?: boolean;
  velocitySpikeHint?: boolean;
}

const statusBadge: Record<string, { label: string; className: string; dotClass: string }> = {
  OUT_OF_STOCK: { label: "Habis", className: "bg-danger-solid text-white hover:bg-danger-solid", dotClass: "bg-white/85" },
  REORDER: { label: "Reorder", className: "bg-danger-muted text-danger hover:bg-danger-muted border-danger-border", dotClass: "bg-danger-solid" },
  SLOW_MOVING: { label: "Lambat laku", className: "bg-warning-muted text-warning hover:bg-warning-muted border-warning-border", dotClass: "bg-warning-solid" },
  OVERSTOCK: { label: "Overstock", className: "bg-orange-muted text-orange hover:bg-orange-muted border-orange-border", dotClass: "bg-orange-solid" },
  OK: { label: "Aman", className: "bg-success-muted text-success hover:bg-success-muted border-success-border", dotClass: "bg-success-solid" },
  NO_DATA: { label: "No Data", className: "bg-neutral-muted text-muted-foreground hover:bg-neutral-muted border-neutral-border", dotClass: "bg-neutral-solid" },
  PAUSED: { label: "Dijeda", className: "bg-violet-muted text-violet hover:bg-violet-muted border-violet-border", dotClass: "bg-violet-solid" },
};

// Kode gudang 3-huruf untuk breakdown stok di bawah nama produk (KDR 42 · BGR 12)
const WH_CODE: Record<string, string> = { Kediri: "KDR", Bogor: "BGR", Depok: "DPK" };
const formatId = new Intl.NumberFormat("id-ID");
const reorderLocks = new Set<string>();
function whBreakdown(stockByWarehouse: { warehouseName: string; quantity: number }[]) {
  const parts = stockByWarehouse
    .filter((w) => w.quantity > 0)
    .map((w) => `${WH_CODE[w.warehouseName] ?? w.warehouseName.slice(0, 3).toUpperCase()} ${formatId.format(w.quantity)}`);
  return parts.length ? parts.join(" · ") : "stok 0";
}

function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pinnedRef = useRef(false);
  return (
    <Tooltip
      open={open}
      onOpenChange={(next, details) => {
        const reason = details.reason;
        if (!next && pinnedRef.current && (reason === "trigger-hover" || reason === "trigger-press")) return;
        if (!next) pinnedRef.current = false;
        setOpen(next);
      }}
    >
      <TooltipTrigger
        type="button"
        aria-label={label}
        closeOnClick={false}
        onClick={(event) => {
          event.stopPropagation();
          pinnedRef.current = true;
          setOpen(true);
        }}
        className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[11px] leading-none text-current outline-none before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-x-1/2 before:-translate-y-1/2 before:content-[''] hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden="true">ⓘ</span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="block max-w-[240px] whitespace-normal text-left leading-snug">
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

type SortKey = "sku" | "name" | "totalStock" | "smartAvg" | "rop" | "orderQty" | "status";
type SortDir = "asc" | "desc";
type FilterTab = "deadstock" | "alert" | "ok" | "slow" | "paused" | "spike" | "resume";
const PAGE_SIZE = 50;

const STATUS_ORDER: Record<string, number> = {
  OUT_OF_STOCK: 0, REORDER: 1, SLOW_MOVING: 2, OVERSTOCK: 3, NO_DATA: 4, OK: 5, PAUSED: 6,
};

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="h-3 w-3 ml-1 opacity-30" />;
  return dir === "asc"
    ? <ArrowUp className="h-3 w-3 ml-1 text-primary" />
    : <ArrowDown className="h-3 w-3 ml-1 text-primary" />;
}

export default function DashboardPage() {
  const { data: session } = useSession();
  const canUpload = effectiveFeatures(session?.user?.role, session?.user?.allowedFeatures).includes("upload");
  const [ropData, setRopData] = useState<RopItem[]>([]);
  const [hppMap, setHppMap] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("status");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [filterTab, setFilterTab] = useState<FilterTab>("alert");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [unmappedCount, setUnmappedCount] = useState(0);
  const [updatingReorderIds, setUpdatingReorderIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    async function fetchData(retries = 3) {
      for (let i = 0; i < retries; i++) {
        try {
          const r = await fetch("/api/rop");
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = await r.json();
          if (data && Array.isArray(data.items)) {
            setRopData(data.items);
            setHppMap(data.hppMap ?? {});
            setLoading(false);
            return;
          }
          throw new Error("Invalid response");
        } catch {
          if (i === retries - 1) {
            setError(true);
            setLoading(false);
          }
          await new Promise((res) => setTimeout(res, 1000));
        }
      }
    }
    fetchData();
    // Samakan angka banner dengan tab Mapping Scalev: hanya item Scalev dari
    // toko yang requireMapping=true. Item Mengantar, Gudang, dan data legacy
    // tanpa storeId tidak boleh ikut dilabeli sebagai produk Scalev.
    fetch("/api/unmapped-items?source=scalev&storeOn=true").then(r => r.json()).then(data => {
      if (Array.isArray(data)) setUnmappedCount(data.length);
    }).catch(() => {});
  }, []);

  // Pause dipertahankan secara lokal setelah PATCH sukses. Jangan langsung mengganti
  // seluruh tabel dengan snapshot /api/rop karena respons itu bisa masih berasal dari
  // cache lama dan membuat produk terlihat aktif lagi walau database sudah ter-update.
  const toggleReorder = useCallback(async (item: RopItem, nextEnabled: boolean) => {
    const productId = item.productId;
    if (reorderLocks.has(productId)) return;
    reorderLocks.add(productId);
    setUpdatingReorderIds((prev) => new Set(prev).add(productId));

    if (!nextEnabled) {
      setRopData((prev) =>
        prev.map((r) =>
          r.productId === productId
            ? {
                ...r,
                reorderEnabled: false,
                status: "PAUSED",
                orderQty: 0,
                adOffHint: false,
                resumeHint: r.avg3d > 0,
                velocitySpikeHint: false,
              }
            : r
        )
      );
    }

    let updateSaved = false;
    try {
      const res = await fetch(`/api/products/${productId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reorderEnabled: nextEnabled }),
      });
      const updatedProduct = await res.json().catch(() => null);
      if (!res.ok || updatedProduct?.reorderEnabled !== nextEnabled) throw new Error();
      updateSaved = true;

      if (!nextEnabled) {
        toast.success("Produk dijeda — tidak disarankan beli lagi");
        return;
      }

      // Resume perlu hitung ulang status/orderQty. Cache sudah di-invalidasi oleh PATCH;
      // cache-buster + no-store memastikan hasil ini tidak memakai snapshot browser lama.
      const ropRes = await fetch(`/api/rop?refresh=${Date.now()}`, { cache: "no-store" });
      if (!ropRes.ok) throw new Error();
      const rop = await ropRes.json();
      const refreshedItem = Array.isArray(rop?.items)
        ? rop.items.find((candidate: RopItem) => candidate.productId === productId)
        : undefined;
      if (!refreshedItem || refreshedItem.reorderEnabled !== true) throw new Error();

      // Merge satu produk saja agar respons refresh yang tumpang tindih tidak menimpa
      // perubahan Pause/Resume pada produk lain.
      setRopData((prev) =>
        prev.map((r) => (r.productId === productId ? refreshedItem : r))
      );
      toast.success("Reorder diaktifkan");
    } catch {
      if (!updateSaved) {
        // PATCH gagal: kembalikan hanya produk ini ke kondisi sebelum klik.
        setRopData((prev) =>
          prev.map((r) => (r.productId === productId ? item : r))
        );
        toast.error("Perubahan jeda gagal disimpan. Periksa koneksi lalu coba lagi.", errorToastOptions);
      } else {
        // Resume sudah tersimpan, tetapi kalkulasi ROP gagal dimuat. Jangan tampilkan
        // sebagai Paused lagi karena itu bertentangan dengan keadaan database.
        setRopData((prev) =>
          prev.map((r) =>
            r.productId === productId
              ? { ...r, reorderEnabled: true, status: "OK", orderQty: 0, resumeHint: false }
              : r
          )
        );
        toast.warning("Reorder sudah aktif — muat ulang untuk memperbarui rekomendasi");
      }
    } finally {
      reorderLocks.delete(productId);
      setUpdatingReorderIds((prev) => {
        const next = new Set(prev);
        next.delete(productId);
        return next;
      });
    }
  }, []);

  const toggleSort = useCallback((key: SortKey) => {
    setSortKey((prev) => {
      if (prev === key) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        return key;
      }
      setSortDir("desc");
      return key;
    });
  }, []);

  const hppOf = (r: RopItem) => hppMap[r.productId] ?? 0;

  const deadstockRows = ropData.filter((r) => r.totalStock > 0 && r.smartAvg === 0);
  const alertRows = ropData.filter((r) => r.orderQty > 0);
  const slowRows = ropData.filter((r) => r.status === "SLOW_MOVING" || r.status === "OVERSTOCK");

  const deadstockCount = deadstockRows.length;
  const alertCount = alertRows.length;
  const slowMovingCount = slowRows.length;
  const pausedCount = ropData.filter((r) => r.status === "PAUSED").length;
  const resumeHintCount = ropData.filter((r) => r.resumeHint).length;
  const velocitySpikeCount = ropData.filter((r) => r.velocitySpikeHint).length;
  const okCount = ropData.filter(
    (r) =>
      r.orderQty === 0 &&
      r.status !== "SLOW_MOVING" &&
      r.status !== "OVERSTOCK" &&
      r.status !== "PAUSED" &&
      !(r.totalStock > 0 && r.smartAvg === 0)
  ).length;

  // Estimasi nilai uang per kategori. Deadstock & Slow Moving = nilai stok mengendap.
  // Perlu Beli = modal yang harus disiapkan (orderQty × hpp), bukan nilai stok.
  const deadstockValue = deadstockRows.reduce((a, r) => a + r.totalStock * hppOf(r), 0);
  const alertValue = alertRows.reduce((a, r) => a + r.orderQty * hppOf(r), 0);
  const slowValue = slowRows.reduce((a, r) => a + r.totalStock * hppOf(r), 0);

  // SKU yang relevan (stok/orderQty > 0) tapi HPP-nya 0 — belum dihitung di Est. Nilai.
  const deadstockNoHpp = deadstockRows.filter((r) => hppOf(r) === 0 && r.totalStock > 0).length;
  const alertNoHpp = alertRows.filter((r) => hppOf(r) === 0 && r.orderQty > 0).length;
  const slowNoHpp = slowRows.filter((r) => hppOf(r) === 0 && r.totalStock > 0).length;

  const filteredAndSorted = useMemo(() => {
    let data = ropData;

    // Filter by tab
    if (filterTab === "deadstock") {
      data = data.filter((r) => r.totalStock > 0 && r.smartAvg === 0);
    } else if (filterTab === "alert") {
      data = data.filter((r) => r.orderQty > 0);
    } else if (filterTab === "slow") {
      data = data.filter((r) => ["SLOW_MOVING", "OVERSTOCK"].includes(r.status));
    } else if (filterTab === "ok") {
      // Aman = tidak perlu action: orderQty 0, bukan slow/overstock, bukan deadstock,
      // bukan paused. Termasuk OUT_OF_STOCK yang sudah ditutupi PO aktif — badge "Habis"
      // tetap tampil di kolom status sebagai early warning visual.
      data = data.filter(
        (r) =>
          r.orderQty === 0 &&
          r.status !== "SLOW_MOVING" &&
          r.status !== "OVERSTOCK" &&
          r.status !== "PAUSED" &&
          !(r.totalStock > 0 && r.smartAvg === 0)
      );
    } else if (filterTab === "paused") {
      data = data.filter((r) => r.status === "PAUSED");
    } else if (filterTab === "spike") {
      data = data.filter((r) => r.velocitySpikeHint);
    } else if (filterTab === "resume") {
      data = data.filter((r) => r.resumeHint);
    }

    // Filter by search
    if (search) {
      const q = search.toLowerCase();
      data = data.filter(
        (r) => r.sku.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)
      );
    }

    // Sort
    const sorted = [...data];
    sorted.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "sku": cmp = a.sku.localeCompare(b.sku); break;
        case "name": cmp = a.name.localeCompare(b.name); break;
        case "totalStock": cmp = a.totalStock - b.totalStock; break;
        case "smartAvg": cmp = a.smartAvg - b.smartAvg; break;
        case "rop": cmp = a.rop - b.rop; break;
        case "orderQty": cmp = a.orderQty - b.orderQty; break;
        case "status": cmp = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9); break;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return sorted;
  }, [ropData, sortKey, sortDir, filterTab, search]);

  const columns: { key: SortKey | null; label: string; align: string; hide?: string; tip?: string }[] = [
    { key: "sku", label: "SKU", align: "text-left" },
    { key: "name", label: "Nama", align: "text-left", hide: "hidden md:table-cell" },
    { key: "totalStock", label: "Stok", align: "text-right" },
    { key: "smartAvg", label: "WMA", align: "text-right", hide: "hidden md:table-cell", tip: "Rata-rata penjualan per hari (7 hari terakhir diberi bobot lebih besar)" },
    { key: "rop", label: "ROP", align: "text-right", hide: "hidden md:table-cell", tip: "Titik reorder (s,S policy): velocity × lead time. Kalau stok + PO aktif ≤ ROP → trigger order sampai target. Kalau di atas ROP → belum waktunya order." },
    { key: null, label: "DOI", align: "text-right", tip: "Days of Inventory — stok cukup untuk berapa hari berdasarkan WMA. Merah ≤3 hari, Kuning >20 hari (overstocked)" },
    { key: "orderQty", label: "Order Qty", align: "text-right", tip: "Jumlah yang perlu dibeli ketika stok nembus ROP. = Target Stock - (Stok + PO Aktif). Target = velocity × (lead time + buffer days). Buffer: rising 7d, stable 5d, falling 2d." },
    { key: null, label: "PO Aktif", align: "text-right", hide: "hidden md:table-cell", tip: "Jumlah unit yang sudah dipesan tapi belum diterima" },
    { key: "status", label: "Status", align: "text-left", tip: "Habis = stok 0 | Reorder = perlu beli | Lambat laku = permintaan turun, stok menumpuk | Overstock = stok >30 hari | Aman = normal | Dijeda = saran beli dimatikan manual" },
    { key: null, label: "", align: "text-right" },
  ];

  function clearFilters() {
    setSearch("");
    setPage(1);
    const counts: Record<FilterTab, number> = {
      alert: alertCount,
      slow: slowMovingCount,
      deadstock: deadstockCount,
      paused: pausedCount,
      ok: okCount,
      spike: velocitySpikeCount,
      resume: resumeHintCount,
    };
    if (counts[filterTab] > 0) return;
    const fallback: FilterTab[] = ["alert", "slow", "deadstock", "paused", "ok"];
    setFilterTab(fallback.find((tab) => counts[tab] > 0) ?? "alert");
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-3">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">Dashboard</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5">Ringkasan inventory Anda</p>
        </div>
        <Link
          href="/upload"
          className={cn(
            buttonVariants({ className: "h-9 px-4 text-[13px] font-semibold" }),
            "focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          )}
        >
          <Upload className="mr-1 h-4 w-4" />
          Upload
        </Link>
      </div>

      {loading ? (
        <div className="text-muted-foreground py-6 text-center text-[13px]">Memuat data…</div>
      ) : error ? (
        <Card className="border-danger-border bg-danger-muted/50" role="alert">
          <CardContent className="py-6 text-center">
            <p className="text-danger font-medium mb-1 text-[14px]">Data dashboard gagal dimuat</p>
            <p className="text-[12px] text-muted-foreground mb-3">Periksa koneksi lalu tekan Muat ulang.</p>
            <Button variant="outline" size="sm" onClick={() => window.location.reload()}>Muat ulang</Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Stat tiles — accent bar kiri + angka mono */}
          <div className="grid gap-2.5 grid-cols-2 md:grid-cols-4">
            <div className="relative overflow-hidden rounded-xl bg-card px-4 py-3.5 ring-1 ring-border shadow-xs">
              <div className="absolute left-0 top-0 h-full w-[3px] bg-neutral-solid" />
              <p className="flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                Deadstock
                <InfoTip label="Penjelasan Deadstock">Produk yang punya stok tapi WMA = 0 (tidak ada penjualan) — stok mengendap tanpa pergerakan.</InfoTip>
              </p>
              <p className="mt-1 font-mono text-[25px] font-semibold leading-none text-foreground">{deadstockCount}</p>
              {deadstockCount > 0 && (
                <p className="mt-1.5 flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                  Est. Rp {formatRp(deadstockValue)}
                  <InfoTip label="Penjelasan estimasi Deadstock">Total HPP × stok semua SKU deadstock.</InfoTip>
                </p>
              )}
              {deadstockNoHpp > 0 && (
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-warning">
                  {deadstockNoHpp} SKU belum ada HPP
                  <InfoTip label="Penjelasan HPP Deadstock">SKU ini punya stok tapi HPP belum diisi. Belum dihitung di Est. Nilai.</InfoTip>
                </p>
              )}
            </div>
            <div className="relative overflow-hidden rounded-xl bg-card px-4 py-3.5 ring-1 ring-border shadow-xs">
              <div className="absolute left-0 top-0 h-full w-[3px] bg-danger-solid" />
              <p className={`flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-[0.06em] ${alertCount > 0 ? "text-danger" : "text-muted-foreground"}`}>
                Perlu Beli
                <InfoTip label="Penjelasan Perlu Beli">Produk yang Order Qty &gt; 0 — stok tidak cukup untuk memenuhi target hari.</InfoTip>
              </p>
              <p className={`mt-1 font-mono text-[25px] font-semibold leading-none ${alertCount > 0 ? "text-danger" : "text-foreground"}`}>{alertCount}</p>
              {alertCount > 0 && (
                <p className="mt-1.5 flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                  Est. modal Rp {formatRp(alertValue)}
                  <InfoTip label="Penjelasan estimasi Perlu Beli">Total Order Qty × HPP — estimasi modal yang harus disiapkan.</InfoTip>
                </p>
              )}
              {alertNoHpp > 0 && (
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-warning">
                  {alertNoHpp} SKU belum ada HPP
                  <InfoTip label="Penjelasan HPP Perlu Beli">SKU ini perlu dibeli tapi HPP belum diisi. Belum dihitung di Est. Nilai.</InfoTip>
                </p>
              )}
            </div>
            <div className="relative overflow-hidden rounded-xl bg-card px-4 py-3.5 ring-1 ring-border shadow-xs">
              <div className="absolute left-0 top-0 h-full w-[3px] bg-warning-solid" />
              <p className={`flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-[0.06em] ${slowMovingCount > 0 ? "text-warning" : "text-muted-foreground"}`}>
                Lambat laku
                <InfoTip label="Penjelasan Lambat laku">Permintaan turun dan stok cukup untuk lebih dari 20 hari, atau stok lebih dari 30 hari.</InfoTip>
              </p>
              <p className={`mt-1 font-mono text-[25px] font-semibold leading-none ${slowMovingCount > 0 ? "text-warning" : "text-foreground"}`}>{slowMovingCount}</p>
              {slowMovingCount > 0 && (
                <p className="mt-1.5 flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                  Est. Rp {formatRp(slowValue)}
                  <InfoTip label="Penjelasan estimasi Lambat laku">Total HPP × stok semua SKU lambat laku dan overstock.</InfoTip>
                </p>
              )}
              {slowNoHpp > 0 && (
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-warning">
                  {slowNoHpp} SKU belum ada HPP
                  <InfoTip label="Penjelasan HPP Lambat laku">SKU ini lambat laku tapi HPP belum diisi. Belum dihitung di Est. Nilai.</InfoTip>
                </p>
              )}
            </div>
            <div className="relative overflow-hidden rounded-xl bg-card px-4 py-3.5 ring-1 ring-border shadow-xs">
              <div className="absolute left-0 top-0 h-full w-[3px] bg-success-solid" />
              <p className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Aman</p>
              <p className="mt-1 font-mono text-[25px] font-semibold leading-none text-success">{okCount}</p>
              <p className="mt-1.5 text-[10px] font-medium text-muted-foreground">tidak perlu aksi</p>
            </div>
          </div>

          {/* Alert banners */}
          {unmappedCount > 0 && (
            <div className="flex items-center gap-2.5 rounded-xl border border-warning-border bg-warning-muted px-3.5 py-2.5">
              <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-warning-solid/20 text-[12px]">⚠</span>
              <p className="min-w-0 text-[12.5px] leading-snug text-warning">
                <strong>{unmappedCount} produk</strong> Scalev belum termapping
              </p>
              <Link
                href="/mapping"
                className={cn(
                  buttonVariants({
                    size: "sm",
                    variant: "outline",
                    className: "ml-auto h-7 shrink-0 border-warning-border bg-transparent px-2.5 text-[11.5px] font-semibold text-warning hover:bg-warning-muted",
                  }),
                  "focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                )}
              >
                Mapping
                <ArrowRight className="ml-0.5 h-3 w-3" />
              </Link>
            </div>
          )}
          {velocitySpikeCount > 0 && (
            <div className="flex items-center gap-2.5 rounded-xl border border-orange-border bg-orange-muted px-3.5 py-2.5">
              <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-orange-solid/20 text-[11px]">🚀</span>
              <p className="min-w-0 text-[12.5px] leading-snug text-orange">
                <strong>{formatId.format(velocitySpikeCount)} produk</strong> lonjakan penjualan — 3 hari terakhir di atas rata-rata
              </p>
              <Button
                size="sm"
                variant="outline"
                className="ml-auto h-7 shrink-0 border-orange-border bg-transparent px-2.5 text-[11.5px] font-semibold text-orange hover:bg-orange-muted"
                onClick={() => { setSearch(""); setFilterTab("spike"); setPage(1); }}
              >
                Cek
                <ArrowRight className="ml-0.5 h-3 w-3" />
              </Button>
            </div>
          )}
          {resumeHintCount > 0 && (
            <div className="flex items-center gap-2.5 rounded-xl border border-violet-border bg-violet-muted px-3.5 py-2.5">
              <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-solid/20 text-[11px]">🔔</span>
              <p className="min-w-0 text-[12.5px] leading-snug text-violet">
                <strong>{formatId.format(resumeHintCount)} dijeda</strong> mendadak ada penjualan — iklan dinyalakan lagi?
              </p>
              <Button
                size="sm"
                variant="outline"
                className="ml-auto h-7 shrink-0 border-violet-border bg-transparent px-2.5 text-[11.5px] font-semibold text-violet hover:bg-violet-muted"
                onClick={() => { setSearch(""); setFilterTab("resume"); setPage(1); }}
              >
                Cek
                <ArrowRight className="ml-0.5 h-3 w-3" />
              </Button>
            </div>
          )}

          {/* Filter segmented control + Search */}
          <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-2">
            <div className="flex min-w-0 max-w-full flex-wrap gap-0.5 rounded-[10px] bg-secondary p-[3px]">
              {([
                ["alert", `Perlu Beli`, alertCount],
                ["slow", `Lambat laku`, slowMovingCount],
                ["deadstock", `Dead`, deadstockCount],
                ["paused", `Dijeda`, pausedCount],
                ["ok", `Aman`, null],
              ] as [FilterTab, string, number | null][]).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filterTab === key}
                  onClick={() => { setFilterTab(key); setPage(1); }}
                  className={`shrink-0 rounded-lg border px-2.5 py-[5px] text-[11.5px] outline-none transition-[color,background-color,border-color,box-shadow] focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring ${
                    filterTab === key
                      ? "border-foreground bg-card font-semibold text-foreground shadow-sm"
                      : "border-transparent font-medium text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}{count != null && count > 0 ? ` (${count})` : ""}
                </button>
              ))}
            </div>
            {filterTab === "spike" && (
              <button
                type="button"
                onClick={() => { setFilterTab("alert"); setPage(1); }}
                className="rounded-lg border border-orange-border bg-orange-muted px-2.5 py-[5px] text-[11.5px] font-semibold text-orange"
                aria-label={`Lonjakan penjualan (${formatId.format(velocitySpikeCount)}), hapus filter`}
              >
                <span aria-hidden="true">🚀</span> Lonjakan penjualan ({formatId.format(velocitySpikeCount)}) <span aria-hidden="true">×</span>
              </button>
            )}
            {filterTab === "resume" && (
              <button
                type="button"
                onClick={() => { setFilterTab("alert"); setPage(1); }}
                className="rounded-lg border border-violet-border bg-violet-muted px-2.5 py-[5px] text-[11.5px] font-semibold text-violet"
                aria-label={`Dijeda + ada penjualan (${formatId.format(resumeHintCount)}), hapus filter`}
              >
                <span aria-hidden="true">🔔</span> Dijeda + ada penjualan ({formatId.format(resumeHintCount)}) <span aria-hidden="true">×</span>
              </button>
            )}
            <div className="relative flex-1 min-w-[140px] max-w-xs">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
              <Input
                aria-label="Cari SKU atau nama produk"
                placeholder="Cari SKU / nama…"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                className="pl-7 h-8 md:text-[12px] rounded-lg bg-card"
              />
            </div>
            <span className="font-mono text-[11.5px] text-muted-foreground">
              {filteredAndSorted.length} produk
            </span>
            {search && <button onClick={() => { setSearch(""); setPage(1); }} className="text-[11px] text-muted-foreground hover:text-foreground underline">Reset</button>}
          </div>

          {/* Unified table */}
          <Card className="min-w-0 overflow-hidden py-0">
            <CardContent className="min-w-0 overflow-x-auto p-0">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2.5">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {columns.map((col) => {
                      const ariaSort = col.key
                        ? sortKey === col.key
                          ? sortDir === "asc" ? "ascending" : "descending"
                          : "none"
                        : undefined;
                      return (
                      <TableHead
                        key={col.label || "aksi"}
                        aria-sort={ariaSort}
                        className={`sticky top-0 z-10 bg-muted border-b ${col.align} ${col.key ? "hover:bg-secondary" : ""} ${col.hide ?? ""}`}
                      >
                        <span className="inline-flex items-center gap-0.5">
                          {col.key ? (
                            <button
                              type="button"
                              className="inline-flex items-center bg-transparent uppercase"
                              onClick={() => toggleSort(col.key as SortKey)}
                            >
                              {col.label}
                              <SortIcon active={sortKey === col.key} dir={sortDir} />
                            </button>
                          ) : (
                            <span className="inline-flex items-center uppercase">
                              {col.label}
                            </span>
                          )}
                          {col.tip ? <InfoTip label={`Penjelasan ${col.label}`}>{col.tip}</InfoTip> : null}
                        </span>
                      </TableHead>
                      );
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredAndSorted.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="py-10 text-center">
                        {ropData.length === 0 && search.trim() === "" ? (
                          <NextStepEmptyState
                            lead="Belum ada stok."
                            action="Upload stok gudang dulu."
                            href={canUpload ? "/upload" : undefined}
                          />
                        ) : (
                          <FilterEmptyState noun="produk" query={search} onClear={clearFilters} />
                        )}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredAndSorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((item) => {
                      const badge = statusBadge[item.status];
                      const doi = item.smartAvg > 0 ? Math.round(item.totalStock / item.smartAvg) : item.totalStock > 0 ? 999 : 0;
                      const isSlowMoving = item.status === "SLOW_MOVING" || item.status === "OVERSTOCK";
                      const isUpdatingReorder = updatingReorderIds.has(item.productId);
                      return (
                        <TableRow key={item.productId} className={`border-border/40 hover:bg-muted/30 ${isSlowMoving ? "bg-warning-muted/50" : ""}`}>
                          <TableCell className="whitespace-normal font-mono text-[11px] max-md:break-words md:whitespace-nowrap">
                            <Link href={`/products/${item.productId}`} className="text-primary hover:underline">
                              {item.sku}
                            </Link>
                            <div className="mt-0.5 line-clamp-2 font-sans text-[12px] font-semibold leading-snug text-foreground md:hidden">
                              {item.name}
                            </div>
                          </TableCell>
                          <TableCell className="hidden max-w-[230px] whitespace-normal md:table-cell">
                            <div className="line-clamp-2 text-[12.5px] font-semibold text-foreground">{item.name}</div>
                            <div className="font-mono text-[10px] text-muted-foreground">{whBreakdown(item.stockByWarehouse)}</div>
                          </TableCell>
                          <TableCell className="text-right font-mono text-[12px] font-semibold text-foreground">{formatId.format(item.totalStock)}</TableCell>
                          <TableCell className="text-right font-mono text-[12px] hidden md:table-cell text-muted-foreground">{item.smartAvg > 0 ? item.smartAvg.toFixed(1) : "–"}</TableCell>
                          <TableCell className="text-right font-mono text-[12px] hidden md:table-cell">{item.rop > 0 ? item.rop.toFixed(0) : "–"}</TableCell>
                          <TableCell className="text-right">
                            {item.smartAvg > 0 ? (
                              <span className={`font-mono text-[12px] ${doi > 20 && item.momentum === "falling" ? "text-warning font-bold" : doi <= 3 ? "text-danger font-bold" : "text-muted-foreground"}`}>
                                {doi}d
                              </span>
                            ) : item.totalStock > 0 ? (
                              <span className="inline-flex items-center gap-0.5 text-warning text-[12px]">
                                <span aria-hidden="true">⚠</span>
                                <span className="sr-only">Tidak ada penjualan, stok mengendap</span>
                                <InfoTip label="Penjelasan stok mengendap">Tidak ada penjualan, stok mengendap.</InfoTip>
                              </span>
                            ) : (
                              <span className="text-muted-foreground text-[12px]">–</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {item.orderQty > 0 ? (
                              <span className="font-mono text-[12px] font-bold text-danger">{formatId.format(item.orderQty)}</span>
                            ) : (
                              <span className="text-muted-foreground text-[12px]">–</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right hidden md:table-cell">
                            {item.poActiveQty > 0 ? (
                              <Badge className="bg-info-muted text-info hover:bg-info-muted border-info-border font-mono text-[10.5px] px-1.5 py-0 h-4">
                                {item.poActiveQty}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground text-[12px]">–</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1 flex-wrap">
                              <Badge className={`${badge.className} gap-1.5 text-[11px] px-2 py-0 h-[19px]`}>
                                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${badge.dotClass}`} />
                                {badge.label}
                              </Badge>
                              {item.velocitySpikeHint && (
                                <Badge className="overflow-visible bg-orange-muted text-orange hover:bg-orange-muted border-orange-border text-[9px] px-1 py-0 h-4">
                                  <span aria-hidden="true">🚀</span>
                                  <span className="sr-only">Lonjakan penjualan</span>
                                  <InfoTip label="Penjelasan lonjakan penjualan">Lonjakan penjualan — rata-rata 3 hari jauh di atas WMA.</InfoTip>
                                </Badge>
                              )}
                              {item.adOffHint && (
                                <Badge className="overflow-visible bg-warning-muted text-warning hover:bg-warning-muted border-warning-border text-[9px] px-1 py-0 h-4">
                                  <span aria-hidden="true">💡</span>
                                  <span className="sr-only">Kemungkinan iklan mati</span>
                                  <InfoTip label="Penjelasan iklan mati">3 hari terakhir tidak ada penjualan tapi stok masih ada — kemungkinan iklan mati.</InfoTip>
                                </Badge>
                              )}
                              {item.resumeHint && (
                                <Badge className="overflow-visible bg-violet-muted text-violet hover:bg-violet-muted border-violet-border text-[9px] px-1 py-0 h-4">
                                  <span aria-hidden="true">🔔</span>
                                  <span className="sr-only">Dijeda tapi ada penjualan</span>
                                  <InfoTip label="Penjelasan dijeda dengan penjualan">Produk dijeda tapi mendadak ada penjualan.</InfoTip>
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            {item.reorderEnabled === false ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => { if (!isUpdatingReorder) toggleReorder(item, true); }}
                                aria-disabled={isUpdatingReorder || undefined}
                                aria-busy={isUpdatingReorder || undefined}
                                aria-label={isUpdatingReorder ? "Menyimpan…" : "Lanjutkan saran beli"}
                                className="h-[26px] border-violet-border bg-violet-muted px-2.5 text-[10.5px] font-semibold text-violet hover:bg-violet-muted aria-disabled:opacity-60"
                              >
                                {isUpdatingReorder ? (
                                  <Loader2 className="h-2.5 w-2.5 mr-0.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                                ) : (
                                  <Play className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
                                )}
                                {isUpdatingReorder ? "Menyimpan…" : "Lanjutkan"}
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-[26px] px-2.5 text-[10.5px] font-semibold text-muted-foreground hover:text-foreground aria-disabled:opacity-60"
                                onClick={() => { if (!isUpdatingReorder) toggleReorder(item, false); }}
                                aria-disabled={isUpdatingReorder || undefined}
                                aria-busy={isUpdatingReorder || undefined}
                                aria-label={isUpdatingReorder ? "Menyimpan…" : "Jeda saran beli"}
                              >
                                {isUpdatingReorder ? (
                                  <Loader2 className="h-2.5 w-2.5 mr-0.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                                ) : (
                                  <Pause className="h-2.5 w-2.5 mr-0.5" aria-hidden="true" />
                                )}
                                {isUpdatingReorder ? "Menyimpan…" : "Jeda"}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Footer / Pagination */}
          {filteredAndSorted.length <= PAGE_SIZE && (
            <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground">
              <span>Menampilkan {filteredAndSorted.length} dari {ropData.length} produk</span>
              <span className="hidden md:inline">WMA · ROP dihitung dengan Weighted Moving Average</span>
            </div>
          )}
          {filteredAndSorted.length > PAGE_SIZE && (
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-muted-foreground">
                {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filteredAndSorted.length)} dari {filteredAndSorted.length}
              </span>
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Sebelumnya
                </Button>
                {Array.from({ length: Math.ceil(filteredAndSorted.length / PAGE_SIZE) }, (_, i) => i + 1)
                  .filter((p) => p === 1 || p === Math.ceil(filteredAndSorted.length / PAGE_SIZE) || Math.abs(p - page) <= 2)
                  .map((p, idx, arr) => {
                    const prev = arr[idx - 1];
                    const showEllipsis = prev != null && p - prev > 1;
                    return (
                      <span key={p} className="flex items-center">
                        {showEllipsis && <span className="px-1 text-[11px] text-muted-foreground">…</span>}
                        <Button
                          variant={p === page ? "default" : "outline"}
                          size="sm"
                          className="h-7 min-w-[28px] px-0 text-[11px]"
                          onClick={() => setPage(p)}
                        >
                          {p}
                        </Button>
                      </span>
                    );
                  })}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  disabled={page >= Math.ceil(filteredAndSorted.length / PAGE_SIZE)}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Berikutnya
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

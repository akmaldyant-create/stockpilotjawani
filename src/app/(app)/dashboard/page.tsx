"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  Upload,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
  ArrowRight,
  Pause,
  Play,
  Megaphone,
} from "lucide-react";
import { toast } from "sonner";
import { formatRp } from "@/lib/format";

interface RopItem {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  smartAvg: number;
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

const statusBadge: Record<string, { label: string; className: string }> = {
  OUT_OF_STOCK: { label: "Habis", className: "bg-red-600 text-white hover:bg-red-600" },
  REORDER: { label: "Reorder", className: "bg-red-100 text-red-700 hover:bg-red-100 border-red-200" },
  SLOW_MOVING: { label: "Slow Moving", className: "bg-amber-100 text-amber-700 hover:bg-amber-100 border-amber-200" },
  OVERSTOCK: { label: "Overstock", className: "bg-orange-100 text-orange-700 hover:bg-orange-100 border-orange-200" },
  OK: { label: "Aman", className: "bg-primary/10 text-primary hover:bg-primary/10 border-primary/20" },
  NO_DATA: { label: "No Data", className: "bg-gray-100 text-gray-600 hover:bg-gray-100 border-gray-200" },
  PAUSED: { label: "Paused", className: "bg-purple-100 text-purple-700 hover:bg-purple-100 border-purple-200" },
};

type SortKey = "sku" | "name" | "totalStock" | "smartAvg" | "rop" | "orderQty" | "status";
type SortDir = "asc" | "desc";
type FilterTab = "deadstock" | "alert" | "ok" | "slow" | "paused";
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
    // Fetch unmapped items count
    fetch("/api/unmapped-items").then(r => r.json()).then(data => {
      if (Array.isArray(data)) setUnmappedCount(data.length);
    }).catch(() => {});
  }, []);

  // Toggle pause/resume reorder for a product. Optimistic update — kalau gagal di-revert
  // dan kasih toast error.
  const toggleReorder = useCallback(async (productId: string, nextEnabled: boolean) => {
    setRopData((prev) =>
      prev.map((r) =>
        r.productId === productId
          ? { ...r, reorderEnabled: nextEnabled, status: nextEnabled ? r.status : ("PAUSED" as RopItem["status"]), orderQty: nextEnabled ? r.orderQty : 0 }
          : r
      )
    );
    try {
      const res = await fetch(`/api/products/${productId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reorderEnabled: nextEnabled }),
      });
      if (!res.ok) throw new Error();
      toast.success(nextEnabled ? "Reorder diaktifkan" : "Reorder di-pause");
      // Refresh ROP supaya status/orderQty di-recompute server-side
      fetch("/api/rop").then((r) => r.json()).then((d) => {
        if (d && Array.isArray(d.items)) {
          setRopData(d.items);
          setHppMap(d.hppMap ?? {});
        }
      });
    } catch {
      toast.error("Gagal update — coba lagi");
      // Revert via refresh
      fetch("/api/rop").then((r) => r.json()).then((d) => {
        if (d && Array.isArray(d.items)) {
          setRopData(d.items);
          setHppMap(d.hppMap ?? {});
        }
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
    { key: "status", label: "Status", align: "text-left", tip: "Habis = stok 0 | Reorder = perlu beli | Slow Moving = demand turun, stok menumpuk | Overstock = stok >30 hari | Aman = normal | Paused = reorder dimatikan manual" },
    { key: null, label: "", align: "text-right" },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Dashboard</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5">Ringkasan inventory Anda</p>
        </div>
        <Link href="/upload">
          <Button size="sm" className="h-8 rounded-full px-3 text-[12px]">
            <Upload className="mr-1 h-3.5 w-3.5" />
            Upload
          </Button>
        </Link>
      </div>

      {loading ? (
        <div className="text-muted-foreground py-6 text-center text-[13px]">Memuat data...</div>
      ) : error ? (
        <Card className="border-red-200 bg-red-50/50 rounded-2xl">
          <CardContent className="py-6 text-center">
            <p className="text-red-600 font-medium mb-1 text-[14px]">Gagal memuat data</p>
            <p className="text-[12px] text-muted-foreground mb-3">Database mungkin sedang tidak aktif.</p>
            <Button variant="outline" size="sm" onClick={() => window.location.reload()}>Refresh</Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Summary Cards — iOS stat tiles */}
          <div className="grid gap-2 grid-cols-2 md:grid-cols-4">
            <Card className={`rounded-2xl border ${deadstockCount > 0 ? "border-gray-300 bg-gray-50/50" : "border-border/60"}`}>
              <CardContent className="py-3 px-3.5">
                <p className={`text-[11px] font-medium tracking-wide uppercase ${deadstockCount > 0 ? "text-gray-600" : "text-muted-foreground"}`} title="Produk yang punya stok tapi WMA = 0 (tidak ada penjualan) — stok mengendap tanpa pergerakan">Deadstock</p>
                <p className={`text-[22px] font-semibold mt-0.5 tabular-nums ${deadstockCount > 0 ? "text-gray-700" : ""}`}>{deadstockCount}</p>
                {deadstockCount > 0 && (
                  <p className="text-[10px] text-muted-foreground mt-0.5 tabular-nums" title="Total HPP × stok semua SKU deadstock">
                    Est. Rp {formatRp(deadstockValue)}
                  </p>
                )}
                {deadstockNoHpp > 0 && (
                  <p className="text-[10px] text-amber-600 mt-0.5" title="SKU ini punya stok tapi HPP belum diisi (manualHpp kosong & tidak ada riwayat purchase order). Belum dihitung di Est. Nilai.">
                    {deadstockNoHpp} SKU belum ada HPP
                  </p>
                )}
              </CardContent>
            </Card>
            <Card className={`rounded-2xl border ${alertCount > 0 ? "border-red-200 bg-red-50/50" : "border-border/60"}`}>
              <CardContent className="py-3 px-3.5">
                <p className={`text-[11px] font-medium tracking-wide uppercase ${alertCount > 0 ? "text-red-600" : "text-muted-foreground"}`} title="Produk yang Order Qty > 0 — stok tidak cukup untuk memenuhi target days">Perlu Beli</p>
                <p className={`text-[22px] font-semibold mt-0.5 tabular-nums ${alertCount > 0 ? "text-red-700" : ""}`}>{alertCount}</p>
                {alertCount > 0 && (
                  <p className="text-[10px] text-muted-foreground mt-0.5 tabular-nums" title="Total Order Qty × HPP — estimasi modal yang harus disiapkan">
                    Est. Rp {formatRp(alertValue)}
                  </p>
                )}
                {alertNoHpp > 0 && (
                  <p className="text-[10px] text-amber-600 mt-0.5" title="SKU ini perlu dibeli tapi HPP belum diisi. Belum dihitung di Est. Nilai.">
                    {alertNoHpp} SKU belum ada HPP
                  </p>
                )}
              </CardContent>
            </Card>
            <Card className={`rounded-2xl border ${slowMovingCount > 0 ? "border-amber-200 bg-amber-50/50" : "border-border/60"}`}>
              <CardContent className="py-3 px-3.5">
                <p className={`text-[11px] font-medium tracking-wide uppercase ${slowMovingCount > 0 ? "text-amber-600" : "text-muted-foreground"}`} title="Produk dengan demand turun (falling) dan stok >20 hari, atau stok >30 hari — risiko dead stock">Slow Moving</p>
                <p className={`text-[22px] font-semibold mt-0.5 tabular-nums ${slowMovingCount > 0 ? "text-amber-700" : ""}`}>{slowMovingCount}</p>
                {slowMovingCount > 0 && (
                  <p className="text-[10px] text-muted-foreground mt-0.5 tabular-nums" title="Total HPP × stok semua SKU slow moving / overstock">
                    Est. Rp {formatRp(slowValue)}
                  </p>
                )}
                {slowNoHpp > 0 && (
                  <p className="text-[10px] text-amber-600 mt-0.5" title="SKU ini slow moving tapi HPP belum diisi. Belum dihitung di Est. Nilai.">
                    {slowNoHpp} SKU belum ada HPP
                  </p>
                )}
              </CardContent>
            </Card>
            <Card className="rounded-2xl border border-border/60">
              <CardContent className="py-3 px-3.5">
                <p className="text-[11px] font-medium tracking-wide uppercase text-muted-foreground">Aman</p>
                <p className="text-[22px] font-semibold mt-0.5 tabular-nums text-green-600">{okCount}</p>
              </CardContent>
            </Card>
          </div>

          {/* Unmapped items warning */}
          {unmappedCount > 0 && (
            <Card className="rounded-2xl border border-amber-300 bg-amber-50/70">
              <CardContent className="py-2.5 px-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  <p className="text-[12px] text-amber-800 leading-snug">
                    <strong>{unmappedCount} produk</strong> Scalev belum termapping
                  </p>
                </div>
                <Link href="/mapping">
                  <Button size="sm" variant="outline" className="h-7 px-2 text-[11px] border-amber-300 text-amber-700 hover:bg-amber-100">
                    Mapping
                    <ArrowRight className="h-3 w-3 ml-0.5" />
                  </Button>
                </Link>
              </CardContent>
            </Card>
          )}

          {/* Velocity spike */}
          {velocitySpikeCount > 0 && (
            <Card className="rounded-2xl border border-orange-200 bg-orange-50/60">
              <CardContent className="py-2.5 px-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                  <p className="text-[12px] text-orange-800 leading-snug">
                    <strong>{velocitySpikeCount} produk</strong> velocity spike — 3 hari terakhir di atas rata-rata
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px] border-orange-300 text-orange-700 hover:bg-orange-100"
                  onClick={() => { setSearch(""); setFilterTab("alert"); setPage(1); }}
                >
                  Cek
                  <ArrowRight className="h-3 w-3 ml-0.5" />
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Resume hint */}
          {resumeHintCount > 0 && (
            <Card className="rounded-2xl border border-purple-200 bg-purple-50/60">
              <CardContent className="py-2.5 px-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Megaphone className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                  <p className="text-[12px] text-purple-800 leading-snug">
                    <strong>{resumeHintCount} paused</strong> mendadak ada sales — iklan dinyalain lagi?
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px] border-purple-300 text-purple-700 hover:bg-purple-100"
                  onClick={() => { setFilterTab("paused"); setPage(1); }}
                >
                  Cek
                  <ArrowRight className="h-3 w-3 ml-0.5" />
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Filter segmented control + Search */}
          <div className="flex gap-2 items-center flex-wrap">
            <div className="flex gap-0.5 bg-muted/80 rounded-lg p-0.5">
              {([
                ["alert", `Perlu Beli`, alertCount],
                ["slow", `Slow`, slowMovingCount],
                ["deadstock", `Dead`, deadstockCount],
                ["paused", `Paused`, pausedCount],
                ["ok", `Aman`, null],
              ] as [FilterTab, string, number | null][]).map(([key, label, count]) => (
                <button
                  key={key}
                  onClick={() => { setFilterTab(key); setPage(1); }}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    filterTab === key
                      ? "bg-white text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}{count != null && count > 0 ? ` (${count})` : ""}
                </button>
              ))}
            </div>
            <div className="relative flex-1 min-w-[140px] max-w-xs">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
              <Input
                placeholder="Cari SKU / nama..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                className="pl-7 h-8 text-[12px] rounded-lg"
              />
            </div>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {filteredAndSorted.length} produk
            </span>
            {search && <button onClick={() => { setSearch(""); setPage(1); }} className="text-[11px] text-muted-foreground hover:text-foreground underline">Reset</button>}
          </div>

          {/* Unified table — iOS compact */}
          <Card className="rounded-2xl border border-border/60 overflow-hidden">
            <CardContent className="p-0 overflow-x-auto">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {columns.map((col) => (
                      <TableHead
                        key={col.label}
                        className={`sticky top-0 z-10 bg-white border-b ${col.align} ${col.key ? "cursor-pointer select-none hover:bg-muted/50" : ""} ${col.hide ?? ""}`}
                        onClick={col.key ? () => toggleSort(col.key as SortKey) : undefined}
                        title={col.tip}
                      >
                        <span className={`inline-flex items-center text-[10px] font-medium uppercase tracking-wide ${col.tip ? "border-b border-dashed border-muted-foreground/40 cursor-help" : ""}`}>
                          {col.label}
                          {col.key && <SortIcon active={sortKey === col.key} dir={sortDir} />}
                        </span>
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredAndSorted.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-10 text-[12px] text-muted-foreground">
                        {search ? "Tidak ada produk yang cocok" : "Tidak ada data"}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredAndSorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((item) => {
                      const badge = statusBadge[item.status];
                      const doi = item.smartAvg > 0 ? Math.round(item.totalStock / item.smartAvg) : item.totalStock > 0 ? 999 : 0;
                      const isSlowMoving = item.status === "SLOW_MOVING" || item.status === "OVERSTOCK";
                      return (
                        <TableRow key={item.productId} className={`hover:bg-muted/30 ${isSlowMoving ? "bg-amber-50/50" : ""}`}>
                          <TableCell className="font-mono text-[11px]">
                            <Link href={`/products/${item.productId}`} className="text-primary hover:underline">
                              {item.sku}
                            </Link>
                          </TableCell>
                          <TableCell className="text-[12px] hidden md:table-cell max-w-[220px] truncate">{item.name}</TableCell>
                          <TableCell className="text-right text-[12px] font-semibold tabular-nums">{item.totalStock.toLocaleString()}</TableCell>
                          <TableCell className="text-right text-[12px] hidden md:table-cell tabular-nums">{item.smartAvg.toFixed(1)}</TableCell>
                          <TableCell className="text-right text-[12px] font-medium hidden md:table-cell tabular-nums">{item.rop.toFixed(0)}</TableCell>
                          <TableCell className="text-right">
                            {item.smartAvg > 0 ? (
                              <span className={`text-[12px] tabular-nums ${doi > 20 && item.momentum === "falling" ? "text-amber-600 font-semibold" : doi <= 3 ? "text-red-600 font-semibold" : "text-muted-foreground"}`}>
                                {doi}d
                              </span>
                            ) : item.totalStock > 0 ? (
                              <span className="text-amber-600 text-[12px]" title="Tidak ada sales, stok mengendap">⚠</span>
                            ) : (
                              <span className="text-muted-foreground text-[12px]">-</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {item.orderQty > 0 ? (
                              <span className="font-semibold text-[12px] text-red-600 tabular-nums">{item.orderQty.toLocaleString()}</span>
                            ) : (
                              <span className="text-muted-foreground text-[12px]">-</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right hidden md:table-cell">
                            {item.poActiveQty > 0 ? (
                              <Badge className="bg-amber-100 text-amber-700 hover:bg-amber-100 border-amber-200 text-[10px] px-1.5 py-0 h-4 tabular-nums">
                                {item.poActiveQty}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground text-[12px]">-</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1 flex-wrap">
                              <Badge className={`${badge.className} text-[10px] px-1.5 py-0 h-4`}>{badge.label}</Badge>
                              {item.velocitySpikeHint && (
                                <Badge
                                  className="bg-orange-100 text-orange-800 hover:bg-orange-100 border-orange-300 text-[9px] px-1 py-0 h-4"
                                  title="Velocity spike — avg 3 hari jauh di atas WMA."
                                >
                                  🚀
                                </Badge>
                              )}
                              {item.adOffHint && (
                                <Badge
                                  className="bg-yellow-100 text-yellow-800 hover:bg-yellow-100 border-yellow-300 text-[9px] px-1 py-0 h-4"
                                  title="3 hari terakhir 0 sales tapi stok masih ada — kemungkinan iklan mati."
                                >
                                  💡
                                </Badge>
                              )}
                              {item.resumeHint && (
                                <Badge
                                  className="bg-purple-100 text-purple-800 hover:bg-purple-100 border-purple-300 text-[9px] px-1 py-0 h-4"
                                  title="Produk paused tapi mendadak ada sales."
                                >
                                  🔔
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            {item.reorderEnabled === false ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-1.5 text-[10px] border-purple-300 text-purple-700 hover:bg-purple-50 rounded-full"
                                onClick={() => toggleReorder(item.productId, true)}
                                title="Aktifkan reorder lagi"
                              >
                                <Play className="h-2.5 w-2.5 mr-0.5" /> Resume
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-foreground rounded-full"
                                onClick={() => toggleReorder(item.productId, false)}
                                title="Pause reorder (kalau iklan udah mati)"
                              >
                                <Pause className="h-2.5 w-2.5 mr-0.5" /> Pause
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

          {/* Pagination — compact */}
          {filteredAndSorted.length > PAGE_SIZE && (
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground tabular-nums">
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

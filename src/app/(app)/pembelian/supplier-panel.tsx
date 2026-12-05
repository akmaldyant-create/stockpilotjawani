"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/info-tip";
import { formatDate } from "@/lib/format";
import {
  MIN_RELIABLE_90D,
  MIN_RELIABLE_RECEIVED,
  type GapPo,
  type MonthLead,
} from "@/lib/supplier-performance";

type SupplierRow = {
  id: string;
  name: string;
  contact: string | null;
  shopeeUrl: string | null;
  note: string | null;
  receivedCount: number;
  medianLeadDays: number | null;
  meanLeadDays: number | null;
  orderedQty: number;
  gapQty: number;
  gapPct: number | null;
  posWithGap: number;
  posWithGapPct: number | null;
  damagedQty: number;
  damagedPct: number | null;
  reliable: boolean;
  monthly: MonthLead[];
  gapPos: GapPo[];
  skus: { sku: string; name: string }[];
};

type RangeKey = "90d" | "all";
type QuickFilter = "all" | "slow" | "issue";
type SortKey = "name" | "received" | "median" | "poGap";

const hari = (v: number | null) => (v == null ? "—" : `${v.toFixed(1).replace(".", ",")} hr`);
const persen = (v: number | null) => (v == null ? "—" : `${v.toFixed(1).replace(".", ",")}%`);
const isSlow = (r: SupplierRow) => r.medianLeadDays != null && r.medianLeadDays > 4;
const hasIssue = (r: SupplierRow) => r.posWithGapPct != null && r.posWithGapPct >= 5;

function monthLabel(ym: string) {
  const [year, month] = ym.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("id-ID", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function compareNullable(a: number | null, b: number | null, dir: 1 | -1) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return (a - b) * dir;
}

export function SupplierPanel({
  search,
  refreshKey,
  onEdit,
}: {
  search: string;
  refreshKey: number;
  onEdit: (supplier: Pick<SupplierRow, "id" | "name" | "contact" | "shopeeUrl" | "note">) => void;
}) {
  const [rows, setRows] = useState<SupplierRow[] | null>(null);
  const [loadingRange, setLoadingRange] = useState(false);
  const [error, setError] = useState(false);
  const [range, setRange] = useState<RangeKey>("90d");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [reliableOnly, setReliableOnly] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>("median");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const minPo = range === "90d" ? MIN_RELIABLE_90D : MIN_RELIABLE_RECEIVED;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/suppliers/performance?range=${range}`)
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then((data: SupplierRow[]) => {
        if (!cancelled) {
          setError(false);
          setRows(Array.isArray(data) ? data : []);
          setLoadingRange(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRows([]);
          setError(true);
          setLoadingRange(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [range, refreshKey]);

  const baseRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (reliableOnly && !row.reliable) return false;
      if (!query) return true;
      if (row.name.toLowerCase().includes(query)) return true;
      if (row.contact?.toLowerCase().includes(query)) return true;
      return row.skus.some((s) => s.sku.toLowerCase().includes(query) || s.name.toLowerCase().includes(query));
    });
  }, [rows, reliableOnly, search]);

  const slowCount = useMemo(() => baseRows.filter(isSlow).length, [baseRows]);
  const issueCount = useMemo(() => baseRows.filter(hasIssue).length, [baseRows]);
  const attentionCount = useMemo(() => baseRows.filter((r) => isSlow(r) || hasIssue(r)).length, [baseRows]);
  const avgLeadDays = useMemo(() => {
    const vals = baseRows.map((r) => r.medianLeadDays).filter((v): v is number => v != null);
    return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  }, [baseRows]);

  const sorted = useMemo(() => {
    const list = baseRows.filter((row) => {
      if (quickFilter === "slow") return isSlow(row);
      if (quickFilter === "issue") return hasIssue(row);
      return true;
    });
    list.sort((a, b) => {
      if (sortKey === "name") return a.name.localeCompare(b.name, "id") * sortDir;
      if (sortKey === "received") return (a.receivedCount - b.receivedCount) * sortDir;
      if (sortKey === "median") return compareNullable(a.medianLeadDays, b.medianLeadDays, sortDir);
      return compareNullable(a.posWithGapPct, b.posWithGapPct, sortDir);
    });
    return list;
  }, [baseRows, quickFilter, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 1 ? -1 : 1));
      return;
    }
    setSortKey(key);
    setSortDir(key === "name" ? 1 : -1);
  }

  const sortMark = (key: SortKey) => (sortKey === key ? (sortDir === 1 ? " ↑" : " ↓") : "");

  if (rows === null) {
    return <p className="py-6 text-center text-[13px] text-muted-foreground">Memuat supplier...</p>;
  }
  if (error) {
    return <p className="py-6 text-center text-[13px] text-danger">Gagal memuat performa supplier.</p>;
  }

  return (
    <div className="flex flex-col gap-3 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Periode performa supplier" className="inline-flex rounded-[10px] border border-border bg-card p-0.5">
          {([
            ["90d", "90 Hari"],
            ["all", "Semua Waktu"],
          ] as [RangeKey, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={range === key}
              onClick={() => {
                if (range === key) return;
                setExpandedId(null);
                setLoadingRange(true);
                setRange(key);
              }}
              className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition-colors ${
                range === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ["all", `Semua (${baseRows.length})`],
            ["slow", `Kirim Lambat (${slowCount})`],
            ["issue", `Ada Kurang/Rusak (${issueCount})`],
          ] as [QuickFilter, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={quickFilter === key}
              onClick={() => setQuickFilter(key)}
              className={`rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                quickFilter === key
                  ? "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)] text-[var(--bos-accent)]"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="ml-auto flex cursor-pointer items-center gap-2 text-[12px] text-foreground">
          <input
            type="checkbox"
            checked={reliableOnly}
            onChange={(e) => setReliableOnly(e.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--bos-accent)]"
          />
          Langganan saja (≥{minPo} PO)
        </label>
      </div>

      <div className={`grid grid-cols-1 gap-2.5 sm:grid-cols-3 ${loadingRange ? "opacity-60" : ""}`}>
        <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
          <p className="text-[11.5px] font-medium text-muted-foreground">Supplier Dipantau</p>
          <p className="mt-0.5 font-mono text-[18px] font-semibold text-foreground tabular-nums">
            {baseRows.length} <span className="font-sans text-[11.5px] font-normal text-muted-foreground">· {range === "90d" ? "90 hari terakhir" : "Semua waktu"}</span>
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
          <p className="text-[11.5px] font-medium text-muted-foreground">Rata-rata Lama Kirim</p>
          <p className="mt-0.5 font-mono text-[18px] font-semibold text-foreground tabular-nums">
            {avgLeadDays == null ? "—" : `${avgLeadDays.toFixed(1).replace(".", ",")} hari`}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
          <p className="text-[11.5px] font-medium text-muted-foreground">Perlu Perhatian</p>
          <p className={`mt-0.5 font-mono text-[18px] font-semibold tabular-nums ${attentionCount > 0 ? "text-warning" : "text-success"}`}>
            {attentionCount > 0 ? `${attentionCount} supplier` : "Semua aman"}
          </p>
        </div>
      </div>

      <div className={`overflow-x-auto rounded-2xl border border-border bg-card shadow-sm ${loadingRange ? "opacity-60" : ""}`}>
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="border-b bg-muted text-left text-xs font-medium text-muted-foreground">
              {([
                ["name", "Supplier", "pl-4 pr-3 text-left", undefined],
                ["received", "Total PO", "w-[92px] px-3 text-right whitespace-nowrap", undefined],
                ["median", "Lama Kirim", "w-[116px] px-3 text-right whitespace-nowrap", "Lama pengiriman paling umum dari tanggal pesan sampai barang tiba di gudang."],
                ["poGap", "Kualitas Kirim", "w-[180px] px-3 text-right whitespace-nowrap", "Jumlah PO yang datang kurang kirim atau rusak. Arahkan kursor untuk lihat % barang, atau klik baris untuk rincian."],
              ] as [SortKey, string, string, string | undefined][]).map(([key, label, cls, tip]) => (
                <th key={key} className={`bg-muted py-2.5 ${cls}`}>
                  {tip ? (
                    <InfoTip tip={tip} className="cursor-help">
                      <button type="button" className="font-medium" onClick={() => toggleSort(key)}>
                        {label}{sortMark(key)}
                      </button>
                    </InfoTip>
                  ) : (
                    <button type="button" className="font-medium" onClick={() => toggleSort(key)}>
                      {label}{sortMark(key)}
                    </button>
                  )}
                </th>
              ))}
              <th className="w-[120px] bg-muted px-3 py-2.5 text-right whitespace-nowrap font-medium">Status</th>
              <th className="w-[64px] bg-muted pl-3 pr-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[13px] text-muted-foreground">
                  {search ? `Tidak ada supplier yang cocok dengan "${search}"` : "Tidak ada supplier di filter ini"}
                </td>
              </tr>
            ) : sorted.map((row) => {
              const open = expandedId === row.id;
              const lead = row.medianLeadDays;
              const gapPct = row.posWithGapPct ?? 0;
              return (
                <Fragment key={row.id}>
                  <tr
                    className="cursor-pointer border-b border-border/40 hover:bg-muted/40"
                    onClick={() => setExpandedId(open ? null : row.id)}
                  >
                    <td className="max-w-[260px] pl-4 pr-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "" : "-rotate-90"}`} />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-semibold text-foreground" title={row.name}>{row.name}</div>
                          {!row.reliable && (
                            <span className="text-[11px] text-muted-foreground">Baru {row.receivedCount} PO</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[12px] tabular-nums whitespace-nowrap">{row.receivedCount}</td>
                    <td className={`px-3 py-2.5 text-right font-mono text-[12px] font-semibold tabular-nums whitespace-nowrap ${
                      lead != null && lead > 5 ? "text-danger" : lead != null && lead > 4 ? "text-warning" : "text-foreground"
                    }`}>
                      {hari(lead)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[12px] tabular-nums whitespace-nowrap">
                      {row.receivedCount === 0 ? "—" : row.posWithGap === 0 ? (
                        <span className="font-sans text-[12px] font-medium text-success">Utuh 100%</span>
                      ) : (
                        <InfoTip tip={`${row.gapQty.toLocaleString("id-ID")} dari ${row.orderedQty.toLocaleString("id-ID")} pcs (${persen(row.gapPct)}) tidak masuk stok bagus`}>
                          <span className={`cursor-help ${gapPct >= 10 ? "font-semibold text-danger" : "font-medium text-warning"}`}>
                            {row.posWithGap} PO bermasalah <span className="text-[11px] opacity-80">({persen(row.posWithGapPct)})</span>
                          </span>
                        </InfoTip>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {!row.reliable ? (
                        <span className="text-[11.5px] text-muted-foreground">Data sedikit</span>
                      ) : (lead ?? 0) > 5 || gapPct >= 15 ? (
                        <Badge variant="danger" className="text-[10.5px]">Perlu evaluasi</Badge>
                      ) : (lead ?? 0) > 4 || gapPct >= 5 ? (
                        <Badge variant="warning" className="text-[10.5px]">Perlu pantau</Badge>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-success">
                          <span className="size-1.5 rounded-full bg-success-solid" />Baik
                        </span>
                      )}
                    </td>
                    <td className="pl-3 pr-4 py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEdit(row);
                        }}
                      >
                        Edit
                      </Button>
                    </td>
                  </tr>
                  {open && (
                    <tr className="border-b border-border/40 bg-muted/20">
                      <td colSpan={6} className="px-4 py-3">
                        <SupplierDetail row={row} minPo={minPo} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SupplierDetail({ row, minPo }: { row: SupplierRow; minPo: number }) {
  const monthMax = row.monthly.reduce((max, month) => Math.max(max, month.medianDays), 0);
  return (
    <div className="space-y-3">
      {(row.contact || row.note) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
          {row.contact && <span>Kontak: <strong className="font-medium text-foreground">{row.contact}</strong></span>}
          {row.note && <span>Catatan: {row.note}</span>}
        </div>
      )}
      {row.damagedQty > 0 && (
        <p className="text-[12px] text-foreground">
          Rusak saat terima: <span className="font-mono">{row.damagedQty.toLocaleString("id-ID")} pcs</span> ({persen(row.damagedPct)} dari qty pesan). Sisanya adalah kurang kirim.
        </p>
      )}
      {row.reliable && row.monthly.length > 0 ? (
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Riwayat lama kirim per bulan</p>
          <div className="max-w-xl space-y-1">
            {row.monthly.map((month) => (
              <div key={month.month} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
                <span className="text-[11px] text-muted-foreground">{monthLabel(month.month)}</span>
                <span className="h-2 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${monthMax > 0 ? (month.medianDays / monthMax) * 100 : 0}%` }}
                  />
                </span>
                <span className="font-mono text-[11px] text-foreground">
                  {hari(month.medianDays)} <span className="text-muted-foreground">· {month.count} PO</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-[12px] text-muted-foreground">Grafik bulanan disembunyikan — belum {minPo} PO selesai.</p>
      )}

      {row.gapPos.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">Semua PO dari supplier ini diterima utuh.</p>
      ) : (
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Daftar PO kurang / rusak ({row.gapPos.length})</p>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b text-left text-xs font-medium text-muted-foreground">
                <th className="py-1 font-medium">PO</th>
                <th className="py-1 font-medium">Order</th>
                <th className="py-1 font-medium">Diterima</th>
                <th className="py-1 text-right font-medium">Pesan</th>
                <th className="py-1 text-right font-medium">Masuk stok</th>
                <th className="py-1 text-right font-medium">Rusak</th>
                <th className="py-1 text-right font-medium">Kurang</th>
              </tr>
            </thead>
            <tbody>
              {row.gapPos.map((po) => (
                <tr key={po.id} className="border-b border-border/30">
                  <td className="py-1 font-mono text-primary">{po.poNumber}</td>
                  <td className="py-1">{formatDate(po.orderDate)}</td>
                  <td className="py-1 text-muted-foreground">{po.receivedDate ? formatDate(po.receivedDate) : "—"}</td>
                  <td className="py-1 text-right font-mono">{po.orderedQty.toLocaleString("id-ID")}</td>
                  <td className="py-1 text-right font-mono">{po.stockedQty.toLocaleString("id-ID")}</td>
                  <td className="py-1 text-right font-mono">{po.damagedQty.toLocaleString("id-ID")}</td>
                  <td className="py-1 text-right font-mono">{po.shortQty.toLocaleString("id-ID")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

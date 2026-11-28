"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/info-tip";
import { formatDate } from "@/lib/format";
import { MIN_RELIABLE_RECEIVED, type MonthLead, type GapPo } from "@/lib/supplier-performance";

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

type SortKey = "name" | "received" | "median" | "poGap" | "qtyGap";

function hari(value: number | null) {
  if (value == null) return "—";
  return `${value.toFixed(1).replace(".", ",")} hari`;
}

function persen(value: number | null) {
  if (value == null) return "—";
  return `${value.toFixed(1).replace(".", ",")}%`;
}

function monthLabel(ym: string) {
  const [year, month] = ym.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("id-ID", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function compareNullable(a: number | null, b: number | null, direction: 1 | -1) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return (a - b) * direction;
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
  const [error, setError] = useState(false);
  const [reliableOnly, setReliableOnly] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>("median");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/suppliers/performance")
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then((data: SupplierRow[]) => {
        if (!cancelled) {
          setError(false);
          setRows(Array.isArray(data) ? data : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRows([]);
          setError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (reliableOnly && !row.reliable) return false;
      if (!query) return true;
      if (row.name.toLowerCase().includes(query)) return true;
      if (row.contact?.toLowerCase().includes(query)) return true;
      return row.skus.some(
        (sku) => sku.sku.toLowerCase().includes(query) || sku.name.toLowerCase().includes(query),
      );
    });
  }, [rows, reliableOnly, search]);

  const sorted = useMemo(() => {
    const list = [...filtered];
    list.sort((a, b) => {
      if (sortKey === "name") return a.name.localeCompare(b.name, "id") * sortDir;
      if (sortKey === "received") return (a.receivedCount - b.receivedCount) * sortDir;
      if (sortKey === "median") return compareNullable(a.medianLeadDays, b.medianLeadDays, sortDir);
      if (sortKey === "poGap") return compareNullable(a.posWithGapPct, b.posWithGapPct, sortDir);
      return compareNullable(a.gapPct, b.gapPct, sortDir);
    });
    return list;
  }, [filtered, sortKey, sortDir]);

  const chartRows = useMemo(() => {
    return (rows ?? [])
      .filter((row) => row.reliable && row.medianLeadDays != null)
      .sort((a, b) => (b.medianLeadDays ?? 0) - (a.medianLeadDays ?? 0));
  }, [rows]);

  const chartMax = chartRows.reduce((max, row) => Math.max(max, row.medianLeadDays ?? 0), 0);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 1 ? -1 : 1));
      return;
    }
    setSortKey(key);
    setSortDir(key === "name" ? 1 : -1);
  }

  function sortMark(key: SortKey) {
    if (sortKey !== key) return "";
    return sortDir === 1 ? " ↑" : " ↓";
  }

  if (rows === null) {
    return <p className="py-6 text-center text-[13px] text-muted-foreground">Memuat supplier...</p>;
  }
  if (error) {
    return <p className="py-6 text-center text-[13px] text-danger">Gagal memuat performa supplier.</p>;
  }

  return (
    <div className="flex flex-col gap-3 pb-2">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[12px] text-foreground">
          <input
            type="checkbox"
            checked={reliableOnly}
            onChange={(event) => setReliableOnly(event.target.checked)}
            className="h-3.5 w-3.5 accent-[var(--bos-accent)]"
          />
          Hanya supplier langganan (≥{MIN_RELIABLE_RECEIVED} PO selesai)
        </label>
      </div>

      {chartRows.length > 0 && (
        <div className="rounded-xl bg-card p-3 ring-1 ring-border shadow-xs">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <p className="text-[12px] font-bold text-foreground">Estimasi Lama Kirim (Paling Lambat di Atas)</p>
            <p className="text-[11px] text-muted-foreground">{chartRows.length} supplier langganan (≥{MIN_RELIABLE_RECEIVED} PO)</p>
          </div>
          <div className="max-h-[280px] space-y-1 overflow-auto overscroll-y-auto pr-1">
            {chartRows.map((row) => {
              const width = chartMax > 0 ? ((row.medianLeadDays ?? 0) / chartMax) * 100 : 0;
              const slow = (row.medianLeadDays ?? 0) >= 7;
              const mid = !slow && (row.medianLeadDays ?? 0) >= 5;
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => setExpandedId(row.id)}
                  className="grid w-full grid-cols-[minmax(0,9.5rem)_1fr_auto] items-center gap-2 text-left"
                >
                  <span className="truncate text-[11.5px] text-foreground" title={row.name}>{row.name}</span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <span
                      className={`block h-full rounded-full ${slow ? "bg-danger-solid" : mid ? "bg-warning-solid" : "bg-primary"}`}
                      style={{ width: `${Math.max(width, 2)}%` }}
                    />
                  </span>
                  <span className="w-14 text-right font-mono text-[11px] text-muted-foreground">{hari(row.medianLeadDays).replace(" hari", "")}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b bg-muted text-left text-xs font-medium text-muted-foreground">
              {([
                ["name", "Supplier", "text-left", undefined],
                ["received", "PO Selesai", "text-right", undefined],
                ["median", "Estimasi Kirim", "text-right", "Lama kirim paling umum dari tanggal pesan sampai barang diterima di gudang."],
                ["poGap", "Pesanan Kurang/Rusak", "text-right", "Persentase PO yang barangnya datang tidak utuh (kurang kirim atau rusak)."],
                ["qtyGap", "% Barang Kurang", "text-right", "Persentase barang yang dipesan tetapi tidak masuk stok bagus."],
              ] as [SortKey, string, string, string | undefined][]).map(([key, label, align, tip]) => (
                <th key={key} className={`bg-muted px-3 py-2.5 ${align}`}>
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
              <th className="bg-muted px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-10 text-center text-[13px] text-muted-foreground">
                  {search ? `Tidak ada supplier yang cocok dengan "${search}"` : "Tidak ada supplier di filter ini"}
                </td>
              </tr>
            ) : sorted.map((row) => {
              const open = expandedId === row.id;
              return (
                <Fragment key={row.id}>
                  <tr
                    className="cursor-pointer border-b border-border/40 hover:bg-muted/40"
                    onClick={() => setExpandedId(open ? null : row.id)}
                  >
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "" : "-rotate-90"}`} />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-semibold text-foreground">{row.name}</div>
                          {!row.reliable && (
                            <span className="text-[11px] font-medium text-warning">Data baru sedikit</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[12px] tabular-nums">{row.receivedCount}</td>
                    <td className="px-3 py-2 text-right font-mono text-[12px] font-semibold tabular-nums">{hari(row.medianLeadDays)}</td>
                    <td className="px-3 py-2 text-right font-mono text-[12px] tabular-nums" title={`${row.posWithGap} dari ${row.receivedCount} PO`}>
                      {persen(row.posWithGapPct)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[12px] tabular-nums" title={`${row.gapQty.toLocaleString("id-ID")} dari ${row.orderedQty.toLocaleString("id-ID")} pcs`}>
                      {persen(row.gapPct)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        onClick={(event) => {
                          event.stopPropagation();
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
                        <SupplierDetail row={row} />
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

function SupplierDetail({ row }: { row: SupplierRow }) {
  const monthMax = row.monthly.reduce((max, month) => Math.max(max, month.medianDays), 0);
  return (
    <div className="space-y-3">
      {row.note && <p className="text-[12px] text-muted-foreground">Catatan: {row.note}</p>}
      {row.damagedQty > 0 && (
        <p className="text-[12px] text-foreground">
          Rusak yang dicatat saat terima: <span className="font-mono">{row.damagedQty.toLocaleString("id-ID")} pcs</span> ({persen(row.damagedPct)} dari qty pesan). Sisanya yang tidak masuk stok adalah kurang kirim.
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
        <p className="text-[12px] text-muted-foreground">Grafik bulanan disembunyikan — belum {MIN_RELIABLE_RECEIVED} PO selesai.</p>
      )}

      {row.gapPos.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">Semua PO dari supplier ini diterima utuh.</p>
      ) : (
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">
            Daftar PO yang kurang / rusak ({row.gapPos.length})
          </p>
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

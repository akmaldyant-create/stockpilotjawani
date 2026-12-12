"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { formatRp } from "@/lib/format";
import { InfoTip } from "@/components/info-tip";
import {
  ReturDetailDrawer,
  type ReturnRow,
} from "@/features/packing-scan/retur-detail-drawer";
import {
  ReturHistoryTable,
  type ReturnSortKey,
} from "@/features/packing-scan/retur-history-table";
import { usePackerOptions } from "@/features/packing-scan/use-packer-options";

const CONDITION_LABELS: Record<string, string> = {
  all: "Semua kondisi",
  GOOD: "Baik",
  DAMAGED: "Rusak",
  DIFFERENT: "Beda",
};

const CHANNEL_LABELS: Record<string, string> = {
  all: "Semua channel",
  mengantar: "Mengantar",
  shopee: "Shopee",
  tiktok: "TikTok",
  scalev: "Scalev",
};

export default function RiwayatReturPage() {
  const [rows, setRows] = useState<ReturnRow[]>([]);
  const [total, setTotal] = useState(0);
  const [receivedCount, setReceivedCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [totalHpp, setTotalHpp] = useState<number | null>(null);
  const [missingHppCount, setMissingHppCount] = useState(0);
  const [missingHppSkus, setMissingHppSkus] = useState<string[]>([]);
  const [estimatedHppCount, setEstimatedHppCount] = useState(0);
  const [estimatedHppSkus, setEstimatedHppSkus] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [selectedRow, setSelectedRow] = useState<ReturnRow | null>(null);

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | "received" | "pending">("");
  const [condition, setCondition] = useState<string>("");
  const [channel, setChannel] = useState<string>("");
  const [warehouseId, setWarehouseId] = useState<string>("");
  const [packedByName, setPackedByName] = useState<string>("");
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortKey, setSortKey] = useState<ReturnSortKey>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  useEffect(() => {
    fetch("/api/warehouses")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) setWarehouses(data.map((w) => ({ id: w.id, name: w.name })));
      })
      .catch(() => {});
  }, []);

  const syncPackerFilter = useCallback((validNames: Set<string>) => {
    setPackedByName((current) =>
      !current || current === "all" || validNames.has(current) ? current : "",
    );
  }, []);

  const packers = usePackerOptions("returns", warehouseId, syncPackerFilter);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: page.toString(), sortBy: sortKey, sortDir });
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    if (condition && condition !== "all") params.set("condition", condition);
    if (channel && channel !== "all") params.set("channel", channel);
    if (warehouseId && warehouseId !== "all") params.set("warehouseId", warehouseId);
    if (packedByName && packedByName !== "all") params.set("packedByName", packedByName);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    try {
      const res = await fetch(`/api/returns?${params}`);
      const data = await res.json();
      setRows(data.rows ?? []);
      setTotal(data.total ?? 0);
      setReceivedCount(data.receivedCount ?? 0);
      setPendingCount(data.pendingCount ?? 0);
      setTotalHpp(typeof data.totalHpp === "number" ? data.totalHpp : null);
      setMissingHppCount(data.missingHppCount ?? 0);
      setMissingHppSkus(data.missingHppSkus ?? []);
      setEstimatedHppCount(data.estimatedHppCount ?? 0);
      setEstimatedHppSkus(data.estimatedHppSkus ?? []);
      setTotalPages(data.totalPages ?? 1);
    } catch {
      toast.error("Gagal memuat data");
    }
    setLoading(false);
  }, [page, search, status, condition, channel, warehouseId, packedByName, sortKey, sortDir, dateFrom, dateTo]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchRows(); }, [fetchRows]);

  const changeSort = (nextKey: ReturnSortKey) => {
    if (sortKey === nextKey) {
      setSortDir((current) => current === "asc" ? "desc" : "asc");
    } else {
      setSortKey(nextKey);
      // Status klaim dimulai dari "Belum diajukan"; tanggal dimulai dari terbaru.
      setSortDir(nextKey === "claimStatus" ? "asc" : "desc");
    }
    setPage(1);
  };

  const activeFilterCount = [
    condition && condition !== "all",
    channel && channel !== "all",
    warehouseId && warehouseId !== "all",
    packedByName && packedByName !== "all",
    Boolean(dateFrom),
    Boolean(dateTo),
  ].filter(Boolean).length;

  const resetFilters = () => {
    setCondition("");
    setChannel("");
    setWarehouseId("");
    setPackedByName("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const allCount = receivedCount + pendingCount;
  const quickTabs: { key: "" | "received" | "pending"; label: string; count: number; highlightPending?: boolean }[] = [
    { key: "", label: "Semua", count: allCount },
    { key: "received", label: "Diterima", count: receivedCount },
    { key: "pending", label: "Belum diterima", count: pendingCount, highlightPending: pendingCount > 0 },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Riwayat Retur</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {quickTabs.map((tab) => {
              const active = status === tab.key;
              return (
                <button
                  key={tab.key || "all"}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setStatus(tab.key);
                    if (tab.key === "pending") {
                      setCondition("");
                      setPackedByName("");
                    }
                    setPage(1);
                  }}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors ${
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active
                        ? "text-primary-foreground/85"
                        : tab.highlightPending
                          ? "font-semibold text-warning"
                          : "text-muted-foreground"
                    }`}
                  >
                    {tab.count.toLocaleString("id-ID")}
                  </span>
                </button>
              );
            })}
            {totalHpp !== null && (
              <span className="ml-1 text-[12px] text-muted-foreground tabular-nums">
                {(missingHppCount > 0 || estimatedHppCount > 0) ? (
                  <InfoTip
                    className="cursor-help underline decoration-dotted underline-offset-2"
                    tip={
                      <div className="space-y-1 text-[11px]">
                        {missingHppCount > 0 && (
                          <p>{missingHppCount} SKU tanpa HPP (total HPP understated): {missingHppSkus.join(", ")}{missingHppCount > missingHppSkus.length ? `, +${missingHppCount - missingHppSkus.length} lainnya` : ""}</p>
                        )}
                        {estimatedHppCount > 0 && (
                          <p>{estimatedHppCount} SKU pakai HPP estimasi (PO belum diterima): {estimatedHppSkus.join(", ")}{estimatedHppCount > estimatedHppSkus.length ? `, +${estimatedHppCount - estimatedHppSkus.length} lainnya` : ""}</p>
                        )}
                      </div>
                    }
                  >
                    <span>· Rp {formatRp(totalHpp)} HPP</span>
                  </InfoTip>
                ) : (
                  <span>· Rp {formatRp(totalHpp)} HPP</span>
                )}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          containerClassName="flex-1 min-w-[180px] max-w-sm"
          aria-label="Cari resi"
          placeholder="Cari resi"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          onClear={() => { setSearch(""); setPage(1); }}
        />
        <Button
          type="button"
          variant={filterOpen || activeFilterCount > 0 ? "secondary" : "outline"}
          size="sm"
          className="h-8 gap-1.5 px-3 text-[12.5px]"
          aria-expanded={filterOpen}
          onClick={() => setFilterOpen((o) => !o)}
        >
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          <span>Filter</span>
          {activeFilterCount > 0 && (
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold text-primary-foreground">
              {activeFilterCount}
            </span>
          )}
        </Button>
        {activeFilterCount > 0 && (
          <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-[12px] text-muted-foreground" onClick={resetFilters}>
            <X className="size-3.5" aria-hidden="true" />
            Reset
          </Button>
        )}
      </div>

      {filterOpen && (
        <Card className="border-border/60 py-0">
          <CardContent className="grid grid-cols-2 gap-2.5 p-3 sm:grid-cols-3 lg:grid-cols-6">
            <Select
              value={condition}
              onValueChange={(v) => {
                const next = v ?? "";
                setCondition(next);
                if (next && next !== "all" && status === "pending") setStatus("");
                setPage(1);
              }}
            >
              <SelectTrigger size="sm" className="w-full text-[12.5px]">
                <SelectValue placeholder="Kondisi">{(v: string | null) => CONDITION_LABELS[v ?? ""] ?? "Kondisi"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua kondisi</SelectItem>
                <SelectItem value="GOOD">Baik</SelectItem>
                <SelectItem value="DAMAGED">Rusak</SelectItem>
                <SelectItem value="DIFFERENT">Beda</SelectItem>
              </SelectContent>
            </Select>
            <Select value={channel} onValueChange={(v) => { setChannel(v ?? ""); setPage(1); }}>
              <SelectTrigger size="sm" className="w-full text-[12.5px]">
                <SelectValue placeholder="Channel">{(v: string | null) => CHANNEL_LABELS[v ?? ""] ?? "Channel"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua channel</SelectItem>
                <SelectItem value="mengantar">Mengantar</SelectItem>
                <SelectItem value="shopee">Shopee</SelectItem>
                <SelectItem value="tiktok">TikTok</SelectItem>
                <SelectItem value="scalev">Scalev</SelectItem>
              </SelectContent>
            </Select>
            <Select value={warehouseId} onValueChange={(v) => { setWarehouseId(v ?? ""); setPage(1); }}>
              <SelectTrigger size="sm" className="w-full text-[12.5px]">
                <SelectValue placeholder="Gudang">{(v: string | null) => !v || v === "all" ? "Semua gudang" : warehouses.find((w) => w.id === v)?.name ?? "Gudang"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua gudang</SelectItem>
                {warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select
              value={packedByName}
              onValueChange={(v) => {
                const next = v ?? "";
                setPackedByName(next);
                if (next && next !== "all" && status === "pending") setStatus("");
                setPage(1);
              }}
            >
              <SelectTrigger size="sm" className="w-full text-[12.5px]">
                <SelectValue placeholder="Packer">
                  {(v: string | null) => (!v || v === "all" ? "Semua packer" : v)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua packer</SelectItem>
                {packers.map((p) => (
                  <SelectItem key={p.id} value={p.name}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input type="date" aria-label="Dari tanggal" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="h-8 py-1 text-[12.5px] rounded-lg" />
            <Input type="date" aria-label="Sampai tanggal" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="h-8 py-1 text-[12.5px] rounded-lg" />
          </CardContent>
        </Card>
      )}

      <ReturHistoryTable
        rows={rows}
        loading={loading}
        page={page}
        totalPages={totalPages}
        total={total}
        sortKey={sortKey}
        sortDir={sortDir}
        onChangeSort={changeSort}
        onPageChange={setPage}
        onSelectRow={setSelectedRow}
      />

      <ReturDetailDrawer row={selectedRow} onClose={() => setSelectedRow(null)} />
    </div>
  );
}

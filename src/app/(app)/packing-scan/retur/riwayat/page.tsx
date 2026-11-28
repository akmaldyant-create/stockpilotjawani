"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { ArrowUp, ArrowDown, ArrowUpDown, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { formatRp } from "@/lib/format";
import { getMengantarClaimStatusLabel } from "@/lib/mengantar-claim-status";
import { InfoTip } from "@/components/info-tip";
import { PaginationControls } from "@/components/ui/pagination-controls";

const SLA_DAYS = 7;

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ArrowUpDown className="h-3 w-3 ml-1 inline opacity-30" />;
  return dir === "asc"
    ? <ArrowUp className="h-3 w-3 ml-1 inline text-primary" />
    : <ArrowDown className="h-3 w-3 ml-1 inline text-primary" />;
}

function renderSLA(createdAt: string) {
  // Hitung pakai date-only biar tidak off-by-one karena jam
  const arrived = new Date(createdAt);
  arrived.setHours(0, 0, 0, 0);
  const deadline = new Date(arrived);
  deadline.setDate(deadline.getDate() + SLA_DAYS);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((deadline.getTime() - today.getTime()) / 86400000);
  if (days > 3) return <span className="text-success font-medium">{days} hari lagi</span>;
  if (days > 0) return <span className="text-warning font-medium">{days} hari lagi</span>;
  if (days === 0) return <span className="text-orange font-medium">Hari terakhir</span>;
  return <span className="text-danger font-medium">Lewat {Math.abs(days)} hari</span>;
}

const CLAIM_STATUS_CLASSES: Record<string, string> = {
  statusPending: "bg-warning-muted text-warning border-warning-border",
  statusChecking: "bg-info-muted text-info border-info-border",
  statusApproved: "bg-success-muted text-success border-success-border",
  statusDisapproved: "bg-danger-muted text-danger border-danger-border",
  statusAppeal: "bg-violet-muted text-violet border-violet-border",
};

function renderClaimStatus(channel: string, claimStatus: string | null) {
  if (channel !== "mengantar") {
    return <span className="text-[11px] text-muted-foreground">—</span>;
  }
  const classes = claimStatus
    ? CLAIM_STATUS_CLASSES[claimStatus] ?? "bg-muted text-muted-foreground border-border"
    : "bg-muted text-muted-foreground border-border";
  return (
    <Badge
      className={`${classes} max-w-[130px] text-[10px] px-1.5 py-0 h-4 truncate`}
      title={claimStatus ?? "Belum diajukan"}
    >
      {getMengantarClaimStatusLabel(claimStatus)}
    </Badge>
  );
}

const STATUS_LABELS: Record<string, string> = {
  all: "Semua status",
  received: "Diterima",
  pending: "Belum diterima",
};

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

interface ReturnRow {
  kind: "received" | "pending";
  id: string;
  resi: string;
  channel: string;
  warehouseName: string;
  createdAt: string;
  condition: "GOOD" | "DAMAGED" | "DIFFERENT" | null;
  packedByName: string | null;
  notes: string | null;
  claimStatus: string | null;
  items: { sku: string; name: string; quantity: number }[];
}

type SortKey = "date" | "claimStatus";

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

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>("");
  const [condition, setCondition] = useState<string>("");
  const [channel, setChannel] = useState<string>("");
  const [warehouseId, setWarehouseId] = useState<string>("");
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  useEffect(() => {
    fetch("/api/warehouses")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) setWarehouses(data.map((w) => ({ id: w.id, name: w.name })));
      })
      .catch(() => {});
  }, []);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: page.toString(), sortBy: sortKey, sortDir });
    if (search) params.set("search", search);
    if (status && status !== "all") params.set("status", status);
    if (condition && condition !== "all") params.set("condition", condition);
    if (channel && channel !== "all") params.set("channel", channel);
    if (warehouseId && warehouseId !== "all") params.set("warehouseId", warehouseId);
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
  }, [page, search, status, condition, channel, warehouseId, sortKey, sortDir, dateFrom, dateTo]);

  // The effect intentionally starts a remote data fetch whenever its query inputs change.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchRows(); }, [fetchRows]);

  const changeSort = (nextKey: SortKey) => {
    if (sortKey === nextKey) {
      setSortDir((current) => current === "asc" ? "desc" : "asc");
    } else {
      setSortKey(nextKey);
      // Status klaim dimulai dari "Belum diajukan"; tanggal dimulai dari terbaru.
      setSortDir(nextKey === "claimStatus" ? "asc" : "desc");
    }
    setPage(1);
  };

  const channelColor = (ch: string) => {
    if (ch === "scalev") return "bg-primary/10 text-primary";
    if (ch === "shopee") return "bg-orange-muted text-orange";
    if (ch === "tiktok") return "bg-neutral-muted text-neutral";
    return "bg-violet-muted text-violet";
  };

  const activeFilterCount = [
    status && status !== "all",
    condition && condition !== "all",
    channel && channel !== "all",
    warehouseId && warehouseId !== "all",
    Boolean(dateFrom),
    Boolean(dateTo),
  ].filter(Boolean).length;

  const resetFilters = () => {
    setStatus("");
    setCondition("");
    setChannel("");
    setWarehouseId("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Riwayat Retur</h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground tabular-nums">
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
                <span>
                  {total.toLocaleString("id-ID")} total · {receivedCount.toLocaleString("id-ID")} diterima · {pendingCount.toLocaleString("id-ID")} belum diterima{totalHpp !== null ? ` · Rp ${formatRp(totalHpp)} HPP` : ""}
                </span>
              </InfoTip>
            ) : (
              <span>
                {total.toLocaleString("id-ID")} total · {receivedCount.toLocaleString("id-ID")} diterima · {pendingCount.toLocaleString("id-ID")} belum diterima{totalHpp !== null ? ` · Rp ${formatRp(totalHpp)} HPP` : ""}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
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
            <Select value={status} onValueChange={(v) => { setStatus(v ?? ""); setPage(1); }}>
              <SelectTrigger size="sm" className="w-full text-[12.5px]">
                <SelectValue placeholder="Status">{(v: string | null) => STATUS_LABELS[v ?? ""] ?? "Status"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua status</SelectItem>
                <SelectItem value="received">Diterima</SelectItem>
                <SelectItem value="pending">Belum diterima</SelectItem>
              </SelectContent>
            </Select>
            <Select value={condition} onValueChange={(v) => { setCondition(v ?? ""); setPage(1); }}>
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
            <Input type="date" aria-label="Dari tanggal" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="h-8 py-1 text-[12.5px] rounded-lg" />
            <Input type="date" aria-label="Sampai tanggal" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="h-8 py-1 text-[12.5px] rounded-lg" />
          </CardContent>
        </Card>
      )}

      <Card className="rounded-2xl border border-border/60 overflow-hidden py-0">
        <CardContent className="p-0">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead
                  className="cursor-pointer select-none"
                  onClick={() => changeSort("date")}
                >
                  Tanggal<SortIcon active={sortKey === "date"} dir={sortDir} />
                </TableHead>
                <TableHead>Resi</TableHead>
                <TableHead className="hidden md:table-cell">Channel</TableHead>
                <TableHead>Status</TableHead>
                <TableHead
                  className="whitespace-nowrap cursor-pointer select-none"
                  onClick={() => changeSort("claimStatus")}
                >
                  Status Klaim<SortIcon active={sortKey === "claimStatus"} dir={sortDir} />
                </TableHead>
                <TableHead>Kondisi</TableHead>
                <TableHead className="hidden md:table-cell">Gudang</TableHead>
                <TableHead
                  className="cursor-pointer select-none whitespace-nowrap"
                  onClick={() => changeSort("date")}
                >
                  SLA<SortIcon active={sortKey === "date"} dir={sortDir} />
                </TableHead>
                <TableHead>Produk</TableHead>
                <TableHead className="hidden lg:table-cell">Packer</TableHead>
                <TableHead className="hidden lg:table-cell">Catatan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={11} className="text-center py-6 text-[12px] text-muted-foreground">Memuat...</TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={11} className="text-center py-6 text-[12px] text-muted-foreground">Belum ada retur</TableCell></TableRow>
              ) : rows.map((r) => (
                <TableRow key={`${r.kind}-${r.id}`}>
                  <TableCell className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                    {new Date(r.createdAt).toLocaleString("id", { dateStyle: "short", timeStyle: "short" })}
                  </TableCell>
                  <TableCell className="font-mono text-[11px]">{r.resi}</TableCell>
                  <TableCell className="hidden md:table-cell">
                    <Badge className={`${channelColor(r.channel)} text-[10px] px-1.5 py-0 h-4`}>{r.channel}</Badge>
                  </TableCell>
                  <TableCell>
                    {r.kind === "received" ? (
                      <Badge className="bg-success-muted text-success border-success-border text-[10px] px-1.5 py-0 h-4">Diterima</Badge>
                    ) : (
                      <Badge className="bg-warning-muted text-warning border-warning-border text-[10px] px-1.5 py-0 h-4">Belum</Badge>
                    )}
                  </TableCell>
                  <TableCell>{renderClaimStatus(r.channel, r.claimStatus)}</TableCell>
                  <TableCell>
                    {r.condition === "GOOD" ? (
                      <Badge className="bg-success-muted text-success border-success-border text-[10px] px-1.5 py-0 h-4">Baik</Badge>
                    ) : r.condition === "DAMAGED" ? (
                      <Badge className="bg-danger-muted text-danger border-danger-border text-[10px] px-1.5 py-0 h-4">Rusak</Badge>
                    ) : r.condition === "DIFFERENT" ? (
                      <Badge className="bg-warning-muted text-warning border-warning-border text-[10px] px-1.5 py-0 h-4">Beda</Badge>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-[12px]">{r.warehouseName}</TableCell>
                  <TableCell className="text-[11px] whitespace-nowrap tabular-nums">{renderSLA(r.createdAt)}</TableCell>
                  <TableCell className="text-[11px]">
                    {r.items.length === 0
                      ? <span className="text-muted-foreground italic">—</span>
                      : r.items.map((i) => `${i.sku} (${i.quantity})`).join(", ")}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell text-[12px]">{r.packedByName ?? "—"}</TableCell>
                  <TableCell className="hidden lg:table-cell text-[11px] text-muted-foreground max-w-[180px] truncate">
                    {r.notes ?? "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
        <PaginationControls
          page={page}
          totalPages={totalPages}
          total={total}
          limit={50}
          itemLabel="retur"
          disabled={loading}
          onPageChange={setPage}
        />
      </Card>
    </div>
  );
}

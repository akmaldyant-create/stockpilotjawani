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
import { Replace, SlidersHorizontal, X } from "lucide-react";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { toast } from "sonner";

const CHANNEL_LABELS: Record<string, string> = {
  all: "Semua channel",
  mengantar: "Mengantar",
  shopee: "Shopee",
  tiktok: "TikTok",
  scalev: "Scalev",
};

interface ScannedItem {
  id: string;
  quantity: number;
  product: { sku: string; name: string };
  originalProduct: { sku: string; name: string } | null;
  originalProductId: string | null;
}

interface ScannedOrder {
  id: string;
  resi: string;
  channel: string;
  orderDate: string;
  scannedAt: string | null;
  packedByName: string | null;
  warehouse: { name: string };
  items: ScannedItem[];
}

export default function RiwayatPackingPage() {
  const [rows, setRows] = useState<ScannedOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [packedByName, setPackedByName] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [swapOnly, setSwapOnly] = useState(false);

  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [packers, setPackers] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    fetch("/api/warehouses").then(r => r.json()).then(d => { if (Array.isArray(d)) setWarehouses(d); }).catch(() => {});
    fetch("/api/packers").then(r => r.json()).then(d => { if (Array.isArray(d)) setPackers(d); }).catch(() => {});
  }, []);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({
      status: "SCANNED",
      page: page.toString(),
      limit: "50",
    });
    if (search) params.set("search", search);
    if (channel && channel !== "all") params.set("channel", channel);
    if (warehouseId && warehouseId !== "all") params.set("warehouseId", warehouseId);
    if (packedByName && packedByName !== "all") params.set("packedByName", packedByName);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    if (swapOnly) params.set("swapOnly", "true");
    try {
      const res = await fetch(`/api/packing-scan?${params}`);
      const data = await res.json();
      setRows(data.orders ?? []);
      setTotal(data.total ?? 0);
      setTotalPages(data.totalPages ?? 1);
    } catch {
      toast.error("Gagal memuat data");
    }
    setLoading(false);
  }, [page, search, channel, warehouseId, packedByName, dateFrom, dateTo, swapOnly]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  const channelColor = (ch: string) => {
    if (ch === "scalev") return "bg-primary/10 text-primary";
    if (ch === "shopee") return "bg-orange-muted text-orange";
    if (ch === "tiktok") return "bg-neutral-muted text-neutral";
    return "bg-violet-muted text-violet";
  };

  const activeFilterCount = [
    channel && channel !== "all",
    warehouseId && warehouseId !== "all",
    packedByName && packedByName !== "all",
    Boolean(dateFrom),
    Boolean(dateTo),
  ].filter(Boolean).length;

  const resetFilters = () => {
    setChannel("");
    setWarehouseId("");
    setPackedByName("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Riwayat Packing</h1>
          <p className="text-[12px] text-muted-foreground tabular-nums">{total} resi ter-scan</p>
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
        <Button
          variant={swapOnly ? "default" : "outline"}
          size="sm"
          onClick={() => { setSwapOnly(!swapOnly); setPage(1); }}
          className="h-8 gap-1.5 px-3 text-[12.5px]"
        >
          <Replace className="size-3.5" aria-hidden="true" />
          Ganti produk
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
          <CardContent className="grid grid-cols-2 gap-2.5 p-3 sm:grid-cols-3 lg:grid-cols-5">
            <Select value={channel} onValueChange={(v) => { setChannel(v ?? ""); setPage(1); }}>
              <SelectTrigger size="sm" className="w-full text-[12.5px]">
                <SelectValue placeholder="Channel">
                  {(v: string | null) => CHANNEL_LABELS[v ?? ""] ?? "Channel"}
                </SelectValue>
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
                <SelectValue placeholder="Gudang">
                  {(v: string | null) =>
                    !v || v === "all" ? "Semua gudang" : warehouses.find((w) => w.id === v)?.name ?? "Gudang"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua gudang</SelectItem>
                {warehouses.map((w) => (
                  <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={packedByName} onValueChange={(v) => { setPackedByName(v ?? ""); setPage(1); }}>
              <SelectTrigger size="sm" className="w-full text-[12.5px]">
                <SelectValue placeholder="Packer" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua packer</SelectItem>
                {packers.map((p) => (
                  <SelectItem key={p.id} value={p.name}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="date"
              aria-label="Dari tanggal"
              value={dateFrom}
              onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
              className="h-8 py-1 text-[12.5px] rounded-lg"
            />
            <Input
              type="date"
              aria-label="Sampai tanggal"
              value={dateTo}
              onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
              className="h-8 py-1 text-[12.5px] rounded-lg"
            />
          </CardContent>
        </Card>
      )}

      <Card className="rounded-2xl border border-border/60 overflow-hidden py-0">
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Waktu scan</TableHead>
                <TableHead>Resi</TableHead>
                <TableHead className="hidden md:table-cell">Channel</TableHead>
                <TableHead className="hidden md:table-cell">Gudang</TableHead>
                <TableHead>Produk</TableHead>
                <TableHead className="hidden lg:table-cell">Packer</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-[12px] text-muted-foreground">Memuat...</TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-[12px] text-muted-foreground">Belum ada riwayat</TableCell></TableRow>
              ) : rows.map((r) => {
                const hasSwap = r.items.some((i) => i.originalProductId);
                return (
                  <TableRow key={r.id}>
                    <TableCell className="text-[11px] text-muted-foreground whitespace-nowrap tabular-nums">
                      {r.scannedAt ? new Date(r.scannedAt).toLocaleString("id", { dateStyle: "short", timeStyle: "short" }) : "—"}
                    </TableCell>
                    <TableCell className="font-mono text-[11px]">
                      {r.resi}
                      {hasSwap && (
                        <Badge className="ml-1.5 bg-violet-muted text-violet border-violet-border text-[9px] px-1 py-0 h-4">ganti</Badge>
                      )}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Badge className={`${channelColor(r.channel)} text-[10px] px-1.5 py-0 h-4`}>{r.channel}</Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-[12px]">{r.warehouse.name}</TableCell>
                    <TableCell className="text-[11px]">
                      <div className="space-y-0.5">
                        {r.items.map((i) => (
                          <div key={i.id} className="text-[11px]">
                            <span className="font-mono text-primary">{i.product.sku}</span>
                            <span className="ml-1 font-semibold tabular-nums">×{i.quantity}</span>
                            {i.originalProduct && (
                              <span className="ml-1 text-muted-foreground">
                                (asal: <span className="line-through">{i.originalProduct.sku}</span>)
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-[12px]">{r.packedByName ?? "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
        <PaginationControls
          page={page}
          totalPages={totalPages}
          total={totalPages * 50}
          limit={50}
          itemLabel="riwayat"
          disabled={loading}
          onPageChange={setPage}
        />
      </Card>
    </div>
  );
}

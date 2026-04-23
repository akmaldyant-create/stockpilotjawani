"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { ChevronLeft, ChevronRight, Search, ArrowLeft, Replace } from "lucide-react";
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
    if (ch === "shopee") return "bg-orange-100 text-orange-700";
    if (ch === "tiktok") return "bg-pink-100 text-pink-700";
    return "bg-purple-100 text-purple-700";
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Riwayat Packing</h1>
          <p className="text-[12px] text-muted-foreground tabular-nums">{total} resi ter-scan</p>
        </div>
        <Link href="/packing-scan">
          <Button variant="outline" size="sm" className="h-8 px-2.5 text-[11px] rounded-full">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" />
            Kembali
          </Button>
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[140px] max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <Input
            placeholder="Cari resi..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            className="pl-7 h-8 text-[12px] rounded-lg"
          />
        </div>
        <Select value={channel} onValueChange={(v) => { setChannel(v ?? ""); setPage(1); }}>
          <SelectTrigger className="w-[120px] h-8 text-[12px]">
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
          <SelectTrigger className="w-[120px] h-8 text-[12px]">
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
          <SelectTrigger className="w-[120px] h-8 text-[12px]">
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
          value={dateFrom}
          onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
          className="w-[130px] h-8 text-[12px] rounded-lg"
        />
        <Input
          type="date"
          value={dateTo}
          onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
          className="w-[130px] h-8 text-[12px] rounded-lg"
        />
        <Button
          variant={swapOnly ? "default" : "outline"}
          size="sm"
          onClick={() => { setSwapOnly(!swapOnly); setPage(1); }}
          className="h-8 px-2.5 text-[11px] rounded-full"
        >
          <Replace className="mr-1 h-3 w-3" />
          Ganti produk
        </Button>
      </div>

      <Card className="rounded-2xl border border-border/60 overflow-hidden">
        <CardContent className="p-0">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="bg-muted/30 hover:bg-muted/30">
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Scan time</TableHead>
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Resi</TableHead>
                <TableHead className="hidden md:table-cell text-[10px] font-medium uppercase tracking-wide">Channel</TableHead>
                <TableHead className="hidden md:table-cell text-[10px] font-medium uppercase tracking-wide">Gudang</TableHead>
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Produk</TableHead>
                <TableHead className="hidden lg:table-cell text-[10px] font-medium uppercase tracking-wide">Packer</TableHead>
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
                        <Badge className="ml-1.5 bg-purple-100 text-purple-700 border-purple-200 text-[9px] px-1 py-0 h-4">ganti</Badge>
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
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-1.5">
          <Button variant="outline" size="sm" className="h-7 w-7 p-0" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="text-[11px] text-muted-foreground tabular-nums">{page} / {totalPages}</span>
          <Button variant="outline" size="sm" className="h-7 w-7 p-0" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}

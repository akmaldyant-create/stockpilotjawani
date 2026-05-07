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
import { ChevronLeft, ChevronRight, Search, ArrowLeft } from "lucide-react";
import { toast } from "sonner";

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
  items: { sku: string; name: string; quantity: number }[];
}

export default function RiwayatReturPage() {
  const [rows, setRows] = useState<ReturnRow[]>([]);
  const [total, setTotal] = useState(0);
  const [receivedCount, setReceivedCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>("");
  const [condition, setCondition] = useState<string>("");
  const [channel, setChannel] = useState<string>("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const fetchRows = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: page.toString() });
    if (search) params.set("search", search);
    if (status && status !== "all") params.set("status", status);
    if (condition && condition !== "all") params.set("condition", condition);
    if (channel && channel !== "all") params.set("channel", channel);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    try {
      const res = await fetch(`/api/returns?${params}`);
      const data = await res.json();
      setRows(data.rows ?? []);
      setTotal(data.total ?? 0);
      setReceivedCount(data.receivedCount ?? 0);
      setPendingCount(data.pendingCount ?? 0);
      setTotalPages(data.totalPages ?? 1);
    } catch {
      toast.error("Gagal memuat data");
    }
    setLoading(false);
  }, [page, search, status, condition, channel, dateFrom, dateTo]);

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
          <h1 className="text-[22px] font-semibold tracking-tight">Riwayat Retur</h1>
          <p className="text-[12px] text-muted-foreground tabular-nums">
            {total} total · {receivedCount} diterima · {pendingCount} belum diterima
          </p>
        </div>
        <Link href="/packing-scan/retur">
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
        <Select value={status} onValueChange={(v) => { setStatus(v ?? ""); setPage(1); }}>
          <SelectTrigger className="w-[140px] h-8 text-[12px]">
            <SelectValue placeholder="Status">
              {(v: string | null) => STATUS_LABELS[v ?? ""] ?? "Status"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua status</SelectItem>
            <SelectItem value="received">Diterima</SelectItem>
            <SelectItem value="pending">Belum diterima</SelectItem>
          </SelectContent>
        </Select>
        <Select value={condition} onValueChange={(v) => { setCondition(v ?? ""); setPage(1); }}>
          <SelectTrigger className="w-[120px] h-8 text-[12px]">
            <SelectValue placeholder="Kondisi">
              {(v: string | null) => CONDITION_LABELS[v ?? ""] ?? "Kondisi"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua kondisi</SelectItem>
            <SelectItem value="GOOD">Baik</SelectItem>
            <SelectItem value="DAMAGED">Rusak</SelectItem>
            <SelectItem value="DIFFERENT">Beda</SelectItem>
          </SelectContent>
        </Select>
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
      </div>

      <Card className="rounded-2xl border border-border/60 overflow-hidden">
        <CardContent className="p-0">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="bg-muted/30 hover:bg-muted/30">
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Tanggal</TableHead>
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Resi</TableHead>
                <TableHead className="hidden md:table-cell text-[10px] font-medium uppercase tracking-wide">Channel</TableHead>
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Status</TableHead>
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Kondisi</TableHead>
                <TableHead className="hidden md:table-cell text-[10px] font-medium uppercase tracking-wide">Gudang</TableHead>
                <TableHead className="text-[10px] font-medium uppercase tracking-wide">Produk</TableHead>
                <TableHead className="hidden lg:table-cell text-[10px] font-medium uppercase tracking-wide">Packer</TableHead>
                <TableHead className="hidden lg:table-cell text-[10px] font-medium uppercase tracking-wide">Catatan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={9} className="text-center py-6 text-[12px] text-muted-foreground">Memuat...</TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center py-6 text-[12px] text-muted-foreground">Belum ada retur</TableCell></TableRow>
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
                      <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 text-[10px] px-1.5 py-0 h-4">Diterima</Badge>
                    ) : (
                      <Badge className="bg-amber-100 text-amber-700 border-amber-200 text-[10px] px-1.5 py-0 h-4">Belum</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.condition === "GOOD" ? (
                      <Badge className="bg-green-100 text-green-700 border-green-200 text-[10px] px-1.5 py-0 h-4">Baik</Badge>
                    ) : r.condition === "DAMAGED" ? (
                      <Badge className="bg-red-100 text-red-700 border-red-200 text-[10px] px-1.5 py-0 h-4">Rusak</Badge>
                    ) : r.condition === "DIFFERENT" ? (
                      <Badge className="bg-amber-100 text-amber-700 border-amber-200 text-[10px] px-1.5 py-0 h-4">Beda</Badge>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-[12px]">{r.warehouseName}</TableCell>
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

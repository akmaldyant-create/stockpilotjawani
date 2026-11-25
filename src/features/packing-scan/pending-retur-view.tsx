"use client";

import { useState, useEffect, useCallback } from "react";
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
import { FilterEmptyState } from "@/components/list-empty-state";
import { ChevronLeft, ChevronRight, Undo2 } from "lucide-react";
import { channelBadgeClass } from "./scan-feedback-card";

interface PendingReturRow {
  id: string;
  resi: string;
  channel: string;
  warehouseName: string;
  createdAt: string;
  items: { sku: string; name: string; quantity: number }[];
}

interface PendingReturViewProps {
  warehouses: { id: string; name: string }[];
  onBack: () => void;
  onSelectResi: (resi: string) => void;
}

export function PendingReturView({ warehouses, onBack, onSelectResi }: PendingReturViewProps) {
  const [rows, setRows] = useState<PendingReturRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState("");
  const [warehouse, setWarehouse] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchPending = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({
      status: "pending",
      page: page.toString(),
      limit: "25",
    });
    if (search.trim()) params.set("search", search.trim());
    if (warehouse && warehouse !== "all") params.set("warehouseId", warehouse);

    try {
      const res = await fetch(`/api/returns?${params}`);
      if (!res.ok) throw new Error(`Returns list ${res.status}`);
      const data = await res.json();
      setRows(Array.isArray(data.rows) ? data.rows : []);
      setTotal(typeof data.total === "number" ? data.total : 0);
      setTotalPages(typeof data.totalPages === "number" ? data.totalPages : 1);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [page, search, warehouse]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      status: "pending",
      page: page.toString(),
      limit: "25",
    });
    if (search.trim()) params.set("search", search.trim());
    if (warehouse && warehouse !== "all") params.set("warehouseId", warehouse);

    fetch(`/api/returns?${params}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Returns list ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        setRows(Array.isArray(data.rows) ? data.rows : []);
        setTotal(typeof data.total === "number" ? data.total : 0);
        setTotalPages(typeof data.totalPages === "number" ? data.totalPages : 1);
        setError(false);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError(true);
        setLoading(false);
      });

    return () => { active = false; };
  }, [page, search, warehouse]);

  const filtered = Boolean(search.trim() || (warehouse && warehouse !== "all"));

  return (
    <div className="min-w-0 max-w-full space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Antrian Retur (RTS)</h1>
          {error ? (
            <div className="mt-1 flex flex-wrap items-center gap-2" role="alert">
              <p className="text-[12px] text-danger">Antrian RTS belum bisa dimuat. Periksa koneksi lalu tekan Coba lagi.</p>
              <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" onClick={() => void fetchPending()}>
                Coba lagi
              </Button>
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground tabular-nums">{total} paket RTS menunggu scan</p>
          )}
        </div>
        <Button variant="outline" size="sm" className="h-8 px-2.5 text-[11px]" onClick={onBack}>
          <Undo2 className="mr-1 h-3.5 w-3.5" />
          Kembali ke Scan
        </Button>
      </div>

      <div className="flex min-w-0 max-w-full flex-wrap gap-2">
        <Input
          aria-label="Cari resi RTS"
          placeholder="Cari resi RTS…"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="characters"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="h-8 flex-1 min-w-[140px] max-w-sm text-base md:text-[12px]"
        />
        {warehouses.length > 1 && (
          <Select value={warehouse} onValueChange={(v) => { setWarehouse(v ?? "all"); setPage(1); }}>
            <SelectTrigger className="h-8 max-w-full shrink-0 text-base md:text-[12px]">
              <SelectValue placeholder="Gudang">
                {(v: string | null) =>
                  !v || v === "all" ? "Semua gudang" : warehouses.find((w) => w.id === v)?.name ?? "Gudang"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua gudang</SelectItem>
              {warehouses.map((wh) => (
                <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <Card aria-busy={loading || undefined} className="min-w-0 overflow-hidden rounded-xl border border-border/60 py-0">
        <CardContent className="min-w-0 p-0">
          <Table className="w-full min-w-full max-md:table-fixed [&_th]:h-auto [&_th]:min-h-8 [&_th]:px-2 [&_th]:py-1.5 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="bg-muted hover:bg-muted">
                <TableHead>Resi</TableHead>
                <TableHead className="hidden md:table-cell">Gudang</TableHead>
                <TableHead>Produk</TableHead>
                <TableHead className="hidden md:table-cell">Tiba / Sync</TableHead>
                <TableHead className="w-[76px] text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-6 text-[12px] text-muted-foreground">Memuat…</TableCell>
                </TableRow>
              ) : error ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-6 text-[12px] text-danger">
                    Antrian RTS belum bisa dimuat. Periksa koneksi lalu tekan Coba lagi.
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center">
                    {filtered ? (
                      <FilterEmptyState
                        noun="order"
                        query={search.trim()}
                        onClear={() => { setSearch(""); setWarehouse("all"); setPage(1); }}
                      />
                    ) : (
                      <p className="text-[12px] text-muted-foreground">
                        Tidak ada paket RTS yang menunggu scan. Tekan Sync RTS untuk cek data terbaru.
                      </p>
                    )}
                  </TableCell>
                </TableRow>
              ) : rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-normal break-words font-mono text-[11px] md:whitespace-nowrap">
                    <div>{row.resi}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-sans md:hidden">
                      <Badge className={`${channelBadgeClass(row.channel)} px-1.5 py-0 h-4 text-[10px]`}>{row.channel}</Badge>
                      <span className="text-[10px] text-muted-foreground">{row.warehouseName}</span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-[12px]">{row.warehouseName}</TableCell>
                  <TableCell className="whitespace-normal break-words text-[11px] md:whitespace-nowrap">
                    {row.items.map((item, idx) => (
                      <span key={`${row.id}-${item.sku}-${idx}`}>
                        {idx > 0 && ", "}
                        <span className="font-mono text-primary">{item.sku}</span>
                        {` (${item.quantity})`}
                      </span>
                    ))}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-muted-foreground text-[11px] tabular-nums">
                    {new Date(row.createdAt).toLocaleDateString("id")}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[11px]"
                      onClick={() => onSelectResi(row.resi)}
                    >
                      Proses
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-1.5">
          <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Halaman sebelumnya" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="text-[11px] text-muted-foreground tabular-nums">{page} / {totalPages}</span>
          <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Halaman berikutnya" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}

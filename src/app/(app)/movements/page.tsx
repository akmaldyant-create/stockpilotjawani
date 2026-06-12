"use client";

import { useState, useEffect, useCallback } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";

interface Movement {
  id: string;
  type: string;
  quantity: number;
  note: string | null;
  createdAt: string;
  product: { sku: string; name: string };
  warehouse: { name: string };
  user: { name: string } | null;
}

const typeLabels: Record<string, string> = {
  IN: "Masuk",
  OUT: "Keluar",
  ADJUSTMENT: "Penyesuaian",
  IMPORT: "Import",
  SNAPSHOT: "Snapshot",
};

const typeColors: Record<string, string> = {
  IN: "bg-primary/10 text-primary hover:bg-primary/10 border-primary/20",
  OUT: "bg-danger-muted text-danger hover:bg-danger-muted border-danger-border",
  ADJUSTMENT: "bg-info-muted text-info hover:bg-info-muted border-info-border",
  IMPORT: "bg-violet-muted text-violet hover:bg-violet-muted border-violet-border",
  SNAPSHOT: "bg-neutral-muted text-foreground hover:bg-neutral-muted border-neutral-border",
};

export default function MovementsPage() {
  const [movements, setMovements] = useState<Movement[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [typeFilter, setTypeFilter] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchMovements = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: page.toString(), limit: "50" });
    if (typeFilter) params.set("type", typeFilter);
    if (warehouseId) params.set("warehouseId", warehouseId);

    const res = await fetch(`/api/stock-movements?${params}`);
    const data = await res.json();
    setMovements(data.movements);
    setTotal(data.total);
    setTotalPages(data.totalPages);
    setLoading(false);
  }, [page, typeFilter, warehouseId]);

  useEffect(() => {
    fetchMovements();
  }, [fetchMovements]);

  useEffect(() => {
    fetch("/api/warehouses")
      .then((r) => r.json())
      .then(setWarehouses)
      .catch(() => {});
  }, []);

  useEffect(() => {
    setPage(1);
  }, [typeFilter, warehouseId]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">Riwayat Pergerakan Stok</h1>
        <p className="text-[12px] text-muted-foreground mt-0.5">Audit trail semua perubahan stok</p>
      </div>

      <div className="flex gap-3">
        <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v ?? "")}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Semua tipe">
              {(v: string | null) => (!v || v === "all" ? "Semua tipe" : typeLabels[v] ?? "Semua tipe")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua tipe</SelectItem>
            <SelectItem value="IN">Masuk</SelectItem>
            <SelectItem value="OUT">Keluar</SelectItem>
            <SelectItem value="ADJUSTMENT">Penyesuaian</SelectItem>
            <SelectItem value="IMPORT">Import</SelectItem>
            <SelectItem value="SNAPSHOT">Snapshot</SelectItem>
          </SelectContent>
        </Select>
        <Select value={warehouseId} onValueChange={(v) => setWarehouseId(v ?? "")}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Semua gudang">
              {(v: string | null) =>
                !v || v === "all" ? "Semua gudang" : warehouses.find((w) => w.id === v)?.name ?? "Gudang"
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua gudang</SelectItem>
            {warehouses.map((wh) => (
              <SelectItem key={wh.id} value={wh.id}>
                {wh.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-md border">
        <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-[10px] font-bold uppercase tracking-wider">Waktu</TableHead>
              <TableHead className="text-[10px] font-bold uppercase tracking-wider">Tipe</TableHead>
              <TableHead className="text-[10px] font-bold uppercase tracking-wider">SKU</TableHead>
              <TableHead className="text-[10px] font-bold uppercase tracking-wider">Produk</TableHead>
              <TableHead className="text-[10px] font-bold uppercase tracking-wider">Gudang</TableHead>
              <TableHead className="text-right text-[10px] font-bold uppercase tracking-wider">Qty</TableHead>
              <TableHead className="text-[10px] font-bold uppercase tracking-wider">Catatan</TableHead>
              <TableHead className="text-[10px] font-bold uppercase tracking-wider">User</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                  Memuat data...
                </TableCell>
              </TableRow>
            ) : movements.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                  Belum ada riwayat
                </TableCell>
              </TableRow>
            ) : (
              movements.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-[12px]">
                    {format(new Date(m.createdAt), "dd MMM yyyy HH:mm", {
                      locale: localeId,
                    })}
                  </TableCell>
                  <TableCell>
                    <Badge className={typeColors[m.type] ?? ""}>
                      {typeLabels[m.type] ?? m.type}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-[11px]">
                    {m.product.sku}
                  </TableCell>
                  <TableCell>{m.product.name}</TableCell>
                  <TableCell>{m.warehouse.name}</TableCell>
                  <TableCell className="text-right font-medium">
                    {m.type === "OUT" ? "-" : "+"}
                    {m.quantity.toLocaleString()}
                  </TableCell>
                  <TableCell className="text-[12px] text-muted-foreground">
                    {m.note || "-"}
                  </TableCell>
                  <TableCell className="text-[12px]">
                    {m.user?.name || "-"}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            {total.toLocaleString()} riwayat
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm">
              {page} / {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

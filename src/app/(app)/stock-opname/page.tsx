"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ClipboardCheck, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatDate, formatRp } from "@/lib/format";
import { PaginationControls } from "@/components/ui/pagination-controls";

interface OpnameSummary {
  id: string;
  warehouseName: string;
  date: string;
  status: "DRAFT" | "COMPLETED";
  totalItems: number;
  filledCount: number;
  totalDifference: number;
  totalDifferenceRp: number;
  noHppCount: number;
  diffCount: number;
  completedAt: string | null;
}

export default function StockOpnamePage() {
  const router = useRouter();
  const [opnames, setOpnames] = useState<OpnameSummary[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [summary, setSummary] = useState({ total: 0, draft: 0, completed: 0 });
  const [showCreate, setShowCreate] = useState(false);
  const [selectedWarehouse, setSelectedWarehouse] = useState("");
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [opRes, whRes] = await Promise.all([
        fetch(`/api/opname?page=${page}&limit=50`, { cache: "no-store" }),
        fetch("/api/warehouses"),
      ]);
      const opData = await opRes.json().catch(() => ({}));
      const whData = await whRes.json().catch(() => []);
      if (!opRes.ok || !Array.isArray(opData.data)) {
        throw new Error(opData.error ?? "Gagal memuat riwayat Stock Opname");
      }
      setOpnames(opData.data);
      setPagination({ page: opData.page, limit: opData.limit, total: opData.total, totalPages: opData.totalPages });
      setSummary(opData.summary);
      if (opData.page !== page) setPage(opData.page);
      if (Array.isArray(whData)) setWarehouses(whData);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Gagal memuat riwayat Stock Opname");
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  async function handleCreate() {
    if (!selectedWarehouse) return;
    setCreating(true);
    try {
      const res = await fetch("/api/opname", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warehouseId: selectedWarehouse }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      toast.success("SO dimulai");
      router.push(`/stock-opname/${data.id}`);
    } catch {
      toast.error("Gagal membuat SO");
    }
    setCreating(false);
  }

  async function handleDelete(e: React.MouseEvent, o: OpnameSummary) {
    e.stopPropagation();
    if (!confirm(`Hapus draft SO ${o.warehouseName} (${formatDate(o.date)})? Tindakan ini tidak bisa dibatalkan.`)) return;
    setDeletingId(o.id);
    try {
      const res = await fetch(`/api/opname/${o.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error);
      }
      toast.success("Draft SO dihapus");
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Gagal menghapus SO");
    }
    setDeletingId(null);
  }

  const draftCount = summary.draft;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-lg md:text-[22px] font-semibold tracking-tight">Stock Opname</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5">Hitung stok fisik dan bandingkan dengan stok sistem</p>
        </div>
        <Button onClick={() => setShowCreate(true)} className="shrink-0">
          <Plus className="h-4 w-4 mr-1.5" />
          Mulai SO Baru
        </Button>
      </div>

      {/* Summary */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3">
        <Card className="border-border/60">
          <CardContent className="py-3 px-3.5">
            <p className="text-xs text-muted-foreground">Total SO</p>
            <p className="text-[22px] font-semibold tracking-tight mt-1">{summary.total}</p>
          </CardContent>
        </Card>
        <Card className={`${draftCount > 0 ? "border-warning-border bg-warning-muted/50" : "border-border/60"}`}>
          <CardContent className="py-3 px-3.5">
            <p className={`text-xs ${draftCount > 0 ? "text-warning" : "text-muted-foreground"}`}>Draft (Belum Selesai)</p>
            <p className={`text-[22px] font-semibold tracking-tight mt-1 ${draftCount > 0 ? "text-warning" : ""}`}>{draftCount}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="py-3 px-3.5">
            <p className="text-xs text-muted-foreground">Selesai</p>
            <p className="text-[22px] font-semibold tracking-tight mt-1 text-success">{summary.completed}</p>
          </CardContent>
        </Card>
      </div>

      {/* Table */}
      {loadError ? (
        <Card className="border-danger/40">
          <CardContent className="py-10 text-center">
            <p className="text-danger">{loadError}</p>
            <Button variant="outline" className="mt-3" onClick={() => void fetchData()}>Coba lagi</Button>
          </CardContent>
        </Card>
      ) : loading ? (
        <div className="text-muted-foreground py-8 text-center">Memuat data...</div>
      ) : opnames.length === 0 ? (
        <Card className="border-border/60">
          <CardContent className="py-12 text-center">
            <ClipboardCheck className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <p className="font-medium">Belum ada Stock Opname</p>
            <p className="text-sm text-muted-foreground mt-1">Klik &quot;Mulai SO Baru&quot; untuk memulai</p>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-border/60 overflow-hidden py-0">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">Tanggal</TableHead>
                  <TableHead className="text-[10px] font-bold uppercase tracking-wider">Gudang</TableHead>
                  <TableHead className="text-[10px] font-bold uppercase tracking-wider">Status</TableHead>
                  <TableHead className="text-center text-[10px] font-bold uppercase tracking-wider">Progress</TableHead>
                  <TableHead className="hidden sm:table-cell text-right text-[10px] font-bold uppercase tracking-wider">Selisih (Rp)</TableHead>
                  <TableHead className="hidden sm:table-cell text-right text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">Produk Beda</TableHead>
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {opnames.map((o) => (
                  <TableRow key={o.id} className="hover:bg-muted/30 cursor-pointer" onClick={() => router.push(`/stock-opname/${o.id}`)}>
                    <TableCell className="text-[12px] whitespace-nowrap">{formatDate(o.date)}</TableCell>
                    <TableCell><Badge variant="secondary">{o.warehouseName}</Badge></TableCell>
                    <TableCell>
                      {o.status === "DRAFT" ? (
                        <Badge className="bg-warning-muted text-warning border-warning-border">Draft</Badge>
                      ) : (
                        <Badge className="bg-success-muted text-success border-success-border">Selesai</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-center text-[12px]">
                      {o.filledCount}/{o.totalItems}
                      {o.status === "DRAFT" && (
                        <div className="w-full bg-muted rounded-full h-1.5 mt-1">
                          <div className="bg-primary h-1.5 rounded-full" style={{ width: `${o.totalItems > 0 ? (o.filledCount / o.totalItems) * 100 : 0}%` }} />
                        </div>
                      )}
                    </TableCell>
                    <TableCell className={`hidden sm:table-cell text-right ${o.totalDifferenceRp < 0 ? "text-danger" : o.totalDifferenceRp > 0 ? "text-warning" : "text-muted-foreground"}`}>
                      <div className="font-semibold">{o.totalDifferenceRp !== 0 ? (o.totalDifferenceRp > 0 ? "+" : "-") + "Rp " + formatRp(Math.abs(o.totalDifferenceRp)) : "-"}</div>
                      {o.noHppCount > 0 && (
                        <div className="text-[10px] font-normal text-warning mt-0.5">{o.noHppCount} produk blm ada HPP</div>
                      )}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-right">{o.diffCount > 0 ? <span className="text-danger">{o.diffCount}</span> : "-"}</TableCell>
                    <TableCell className="text-right">
                      {o.status === "DRAFT" && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          disabled={deletingId === o.id}
                          onClick={(e) => handleDelete(e, o)}
                          aria-label="Hapus draft SO"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>
            <PaginationControls
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              limit={pagination.limit}
              itemLabel="sesi"
              onPageChange={setPage}
            />
          </CardContent>
        </Card>
      )}

      {/* Create dialog */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowCreate(false)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-sm mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">Mulai Stock Opname</h3>
            <div className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Pilih Gudang *</label>
                <select className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={selectedWarehouse} onChange={(e) => setSelectedWarehouse(e.target.value)}>
                  <option value="">Pilih gudang</option>
                  {warehouses.map((wh) => <option key={wh.id} value={wh.id}>{wh.name}</option>)}
                </select>
              </div>
              <div className="flex gap-2">
                <Button onClick={handleCreate} disabled={creating || !selectedWarehouse} className="flex-1">
                  {creating ? "Memulai..." : "Mulai SO"}
                </Button>
                <Button variant="outline" onClick={() => setShowCreate(false)}>Batal</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

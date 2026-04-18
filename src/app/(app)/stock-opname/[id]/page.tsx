"use client";

import { useState, useEffect, use, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ArrowLeft, Search } from "lucide-react";
import { toast } from "sonner";

interface OpnameItem {
  id: string;
  productId: string;
  systemQty: number;
  physicalQty: number | null;
  difference: number | null;
  note: string | null;
  product: { sku: string; name: string; category: string | null };
}

interface OpnameDetail {
  id: string;
  warehouseId: string;
  date: string;
  status: "DRAFT" | "COMPLETED";
  startedAt: string;
  completedAt: string | null;
  note: string | null;
  warehouse: { name: string };
  items: OpnameItem[];
}

export default function StockOpnameDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [opname, setOpname] = useState<OpnameDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [localQtys, setLocalQtys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [completing, setCompleting] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/opname/${id}`);
    const data = await res.json();
    setOpname(data);
    // Init local qtys from server data
    const qtys: Record<string, string> = {};
    for (const item of data.items ?? []) {
      if (item.physicalQty !== null) {
        qtys[item.id] = String(item.physicalQty);
      }
    }
    setLocalQtys(qtys);
    setLoading(false);
  }, [id]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filteredItems = useMemo(() => {
    if (!opname) return [];
    if (!search) return opname.items;
    const q = search.toLowerCase();
    return opname.items.filter(
      (i) => i.product.sku.toLowerCase().includes(q) || i.product.name.toLowerCase().includes(q)
    );
  }, [opname, search]);

  // Save batch of items
  async function handleSave() {
    setSaving(true);
    try {
      const items = Object.entries(localQtys).map(([itemId, qty]) => ({
        id: itemId,
        physicalQty: qty !== "" ? parseInt(qty) : null,
      }));
      const res = await fetch(`/api/opname/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (!res.ok) throw new Error();
      toast.success("Data tersimpan");
      fetchData(); // Refresh to get updated differences
    } catch {
      toast.error("Gagal menyimpan");
    }
    setSaving(false);
  }

  async function handleComplete() {
    if (!confirm("Selesaikan SO? Stok akan di-update ke angka fisik. Tindakan ini tidak bisa dibatalkan.")) return;
    if (!confirm("KONFIRMASI ULANG: Yakin selesaikan SO?")) return;
    setCompleting(true);
    try {
      // Save first
      const items = Object.entries(localQtys).map(([itemId, qty]) => ({
        id: itemId,
        physicalQty: qty !== "" ? parseInt(qty) : null,
      }));
      await fetch(`/api/opname/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });

      // Then complete
      const res = await fetch(`/api/opname/${id}/complete`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(data.message);
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyelesaikan SO");
    }
    setCompleting(false);
  }

  if (loading) return <div className="text-muted-foreground py-8 text-center">Memuat data...</div>;
  if (!opname) return <div className="text-destructive">SO tidak ditemukan</div>;

  const totalItems = opname.items.length;
  const filledCount = Object.keys(localQtys).length;
  const diffItems = opname.items.filter((i) => i.difference !== null && i.difference !== 0);
  const totalDiff = opname.items.reduce((s, i) => s + (i.difference ?? 0), 0);
  const isDraft = opname.status === "DRAFT";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => router.push("/stock-opname")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">Stock Opname — {opname.warehouse.name}</h1>
          <p className="text-sm text-muted-foreground">
            {new Date(opname.date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}
            {" • "}
            {isDraft ? <Badge className="bg-amber-100 text-amber-700 border-amber-200">Draft</Badge> : <Badge className="bg-green-100 text-green-700 border-green-200">Selesai</Badge>}
          </p>
        </div>
        {isDraft && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleSave} disabled={saving}>
              {saving ? "Menyimpan..." : "Simpan Draft"}
            </Button>
            <Button onClick={handleComplete} disabled={completing || filledCount < totalItems} className="bg-green-600 hover:bg-green-700">
              {completing ? "Menyelesaikan..." : "Selesaikan SO"}
            </Button>
          </div>
        )}
      </div>

      {/* Summary cards */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
        <Card className="border-border/60">
          <CardContent className="pt-5 pb-4">
            <p className="text-xs text-muted-foreground">Total Produk</p>
            <p className="text-[22px] font-semibold tracking-tight mt-1">{totalItems}</p>
          </CardContent>
        </Card>
        <Card className={`${filledCount < totalItems ? "border-amber-200 bg-amber-50/50" : "border-green-200 bg-green-50/50"}`}>
          <CardContent className="pt-5 pb-4">
            <p className="text-xs text-muted-foreground">Sudah Diisi</p>
            <p className="text-[22px] font-semibold tracking-tight mt-1">{filledCount} <span className="text-sm font-normal text-muted-foreground">/ {totalItems}</span></p>
            {isDraft && (
              <div className="w-full bg-muted rounded-full h-2 mt-2">
                <div className="bg-primary h-2 rounded-full transition-all" style={{ width: `${totalItems > 0 ? (filledCount / totalItems) * 100 : 0}%` }} />
              </div>
            )}
          </CardContent>
        </Card>
        <Card className={`${diffItems.length > 0 ? "border-red-200 bg-red-50/50" : "border-border/60"}`}>
          <CardContent className="pt-5 pb-4">
            <p className={`text-xs ${diffItems.length > 0 ? "text-red-600" : "text-muted-foreground"}`}>Produk Berselisih</p>
            <p className={`text-[22px] font-semibold tracking-tight mt-1 ${diffItems.length > 0 ? "text-red-700" : ""}`}>{diffItems.length}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-5 pb-4">
            <p className="text-xs text-muted-foreground">Total Selisih</p>
            <p className={`text-[22px] font-semibold tracking-tight mt-1 ${totalDiff < 0 ? "text-red-600" : totalDiff > 0 ? "text-amber-600" : ""}`}>
              {totalDiff !== 0 ? (totalDiff > 0 ? "+" : "") + totalDiff : "0"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
        <Input placeholder="Cari SKU / nama..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8 h-9 text-sm" />
      </div>

      {/* Table */}
      <Card className="border-border/60">
        <CardContent className="p-0">
          <div className="max-h-[600px] overflow-auto">
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
              <TableHeader>
                <TableRow>
                  <TableHead className="sticky top-0 z-10 bg-white border-b w-12">No</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b">SKU</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b">Nama Produk</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b text-right">Stok Sistem</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b text-right w-28">Stok Fisik</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b text-right">Selisih</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item, idx) => {
                  const localVal = localQtys[item.id] ?? "";
                  const physQty = localVal !== "" ? parseInt(localVal) : null;
                  const diff = physQty !== null ? physQty - item.systemQty : null;
                  const hasDiff = diff !== null && diff !== 0;

                  return (
                    <TableRow key={item.id} className={hasDiff ? "bg-amber-50/50" : ""}>
                      <TableCell className="text-xs text-muted-foreground">{idx + 1}</TableCell>
                      <TableCell className="font-mono text-xs text-primary">{item.product.sku}</TableCell>
                      <TableCell className="text-sm">{item.product.name}</TableCell>
                      <TableCell className="text-right font-medium">{item.systemQty}</TableCell>
                      <TableCell className="text-right">
                        {isDraft ? (
                          <input
                            type="number"
                            min={0}
                            value={localVal}
                            onChange={(e) => setLocalQtys((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            placeholder="-"
                            className={`w-20 h-7 text-right text-sm rounded border px-2 ml-auto block ${hasDiff ? "border-amber-400 bg-amber-50 font-semibold" : localVal !== "" ? "border-green-400 bg-green-50" : "border-input"}`}
                          />
                        ) : (
                          <span className="font-medium">{item.physicalQty ?? "-"}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {diff !== null ? (
                          <span className={`font-semibold ${diff < 0 ? "text-red-600" : diff > 0 ? "text-amber-600" : "text-green-600"}`}>
                            {diff === 0 ? "0" : (diff > 0 ? "+" : "") + diff}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

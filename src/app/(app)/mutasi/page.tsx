"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import { useSession } from "next-auth/react";
import { isOpsOrAbove } from "@/lib/roles";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { ArrowDownCircle, ArrowUpCircle, Activity, Download, Plus, Coins, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { formatDate, formatRp, todayStr } from "@/lib/format";

interface Mutation {
  id: string;
  date: string;
  inQty: number;
  outQty: number;
  product: { sku: string; name: string };
  warehouse: { name: string };
}

interface Summary {
  totalIn: number;
  totalOut: number;
  net: number;
  count: number;
  totalHppOut: number | null;
  missingHppCount?: number;
  missingHppSkus?: string[];
  estimatedHppCount?: number;
  estimatedHppSkus?: string[];
}

export default function MutasiPage() {
  const { data: session } = useSession();
  const canManual = isOpsOrAbove(session?.user?.role);
  const [mutations, setMutations] = useState<Mutation[]>([]);
  const [summary, setSummary] = useState<Summary>({ totalIn: 0, totalOut: 0, net: 0, count: 0, totalHppOut: null });
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterWarehouse, setFilterWarehouse] = useState("");
  const [dateFrom, setDateFrom] = useState(todayStr());
  const [dateTo, setDateTo] = useState(todayStr());

  // Manual input dialog
  const [showManual, setShowManual] = useState(false);
  const [products, setProducts] = useState<{ id: string; sku: string; name: string }[]>([]);
  const [manualProductSearch, setManualProductSearch] = useState("");
  const [manualProductId, setManualProductId] = useState("");
  const [manualProductLabel, setManualProductLabel] = useState("");
  const [manualWarehouseId, setManualWarehouseId] = useState("");
  const [manualQty, setManualQty] = useState("");
  const [manualType, setManualType] = useState<"out" | "in">("out");
  const [manualDate, setManualDate] = useState(todayStr());
  const [manualNote, setManualNote] = useState("");
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [showProductDropdown, setShowProductDropdown] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (filterWarehouse) params.set("warehouseId", filterWarehouse);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);

    const [mutRes, whRes] = await Promise.all([
      fetch(`/api/stock-mutations?${params}`),
      fetch("/api/warehouses"),
    ]);
    const mutData = await mutRes.json();
    const whData = await whRes.json();

    setMutations(mutData.mutations ?? []);
    setSummary(mutData.summary ?? { totalIn: 0, totalOut: 0, net: 0, count: 0, totalHppOut: null });
    if (Array.isArray(whData)) setWarehouses(whData);
    setLoading(false);
  }, [filterWarehouse, dateFrom, dateTo]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filtered = useMemo(() => {
    if (!search) return mutations;
    const q = search.toLowerCase();
    return mutations.filter(
      (m) => m.product.sku.toLowerCase().includes(q) || m.product.name.toLowerCase().includes(q)
    );
  }, [mutations, search]);

  async function openManualDialog() {
    setShowManual(true);
    setManualProductId("");
    setManualProductLabel("");
    setManualProductSearch("");
    setManualWarehouseId("");
    setManualQty("");
    setManualType("out");
    setManualDate(todayStr());
    setManualNote("");
    // Fetch products if not loaded
    if (products.length === 0) {
      try {
        const res = await fetch("/api/products/lite");
        const data = await res.json();
        const prods = (Array.isArray(data) ? data : []).map((p: { id: string; sku: string; name: string }) => ({ id: p.id, sku: p.sku, name: p.name }));
        setProducts(prods);
      } catch { /* ignore */ }
    }
  }

  async function handleManualSubmit() {
    if (!manualProductId || !manualWarehouseId || !manualQty) return;
    setManualSubmitting(true);
    try {
      const res = await fetch("/api/stock-mutations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: manualProductId,
          warehouseId: manualWarehouseId,
          qty: manualQty,
          type: manualType,
          date: manualDate,
          note: manualNote,
        }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error); }
      setShowManual(false);
      toast.success(`Mutasi ${manualType === "out" ? "keluar" : "masuk"} berhasil dicatat`);
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal input mutasi");
    }
    setManualSubmitting(false);
  }

  const filteredProducts = manualProductSearch
    ? products.filter(p => p.sku.toLowerCase().includes(manualProductSearch.toLowerCase()) || p.name.toLowerCase().includes(manualProductSearch.toLowerCase())).slice(0, 15)
    : products.slice(0, 15);

  // Download picking list as printable PDF (via browser print)
  function downloadPickingList() {
    const data = filtered.filter(m => m.outQty > 0);
    if (data.length === 0) { alert("Tidak ada data barang keluar untuk didownload"); return; }

    const warehouseName = filterWarehouse
      ? warehouses.find(w => w.id === filterWarehouse)?.name ?? "Semua Gudang"
      : "Semua Gudang";

    const totalQty = data.reduce((s, m) => s + m.outQty, 0);
    const totalSku = new Set(data.map(m => m.product.sku)).size;

    // Group by SKU and sum qty (in case same SKU on multiple dates)
    const skuMap = new Map<string, { sku: string; name: string; qty: number }>();
    for (const m of data) {
      const existing = skuMap.get(m.product.sku);
      if (existing) { existing.qty += m.outQty; }
      else { skuMap.set(m.product.sku, { sku: m.product.sku, name: m.product.name, qty: m.outQty }); }
    }
    const skuList = Array.from(skuMap.values()).sort((a, b) => a.sku.localeCompare(b.sku));

    const printWindow = window.open("", "_blank");
    if (!printWindow) { alert("Popup blocked — izinkan popup untuk download"); return; }

    printWindow.document.write(`<!DOCTYPE html>
<html><head><title>Picking List - ${warehouseName}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Inter', Arial, sans-serif; padding: 20px; color: #1a2e1a; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 2px solid #315fcf; }
  .header h1 { font-size: 18px; color: #315fcf; }
  .header .meta { text-align: right; font-size: 11px; color: #6b7c6b; }
  .summary { display: flex; gap: 24px; margin-bottom: 16px; }
  .summary-item { font-size: 11px; color: #6b7c6b; }
  .summary-item strong { color: #1a2e1a; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #315fcf; color: white; text-align: left; padding: 8px 10px; font-size: 11px; font-weight: 600; }
  th:nth-child(3), td:nth-child(3) { text-align: right; width: 70px; }
  th:last-child, td:last-child { text-align: center; width: 80px; }
  td { padding: 7px 10px; border-bottom: 1px solid #e2e8e2; }
  tr:nth-child(even) { background: #f8faf8; }
  .sku { font-family: 'Courier New', monospace; font-size: 11px; color: #315fcf; }
  .check-col { width: 80px; height: 24px; border: 1px solid #ccc; border-radius: 4px; }
  .footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e2e8e2; display: flex; justify-content: space-between; font-size: 10px; color: #9ca39c; }
  .sign-area { margin-top: 40px; display: flex; justify-content: space-between; }
  .sign-box { text-align: center; width: 200px; }
  .sign-line { border-top: 1px solid #1a2e1a; margin-top: 50px; padding-top: 4px; font-size: 11px; }
  @media print { body { padding: 10px; } }
</style></head><body>
<div class="header">
  <div>
    <h1>Picking List</h1>
    <p style="font-size:13px; margin-top:4px; font-weight:600;">${warehouseName}</p>
  </div>
  <div class="meta">
    <p>Tanggal: ${dateFrom === dateTo ? dateFrom : dateFrom + " s/d " + dateTo}</p>
    <p>Dicetak: ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
  </div>
</div>

<div class="summary">
  <div class="summary-item">Total SKU: <strong>${totalSku}</strong></div>
  <div class="summary-item">Total Qty: <strong>${totalQty}</strong></div>
</div>

<table>
  <thead>
    <tr>
      <th>No</th>
      <th>SKU</th>
      <th>Nama Produk</th>
      <th>Qty</th>
      <th>Cek</th>
    </tr>
  </thead>
  <tbody>
    ${skuList.map((item, i) => `
    <tr>
      <td>${i + 1}</td>
      <td class="sku">${item.sku}</td>
      <td>${item.name}</td>
      <td style="text-align:right; font-weight:600;">${item.qty}</td>
      <td><div class="check-col"></div></td>
    </tr>`).join("")}
  </tbody>
</table>

<div class="sign-area">
  <div class="sign-box">
    <div class="sign-line">Disiapkan oleh</div>
  </div>
  <div class="sign-box">
    <div class="sign-line">Diperiksa oleh</div>
  </div>
</div>

<div class="footer">
  <span>Stokin — stokin.bosbot.id</span>
  <span>Picking List ${warehouseName} | ${dateFrom}</span>
</div>

<script>window.onload = function() { window.print(); }</script>
</body></html>`);
    printWindow.document.close();
  }

  return (
    <div className="flex flex-col gap-3 md:h-full md:overflow-hidden">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Mutasi Stok</h1>
      </div>

      {/* Summary cards */}
      <div className={`grid gap-3 grid-cols-2 ${summary.totalHppOut !== null ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
        <Card className="border-border/60">
          <CardContent className="py-3 px-3.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Barang Masuk</p>
                <p className="text-[22px] font-semibold tracking-tight mt-1 text-success">{summary.totalIn.toLocaleString()}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-success-muted"><ArrowDownCircle className="h-5 w-5 text-success" /></div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="py-3 px-3.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Barang Keluar</p>
                <p className="text-[22px] font-semibold tracking-tight mt-1 text-danger">{summary.totalOut.toLocaleString()}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-danger-muted"><ArrowUpCircle className="h-5 w-5 text-danger" /></div>
            </div>
          </CardContent>
        </Card>
        {summary.totalHppOut !== null && (
          <Card className="border-border/60">
            <CardContent className="py-3 px-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-muted-foreground">Total HPP Keluar</p>
                  <p className="text-[22px] font-semibold tracking-tight mt-1 text-warning">Rp {formatRp(summary.totalHppOut)}</p>
                </div>
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-warning-muted"><Coins className="h-5 w-5 text-warning" /></div>
              </div>
            </CardContent>
          </Card>
        )}
        <Card className="border-border/60">
          <CardContent className="py-3 px-3.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">Net</p>
                <p className={`text-[22px] font-semibold tracking-tight mt-1 ${summary.net >= 0 ? "text-success" : "text-danger"}`}>
                  {summary.net >= 0 ? "+" : ""}{summary.net.toLocaleString()}
                </p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10">
                <Activity className="h-5 w-5 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {(summary.missingHppCount ?? 0) > 0 && (
        <div
          className="flex items-center gap-1.5 text-[12px] text-warning bg-warning-muted border border-warning-border rounded-lg px-3 py-2"
          title={(summary.missingHppSkus ?? []).join(", ") + ((summary.missingHppCount ?? 0) > (summary.missingHppSkus ?? []).length ? `, +${(summary.missingHppCount ?? 0) - (summary.missingHppSkus ?? []).length} lainnya` : "")}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {summary.missingHppCount} SKU keluar tanpa HPP — Total HPP Keluar di bawah nilai sebenarnya
        </div>
      )}

      {(summary.estimatedHppCount ?? 0) > 0 && (
        <div
          className="flex items-center gap-1.5 text-[12px] text-info bg-info-muted border border-info-border rounded-lg px-3 py-2"
          title={(summary.estimatedHppSkus ?? []).join(", ") + ((summary.estimatedHppCount ?? 0) > (summary.estimatedHppSkus ?? []).length ? `, +${(summary.estimatedHppCount ?? 0) - (summary.estimatedHppSkus ?? []).length} lainnya` : "")}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {summary.estimatedHppCount} SKU pakai HPP estimasi (PO belum diterima)
        </div>
      )}

      {/* Filters */}
      <div className="flex gap-2 items-center flex-wrap">
        <div className="flex gap-1.5 items-center">
          <label className="text-xs text-muted-foreground">Dari</label>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-8 w-36 text-sm" />
        </div>
        <div className="flex gap-1.5 items-center">
          <label className="text-xs text-muted-foreground">Sampai</label>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-8 w-36 text-sm" />
        </div>
        <Select value={filterWarehouse || "all"} onValueChange={(v) => setFilterWarehouse(!v || v === "all" ? "" : v)}>
          <SelectTrigger size="sm" aria-label="Gudang" className="w-[150px] text-[12.5px]"><SelectValue placeholder="Semua gudang">{(v: string | null) => !v || v === "all" ? "Semua gudang" : warehouses.find((wh) => wh.id === v)?.name ?? "Gudang"}</SelectValue></SelectTrigger>
          <SelectContent><SelectItem value="all">Semua gudang</SelectItem>{warehouses.map((wh) => <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>)}</SelectContent>
        </Select>
        <SearchInput containerClassName="flex-1 min-w-[160px] max-w-[240px]" aria-label="Cari SKU atau nama produk" placeholder="Cari SKU atau nama" value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} />
        <span className="text-xs text-muted-foreground">{filtered.length} record</span>
        <Button size="sm" variant="outline" onClick={downloadPickingList} disabled={filtered.filter(m => m.outQty > 0).length === 0}>
          <Download className="h-3.5 w-3.5 mr-1.5" />
          Download Picking List
        </Button>
        {canManual && (
          <Button size="sm" onClick={openManualDialog}>
            <Plus className="h-3.5 w-3.5 mr-1.5" />Input Manual
          </Button>
        )}
      </div>

      {loading ? (
        <div className="text-muted-foreground py-8 text-center">Memuat data...</div>
      ) : (
        <Card className="border-border/60 flex flex-col flex-1 min-h-0 overflow-hidden py-0">
          <CardContent className="p-0 flex-1 overflow-auto">
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="sticky top-0 z-10 bg-muted border-b">Tanggal</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b">SKU</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b">Nama Produk</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b">Gudang</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Masuk</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Keluar</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Net</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-12 text-muted-foreground">
                      Tidak ada data mutasi untuk periode ini
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((m) => {
                    const net = m.inQty - m.outQty;
                    return (
                      <TableRow key={m.id} className="hover:bg-muted/30">
                        <TableCell className="text-[12px]">{formatDate(m.date)}</TableCell>
                        <TableCell className="font-mono text-xs text-primary">{m.product.sku}</TableCell>
                        <TableCell className="text-[12px]">{m.product.name}</TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="text-xs">{m.warehouse.name}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {m.inQty > 0 ? <span className="text-success font-semibold">+{m.inQty}</span> : <span className="text-muted-foreground">-</span>}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {m.outQty > 0 ? <span className="text-danger font-semibold">-{m.outQty}</span> : <span className="text-muted-foreground">-</span>}
                        </TableCell>
                        <TableCell className="text-right font-mono font-semibold tabular-nums">
                          <span className={net > 0 ? "text-success" : net < 0 ? "text-danger" : "text-muted-foreground"}>
                            {net > 0 ? "+" : ""}{net}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Manual Input Dialog */}
      {showManual && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowManual(false)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6 overflow-visible" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">Input Mutasi Manual</h3>

            <div className="space-y-4">
              {/* Type toggle */}
              <div className="flex gap-1 bg-muted rounded-lg p-1">
                <button onClick={() => setManualType("out")} className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${manualType === "out" ? "bg-card text-danger shadow-sm" : "text-muted-foreground"}`}>
                  Barang Keluar
                </button>
                <button onClick={() => setManualType("in")} className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors ${manualType === "in" ? "bg-card text-success shadow-sm" : "text-muted-foreground"}`}>
                  Barang Masuk
                </button>
              </div>

              {/* Product search */}
              <div className="space-y-1.5">
                <Label className="text-xs">Produk *</Label>
                {manualProductId ? (
                  <div className="flex items-center gap-2 h-9 px-3 rounded-md border border-input bg-muted/30">
                    <span className="font-mono text-xs text-primary">{manualProductLabel.split(" | ")[0]}</span>
                    <span className="text-sm truncate flex-1">{manualProductLabel.split(" | ")[1]}</span>
                    <button onClick={() => { setManualProductId(""); setManualProductLabel(""); setManualProductSearch(""); }} className="text-muted-foreground hover:text-foreground">
                      &times;
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Input placeholder="Ketik SKU atau nama produk..." value={manualProductSearch} onChange={(e) => { setManualProductSearch(e.target.value); setShowProductDropdown(true); }} onFocus={() => setShowProductDropdown(true)} onBlur={() => setTimeout(() => setShowProductDropdown(false), 200)} className="h-9" />
                    {showProductDropdown && (
                      <div className="absolute z-[60] mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-auto">
                        {filteredProducts.length === 0 ? (
                          <div className="p-3 text-sm text-muted-foreground">Tidak ditemukan — coba kata kunci lain</div>
                        ) : filteredProducts.map(p => (
                          <button key={p.id} className="w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/20 last:border-0" onClick={() => { setManualProductId(p.id); setManualProductLabel(`${p.sku} | ${p.name}`); setShowProductDropdown(false); setManualProductSearch(""); }}>
                            <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                            <span className="truncate text-muted-foreground">{p.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Gudang + Qty */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Gudang *</Label>
                  <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={manualWarehouseId} onChange={(e) => setManualWarehouseId(e.target.value)}>
                    <option value="">Pilih gudang</option>
                    {warehouses.map(wh => <option key={wh.id} value={wh.id}>{wh.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Quantity *</Label>
                  <Input type="number" min={1} value={manualQty} onChange={(e) => setManualQty(e.target.value)} placeholder="0" className="h-9" />
                </div>
              </div>

              {/* Date + Note */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Tanggal</Label>
                  <Input type="date" value={manualDate} onChange={(e) => setManualDate(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Catatan</Label>
                  <Input placeholder="Opsional" value={manualNote} onChange={(e) => setManualNote(e.target.value)} className="h-9" />
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <Button onClick={handleManualSubmit} disabled={manualSubmitting || !manualProductId || !manualWarehouseId || !manualQty} className={`flex-1 text-white ${manualType === "out" ? "bg-danger-solid hover:bg-danger-solid/85" : "bg-success-solid hover:bg-success-solid/85"}`}>
                  {manualSubmitting ? "Menyimpan..." : manualType === "out" ? "Catat Barang Keluar" : "Catat Barang Masuk"}
                </Button>
                <Button variant="outline" onClick={() => setShowManual(false)}>Batal</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

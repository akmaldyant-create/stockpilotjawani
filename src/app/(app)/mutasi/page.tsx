"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ArrowDownCircle, ArrowUpCircle, Activity, Download, Coins, AlertTriangle } from "lucide-react";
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
  const [mutations, setMutations] = useState<Mutation[]>([]);
  const [summary, setSummary] = useState<Summary>({ totalIn: 0, totalOut: 0, net: 0, count: 0, totalHppOut: null });
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterWarehouse, setFilterWarehouse] = useState("");
  const [dateFrom, setDateFrom] = useState(todayStr());
  const [dateTo, setDateTo] = useState(todayStr());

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
    </div>
  );
}

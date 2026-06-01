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
import { ArrowLeft, Search, Printer, ChevronUp, ChevronDown, ChevronsUpDown } from "lucide-react";
import { toast } from "sonner";
import { formatRp } from "@/lib/format";

// CSS lembar opname cetak (A4 multi-halaman). Lihat catatan: header tabel berulang
// tiap halaman, baris tidak terpotong, kotak tulis tinggi untuk diisi tangan.
const OPNAME_PRINT_CSS = `
* { margin:0; padding:0; box-sizing:border-box; }
@page { size:A4 portrait; margin:12mm; }
body { font-family:'Inter',Arial,sans-serif; color:#1a2e1a; font-size:11px; }
.header { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:14px; padding-bottom:10px; border-bottom:2px solid #15803d; }
.header h1 { font-size:17px; color:#15803d; } .header .wh { font-size:13px; margin-top:3px; font-weight:600; }
.header .meta { text-align:right; font-size:10px; color:#6b7c6b; line-height:1.5; } .header .meta strong { color:#1a2e1a; font-size:12px; }
table { width:100%; border-collapse:collapse; }
thead { display:table-header-group; }
tr { page-break-inside:avoid; }
th { background:#15803d; color:#fff; text-align:left; padding:6px 8px; font-size:10px; font-weight:600; border:1px solid #15803d; }
td { padding:6px 8px; border:1px solid #d4ddd4; font-size:11px; vertical-align:top; word-break:break-word; }
tbody tr:nth-child(even) { background:#f8faf8; }
.sku { font-family:'Courier New',monospace; font-size:10px; color:#15803d; white-space:nowrap; }
.c-no { width:34px; text-align:center; } .c-sku { width:110px; } .c-sys { width:70px; text-align:right; font-weight:600; }
.c-fis { width:110px; text-align:center; }
.writebox { height:30px; } tbody .writebox { border:1px solid #b8c4b8; background:#fff; }
.sign-area { margin-top:36px; display:flex; justify-content:space-between; page-break-inside:avoid; }
.sign-box { text-align:center; width:200px; } .sign-line { border-top:1px solid #1a2e1a; margin-top:50px; padding-top:4px; font-size:11px; }
.footer { margin-top:20px; padding-top:10px; border-top:1px solid #e2e8e2; display:flex; justify-content:space-between; font-size:9px; color:#9ca39c; }
@media print { body { -webkit-print-color-adjust:exact; print-color-adjust:exact; } th { background:#15803d !important; color:#fff !important; } }
`;

// Escape minimal untuk teks yang masuk ke HTML cetak (SKU/nama produk).
function escHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

interface OpnameItem {
  id: string;
  productId: string;
  systemQty: number;
  physicalQty: number | null;
  difference: number | null;
  note: string | null;
  hpp: number;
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

  type SortKey = "system" | "physical" | "selisih";
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const sortedItems = useMemo(() => {
    if (!sortKey) return filteredItems;
    const valOf = (item: OpnameItem): number | null => {
      const lv = localQtys[item.id] ?? "";
      const n = lv !== "" ? parseInt(lv) : NaN;
      const phys = Number.isNaN(n) ? null : n;
      if (sortKey === "system") return item.systemQty;
      if (sortKey === "physical") return phys;
      return phys !== null ? (phys - item.systemQty) * item.hpp : null; // selisih (Rupiah)
    };
    return [...filteredItems].sort((a, b) => {
      const va = valOf(a);
      const vb = valOf(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1; // baris kosong selalu di bawah
      if (vb === null) return -1;
      return sortDir === "asc" ? va - vb : vb - va;
    });
    // localQtys sengaja TIDAK masuk deps: urutan di-snapshot saat klik header / ubah search,
    // biar baris gak loncat pas lagi ngetik stok fisik (nilai per baris tetap live di render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredItems, sortKey, sortDir]);

  const sortIcon = (key: SortKey) =>
    sortKey !== key ? (
      <ChevronsUpDown className="h-3 w-3 opacity-40" />
    ) : sortDir === "asc" ? (
      <ChevronUp className="h-3 w-3" />
    ) : (
      <ChevronDown className="h-3 w-3" />
    );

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

  // Cetak lembar opname (semua SKU) untuk diisi tangan keliling gudang.
  // Stok Sistem tercetak sebagai pembanding; kolom Stok Fisik dikosongkan untuk diisi tangan.
  // Selisih sengaja tidak dicetak — dihitung otomatis oleh app saat staff input stok fisik.
  function printOpnameSheet() {
    if (!opname) return;
    const rows = [...opname.items].sort((a, b) => a.product.sku.localeCompare(b.product.sku));
    if (rows.length === 0) { toast.error("Tidak ada produk untuk dicetak"); return; }

    const printWindow = window.open("", "_blank");
    if (!printWindow) { toast.error("Popup diblokir — izinkan popup untuk mencetak"); return; }

    const wh = escHtml(opname.warehouse.name);
    const tgl = new Date(opname.date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
    const cetak = new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

    const bodyRows = rows.map((it, i) => `<tr>
      <td class="c-no">${i + 1}</td>
      <td class="sku">${escHtml(it.product.sku)}</td>
      <td>${escHtml(it.product.name)}</td>
      <td class="c-sys">${it.systemQty}</td>
      <td class="writebox c-fis"></td>
    </tr>`).join("");

    printWindow.document.write(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Lembar Stock Opname - ${wh}</title>
<style>${OPNAME_PRINT_CSS}</style></head><body>
<div class="header">
  <div><h1>Lembar Stock Opname</h1><p class="wh">${wh}</p></div>
  <div class="meta">
    <p>Tanggal SO: ${tgl}</p>
    <p>Dicetak: ${cetak}</p>
    <p>Total SKU: <strong>${rows.length}</strong></p>
  </div>
</div>
<table>
  <thead><tr>
    <th class="c-no">No</th><th class="c-sku">SKU</th><th>Nama Produk</th>
    <th class="c-sys">Stok Sistem</th><th class="c-fis">Stok Fisik</th>
  </tr></thead>
  <tbody>${bodyRows}</tbody>
</table>
<div class="sign-area">
  <div class="sign-box"><div class="sign-line">Dihitung oleh</div></div>
  <div class="sign-box"><div class="sign-line">Diverifikasi oleh</div></div>
</div>
<div class="footer"><span>StockPilot — stockpilot.my.id</span><span>Lembar Stock Opname ${wh} | ${tgl}</span></div>
<script>window.onload = function () { window.print(); }</script>
</body></html>`);
    printWindow.document.close();
  }

  async function handleComplete() {
    if (!confirm("Selesaikan SO? Produk yang DIISI akan menyesuaikan stok sistem; produk yang DIKOSONGKAN dianggap sudah sesuai (stok tidak diubah). Tindakan ini tidak bisa dibatalkan.")) return;
    if (!confirm("KONFIRMASI ULANG: Yakin selesaikan SO sekarang?")) return;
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
  const isDraft = opname.status === "DRAFT";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="flex items-center gap-2 md:gap-3 min-w-0 flex-1">
          <Button variant="ghost" size="icon" className="shrink-0" onClick={() => router.push("/stock-opname")}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg md:text-[22px] font-semibold tracking-tight truncate">Stock Opname — {opname.warehouse.name}</h1>
            <p className="text-sm text-muted-foreground">
              {new Date(opname.date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}
              {" • "}
              {isDraft ? <Badge className="bg-amber-100 text-amber-700 border-amber-200">Draft</Badge> : <Badge className="bg-green-100 text-green-700 border-green-200">Selesai</Badge>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={printOpnameSheet} className="flex-1 md:flex-none">
            <Printer className="h-4 w-4 mr-1.5" /> Cetak Lembar
          </Button>
          {isDraft && (
            <>
              <Button variant="outline" onClick={handleSave} disabled={saving} className="flex-1 md:flex-none">
                {saving ? "Menyimpan..." : "Simpan Draft"}
              </Button>
              <Button onClick={handleComplete} disabled={completing} className="flex-1 md:flex-none bg-green-600 hover:bg-green-700">
                {completing ? "Menyelesaikan..." : "Selesaikan SO"}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
        <Card className="border-border/60">
          <CardContent className="pt-5 pb-4">
            <p className="text-xs text-muted-foreground">Total Produk</p>
            <p className="text-[22px] font-semibold tracking-tight mt-1">{totalItems}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-5 pb-4">
            <p className="text-xs text-muted-foreground">Sudah Diisi</p>
            <p className="text-[22px] font-semibold tracking-tight mt-1">{filledCount} <span className="text-sm font-normal text-muted-foreground">/ {totalItems}</span></p>
            {isDraft && (
              <>
                <div className="w-full bg-muted rounded-full h-2 mt-2">
                  <div className="bg-primary h-2 rounded-full transition-all" style={{ width: `${totalItems > 0 ? (filledCount / totalItems) * 100 : 0}%` }} />
                </div>
                <p className="text-[11px] text-muted-foreground mt-1.5">Yang dikosongkan dianggap sesuai sistem</p>
              </>
            )}
            {!isDraft && filledCount < totalItems && (
              <p className="text-[11px] text-muted-foreground mt-1">Sisanya dianggap sesuai</p>
            )}
          </CardContent>
        </Card>
        <Card className={`${diffItems.length > 0 ? "border-red-200 bg-red-50/50" : "border-border/60"}`}>
          <CardContent className="pt-5 pb-4">
            <p className={`text-xs ${diffItems.length > 0 ? "text-red-600" : "text-muted-foreground"}`}>Produk Berselisih</p>
            <p className={`text-[22px] font-semibold tracking-tight mt-1 ${diffItems.length > 0 ? "text-red-700" : ""}`}>{diffItems.length}</p>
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
                  <TableHead className="hidden sm:table-cell sticky top-0 z-10 bg-white border-b w-12">No</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b">SKU</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b">Nama Produk</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b text-right whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort("system")} className="inline-flex items-center gap-1 hover:text-foreground">
                      Stok Sistem {sortIcon("system")}
                    </button>
                  </TableHead>
                  <TableHead className="sticky top-0 z-10 bg-white border-b text-right w-24 sm:w-28">
                    <button type="button" onClick={() => toggleSort("physical")} className="inline-flex items-center gap-1 hover:text-foreground">
                      Stok Fisik {sortIcon("physical")}
                    </button>
                  </TableHead>
                  <TableHead className="hidden md:table-cell sticky top-0 z-10 bg-white border-b text-right">
                    <button type="button" onClick={() => toggleSort("selisih")} className="inline-flex items-center gap-1 hover:text-foreground">
                      Selisih (Rp) {sortIcon("selisih")}
                    </button>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedItems.map((item, idx) => {
                  const localVal = localQtys[item.id] ?? "";
                  const physQty = localVal !== "" ? parseInt(localVal) : null;
                  const diff = physQty !== null ? physQty - item.systemQty : null;
                  const hasDiff = diff !== null && diff !== 0;

                  return (
                    <TableRow key={item.id} className={hasDiff ? "bg-amber-50/50" : ""}>
                      <TableCell className="hidden sm:table-cell text-xs text-muted-foreground">{idx + 1}</TableCell>
                      <TableCell className="font-mono text-xs text-primary whitespace-nowrap">{item.product.sku}</TableCell>
                      <TableCell className="text-sm">{item.product.name}</TableCell>
                      <TableCell className="text-right font-medium">{item.systemQty}</TableCell>
                      <TableCell className="text-right">
                        {isDraft ? (
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            value={localVal}
                            onChange={(e) => setLocalQtys((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            placeholder="-"
                            className={`w-20 h-8 text-right text-sm rounded border px-2 ml-auto block ${hasDiff ? "border-amber-400 bg-amber-50 font-semibold" : localVal !== "" ? "border-green-400 bg-green-50" : "border-input"}`}
                          />
                        ) : (
                          <span className="font-medium">{item.physicalQty ?? "-"}</span>
                        )}
                        {/* Selisih inline (mobile only; kolom Selisih disembunyikan di < md) */}
                        {diff !== null && diff !== 0 && (
                          <span className={`md:hidden block text-right text-[10px] font-semibold mt-0.5 ${diff < 0 ? "text-red-600" : "text-amber-600"}`}>
                            selisih {diff > 0 ? "+" : "-"}Rp {formatRp(Math.abs(diff * item.hpp))}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-right">
                        {diff !== null ? (
                          <span className={`font-semibold ${diff < 0 ? "text-red-600" : diff > 0 ? "text-amber-600" : "text-green-600"}`}>
                            {diff === 0 ? "Rp 0" : (diff > 0 ? "+" : "-") + "Rp " + formatRp(Math.abs(diff * item.hpp))}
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

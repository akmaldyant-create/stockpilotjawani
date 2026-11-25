"use client";

import { useState, useEffect, use, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ArrowLeft, Printer, ChevronUp, ChevronDown, ChevronsUpDown } from "lucide-react";
import { toast } from "sonner";
import { useDebounce } from "@/hooks/use-debounce";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { adjustOpnameSummaryForDirty } from "@/lib/opname-pagination";

// CSS lembar opname cetak (A4 multi-halaman). Lihat catatan: header tabel berulang
// tiap halaman, baris tidak terpotong, kotak tulis tinggi untuk diisi tangan.
const OPNAME_PRINT_CSS = `
* { margin:0; padding:0; box-sizing:border-box; }
@page { size:A4 portrait; margin:12mm; }
body { font-family:'Inter',Arial,sans-serif; color:#1a2e1a; font-size:11px; }
.header { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:14px; padding-bottom:10px; border-bottom:2px solid #315fcf; }
.header h1 { font-size:17px; color:#315fcf; } .header .wh { font-size:13px; margin-top:3px; font-weight:600; }
.header .meta { text-align:right; font-size:10px; color:#6b7c6b; line-height:1.5; } .header .meta strong { color:#1a2e1a; font-size:12px; }
table { width:100%; border-collapse:collapse; }
thead { display:table-header-group; }
tr { page-break-inside:avoid; }
th { background:#315fcf; color:#fff; text-align:left; padding:6px 8px; font-size:10px; font-weight:600; border:1px solid #315fcf; }
td { padding:6px 8px; border:1px solid #d4ddd4; font-size:11px; vertical-align:top; word-break:break-word; }
tbody tr:nth-child(even) { background:#f8faf8; }
.sku { font-family:'Courier New',monospace; font-size:10px; color:#315fcf; white-space:nowrap; }
.c-no { width:34px; text-align:center; } .c-sku { width:110px; } .c-sys { width:70px; text-align:right; font-weight:600; }
.c-fis { width:110px; text-align:center; }
.writebox { height:30px; } tbody .writebox { border:1px solid #b8c4b8; background:#fff; }
.sign-area { margin-top:36px; display:flex; justify-content:space-between; page-break-inside:avoid; }
.sign-box { text-align:center; width:200px; } .sign-line { border-top:1px solid #1a2e1a; margin-top:50px; padding-top:4px; font-size:11px; }
.footer { margin-top:20px; padding-top:10px; border-top:1px solid #e2e8e2; display:flex; justify-content:space-between; font-size:9px; color:#9ca39c; }
@media print { body { -webkit-print-color-adjust:exact; print-color-adjust:exact; } th { background:#315fcf !important; color:#fff !important; } }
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
  product: { sku: string; name: string; category: string | null };
}

interface OpnameDetail {
  id: string;
  warehouseId: string;
  date: string;
  status: "DRAFT" | "COMPLETED";
  startedAt: string;
  completedAt: string | null;
  correctionUsedAt: string | null;
  correctionUsedBy: string | null;
  canCorrectOnce: boolean;
  note: string | null;
  warehouse: { name: string };
  items: OpnameItem[];
  pagination?: { page: number; limit: number; total: number; totalPages: number };
  summary?: { totalItems: number; filledCount: number; missingCount: number; diffCount: number };
}

export default function StockOpnameDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [opname, setOpname] = useState<OpnameDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [dirtyQtys, setDirtyQtys] = useState<Record<string, string>>({});
  const [originalQtys, setOriginalQtys] = useState<Record<string, string>>({});
  const [itemMeta, setItemMeta] = useState<Record<string, { systemQty: number; difference: number | null }>>({});
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [correcting, setCorrecting] = useState(false);

  type SortKey = "sku" | "system" | "physical" | "difference";
  const [sortKey, setSortKey] = useState<SortKey>("sku");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const query = new URLSearchParams({
        page: String(page),
        limit: "50",
        sortKey,
        sortDir,
      });
      if (debouncedSearch) query.set("search", debouncedSearch);
      const res = await fetch(`/api/opname/${id}?${query}`, { cache: "no-store" });
      let data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Gagal memuat Stock Opname");

      // Kontrak koreksi satu kali sengaja tetap full-set untuk endpoint khusus tersebut.
      if (data.canCorrectOnce) {
        const legacyRes = await fetch(`/api/opname/${id}`, { cache: "no-store" });
        data = await legacyRes.json();
        if (!legacyRes.ok) throw new Error(data.error ?? "Gagal memuat data koreksi");
      }
      setOpname(data);
      if (data.pagination?.page && data.pagination.page !== page) setPage(data.pagination.page);

      const originals: Record<string, string> = {};
      const metadata: Record<string, { systemQty: number; difference: number | null }> = {};
      for (const item of data.items ?? []) {
        originals[item.id] = item.physicalQty === null ? "" : String(item.physicalQty);
        metadata[item.id] = { systemQty: item.systemQty, difference: item.difference };
      }
      setOriginalQtys((previous) => ({ ...previous, ...originals }));
      setItemMeta((previous) => ({ ...previous, ...metadata }));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Gagal memuat Stock Opname");
    } finally {
      setLoading(false);
    }
  }, [id, page, debouncedSearch, sortKey, sortDir]);

  useEffect(() => { fetchData(); }, [fetchData]);

  function toggleSort(key: SortKey) {
    setPage(1);
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const sortedItems = opname?.items ?? [];
  const baseSummary = opname?.summary ?? {
    totalItems: opname?.items.length ?? 0,
    filledCount: opname?.items.filter((item) => item.physicalQty !== null).length ?? 0,
    missingCount: opname?.items.filter((item) => item.physicalQty === null).length ?? 0,
    diffCount: opname?.items.filter((item) => item.difference !== null && item.difference !== 0).length ?? 0,
  };
  const adjustedSummary = adjustOpnameSummaryForDirty(baseSummary, dirtyQtys, originalQtys, itemMeta);

  const sortIcon = (key: SortKey) =>
    sortKey !== key ? (
      <ChevronsUpDown className="h-3 w-3 opacity-40" />
    ) : sortDir === "asc" ? (
      <ChevronUp className="h-3 w-3" />
    ) : (
      <ChevronDown className="h-3 w-3" />
    );

  function buildSubmittedItems() {
    if (!opname) return [];
    return opname.items.map((item) => {
      const qty = dirtyQtys[item.id] ?? originalQtys[item.id] ?? "";
      return {
        id: item.id,
        physicalQty: qty !== "" ? parseInt(qty) : null,
      };
    });
  }

  async function saveDirty(showToast = true) {
    const entries = Object.entries(dirtyQtys);
    if (entries.length === 0) {
      if (showToast) toast.success("Tidak ada perubahan baru");
      return true;
    }
    if (entries.some(([, value]) => value !== "" && !/^\d+$/.test(value))) {
      toast.error("Stok fisik harus berupa bilangan bulat minimal 0");
      return false;
    }
    setSaving(true);
    try {
      const items = entries.map(([itemId, qty]) => ({
        id: itemId,
        physicalQty: qty === "" ? null : Number.parseInt(qty, 10),
      }));
      const res = await fetch(`/api/opname/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Gagal menyimpan");
      setDirtyQtys((current) => {
        const next = { ...current };
        for (const [itemId, submittedValue] of entries) {
          if (next[itemId] === submittedValue) delete next[itemId];
        }
        return next;
      });
      if (showToast) toast.success(`${data.savedCount} perubahan tersimpan`);
      await fetchData();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menyimpan");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleSave() {
    await saveDirty(true);
  }

  // Cetak lembar opname (semua SKU) untuk diisi tangan keliling gudang.
  // Stok Sistem tercetak sebagai pembanding; kolom Stok Fisik dikosongkan untuk diisi tangan.
  // Selisih sengaja tidak dicetak — dihitung otomatis oleh app saat staff input stok fisik.
  async function printOpnameSheet() {
    if (!opname) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) { toast.error("Popup diblokir — izinkan popup untuk mencetak"); return; }
    printWindow.document.write("<p style=\"font-family:sans-serif;padding:24px\">Menyiapkan lembar Stock Opname…</p>");
    const response = await fetch(`/api/opname/${id}?view=print`, { cache: "no-store" });
    const printData = await response.json().catch(() => ({}));
    if (!response.ok) { printWindow.close(); toast.error(printData.error ?? "Gagal mengambil data cetak"); return; }
    const rows = printData.items as OpnameItem[];
    if (rows.length === 0) { printWindow.close(); toast.error("Tidak ada produk untuk dicetak"); return; }

    const wh = escHtml(printData.warehouse.name);
    const tgl = new Date(printData.date).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
    const cetak = new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

    const bodyRows = rows.map((it, i) => `<tr>
      <td class="c-no">${i + 1}</td>
      <td class="sku">${escHtml(it.product.sku)}</td>
      <td>${escHtml(it.product.name)}</td>
      <td class="c-sys">${it.systemQty}</td>
      <td class="writebox c-fis"></td>
    </tr>`).join("");

    printWindow.document.open();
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
<div class="footer"><span>Stokin — stokin.bosbot.id</span><span>Lembar Stock Opname ${wh} | ${tgl}</span></div>
<script>window.onload = function () { window.print(); }</script>
</body></html>`);
    printWindow.document.close();
  }

  async function handleComplete() {
    if (!opname) return;
    const missingCount = adjustedSummary.missingCount;
    if (missingCount > 0) {
      toast.error(`${missingCount} produk belum diisi. Lengkapi semuanya sebelum menyelesaikan SO.`);
      return;
    }
    if (!confirm("Selesaikan SO? Seluruh stok fisik akan disimpan dan selisihnya menyesuaikan stok sistem. Tindakan ini tidak bisa dibatalkan.")) return;
    if (!confirm("KONFIRMASI ULANG: Yakin selesaikan SO sekarang?")) return;
    setCompleting(true);
    try {
      if (!(await saveDirty(false))) {
        setCompleting(false);
        return;
      }
      const res = await fetch(`/api/opname/${id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useSaved: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(data.message);
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyelesaikan SO");
    }
    setCompleting(false);
  }

  async function handleCorrectOnce() {
    if (!opname?.canCorrectOnce) return;
    const missingCount = opname.items.filter((item) => (dirtyQtys[item.id] ?? originalQtys[item.id] ?? "") === "").length;
    if (missingCount > 0) {
      toast.error(`${missingCount} produk belum diisi. Lengkapi semuanya sebelum mengunci koreksi.`);
      return;
    }
    if (!confirm("Simpan koreksi satu kali ini? Setelah berhasil, SO langsung dikunci permanen dan tidak bisa diedit lagi.")) return;
    if (!confirm("KONFIRMASI TERAKHIR: Semua stok fisik sudah benar dan SO boleh dikunci permanen?")) return;

    setCorrecting(true);
    try {
      const res = await fetch(`/api/opname/${id}/correct-once`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: buildSubmittedItems() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(data.message);
      await fetchData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menyimpan koreksi");
    }
    setCorrecting(false);
  }

  if (loading && !opname) return <div className="text-muted-foreground py-8 text-center">Memuat data...</div>;
  if (loadError && !opname) return <div className="py-8 text-center"><p className="text-danger">{loadError}</p><Button variant="outline" className="mt-3" onClick={() => void fetchData()}>Coba lagi</Button></div>;
  if (!opname) return <div className="text-destructive">SO tidak ditemukan</div>;

  const totalItems = adjustedSummary.totalItems;
  const filledCount = adjustedSummary.filledCount;
  const missingCount = adjustedSummary.missingCount;
  const diffCount = adjustedSummary.diffCount;
  const isDraft = opname.status === "DRAFT";
  const canCorrectOnce = opname.canCorrectOnce;
  const isEditable = isDraft || canCorrectOnce;

  return (
    <div className="space-y-5">
      {loadError && (
        <Card className="border-danger/40 bg-danger-muted/40">
          <CardContent className="flex items-center justify-between gap-3 py-3">
            <p className="text-sm text-danger">{loadError}</p>
            <Button variant="outline" size="sm" onClick={() => void fetchData()}>Coba lagi</Button>
          </CardContent>
        </Card>
      )}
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
              {isDraft ? <Badge className="bg-warning-muted text-warning border-warning-border">Draft</Badge> : <Badge className="bg-success-muted text-success border-success-border">Selesai</Badge>}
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
              <Button onClick={handleComplete} disabled={completing || missingCount > 0} className="flex-1 md:flex-none bg-success-solid text-white hover:bg-success-solid/85">
                {completing ? "Menyelesaikan..." : "Selesaikan SO"}
              </Button>
            </>
          )}
          {canCorrectOnce && (
            <Button onClick={handleCorrectOnce} disabled={correcting || missingCount > 0} className="flex-1 md:flex-none bg-warning-solid text-white hover:bg-warning-solid/85">
              {correcting ? "Menyimpan & Mengunci..." : "Simpan Koreksi & Kunci Permanen"}
            </Button>
          )}
        </div>
      </div>

      {canCorrectOnce && (
        <Card className="border-warning-border bg-warning-muted/60">
          <CardContent className="py-4">
            <p className="text-sm font-semibold text-warning">Koreksi satu kali aktif khusus SO ini</p>
            <p className="text-xs text-muted-foreground mt-1">
              Lengkapi seluruh stok fisik yang belum tercatat. Setelah tombol koreksi berhasil, SO langsung terkunci permanen dan tombol edit hilang.
            </p>
          </CardContent>
        </Card>
      )}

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
            {isEditable && (
              <>
                <div className="w-full bg-muted rounded-full h-2 mt-2">
                  <div className="bg-primary h-2 rounded-full transition-[width]" style={{ width: `${totalItems > 0 ? (filledCount / totalItems) * 100 : 0}%` }} />
                </div>
                <p className={`text-[11px] mt-1.5 ${missingCount > 0 ? "text-warning" : "text-success"}`}>
                  {missingCount > 0 ? `${missingCount} produk masih wajib diisi` : "Semua produk sudah terisi"}
                </p>
              </>
            )}
            {!isEditable && filledCount < totalItems && (
              <p className="text-[11px] text-danger mt-1">{missingCount} produk tidak memiliki catatan stok fisik</p>
            )}
          </CardContent>
        </Card>
        <Card className={`${diffCount > 0 ? "border-danger-border bg-danger-muted/50" : "border-border/60"}`}>
          <CardContent className="pt-5 pb-4">
            <p className={`text-xs ${diffCount > 0 ? "text-danger" : "text-muted-foreground"}`}>Produk Berselisih</p>
            <p className={`text-[22px] font-semibold tracking-tight mt-1 ${diffCount > 0 ? "text-danger" : ""}`}>{diffCount}</p>
          </CardContent>
        </Card>
      </div>

      {/* Search */}
      <SearchInput size="default" containerClassName="max-w-sm" aria-label="Cari SKU atau nama produk" placeholder="Cari SKU atau nama" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} onClear={() => { setSearch(""); setPage(1); }} />

      {/* Table */}
      <Card className="border-border/60 overflow-hidden py-0">
        <CardContent className="p-0">
          <div className="max-h-[600px] overflow-auto">
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="hidden sm:table-cell sticky top-0 z-10 bg-muted border-b w-12">No</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b">SKU</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b">Nama Produk</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b text-right whitespace-nowrap">
                    <button type="button" onClick={() => toggleSort("system")} className="inline-flex items-center gap-1 hover:text-foreground">
                      Stok Sistem {sortIcon("system")}
                    </button>
                  </TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted border-b text-right w-24 sm:w-28">
                    <button type="button" onClick={() => toggleSort("physical")} className="inline-flex items-center gap-1 hover:text-foreground">
                      Stok Fisik {sortIcon("physical")}
                    </button>
                  </TableHead>
                  <TableHead className="hidden md:table-cell sticky top-0 z-10 bg-muted border-b text-right">
                    <button type="button" onClick={() => toggleSort("difference")} className="inline-flex items-center gap-1 hover:text-foreground">
                      Selisih {sortIcon("difference")}
                    </button>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedItems.map((item, idx) => {
                  const localVal = dirtyQtys[item.id] ?? originalQtys[item.id] ?? (item.physicalQty === null ? "" : String(item.physicalQty));
                  const physQty = localVal !== "" ? parseInt(localVal) : null;
                  const diff = physQty !== null ? physQty - item.systemQty : null;
                  const hasDiff = diff !== null && diff !== 0;

                  return (
                    <TableRow key={item.id} className={hasDiff ? "bg-warning-muted/50" : ""}>
                      <TableCell className="hidden sm:table-cell text-xs text-muted-foreground">{((opname.pagination?.page ?? 1) - 1) * (opname.pagination?.limit ?? 50) + idx + 1}</TableCell>
                      <TableCell className="font-mono text-xs text-primary whitespace-nowrap">{item.product.sku}</TableCell>
                      <TableCell className="text-sm">{item.product.name}</TableCell>
                      <TableCell className="text-right font-mono font-medium tabular-nums">{item.systemQty}</TableCell>
                      <TableCell className="text-right">
                        {isEditable ? (
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            value={localVal}
                            onChange={(e) => setDirtyQtys((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            placeholder="-"
                            className={`w-20 h-8 text-right font-mono tabular-nums text-sm rounded border px-2 ml-auto block ${hasDiff ? "border-warning bg-warning-muted font-semibold" : localVal !== "" ? "border-success bg-success-muted" : "border-input"}`}
                          />
                        ) : (
                          <span className="font-mono font-medium tabular-nums">{item.physicalQty ?? "-"}</span>
                        )}
                        {/* Selisih inline (mobile only; kolom Selisih disembunyikan di < md) */}
                        {diff !== null && diff !== 0 && (
                          <span className={`md:hidden block text-right font-mono tabular-nums text-[10px] font-semibold mt-0.5 ${diff < 0 ? "text-danger" : "text-warning"}`}>
                            selisih {(diff > 0 ? "+" : "") + diff}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-right font-mono tabular-nums">
                        {diff !== null ? (
                          <span className={`font-semibold ${diff < 0 ? "text-danger" : diff > 0 ? "text-warning" : "text-success"}`}>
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
          {opname.pagination && (
            <PaginationControls
              page={opname.pagination.page}
              totalPages={opname.pagination.totalPages}
              total={opname.pagination.total}
              limit={opname.pagination.limit}
              itemLabel="produk"
              disabled={loading}
              onPageChange={setPage}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

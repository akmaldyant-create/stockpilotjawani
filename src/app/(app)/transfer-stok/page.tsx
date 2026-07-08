"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ArrowLeftRight, Plus, X, Trash2, PackageCheck, Search } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@/lib/format";

type Warehouse = { id: string; name: string };

type TransferItem = {
  id: string;
  productId: string;
  sentQty: number;
  receivedQty: number | null;
  product: { id: string; sku: string; name: string };
};

type Transfer = {
  id: string;
  transferNo: string;
  status: "IN_TRANSIT" | "RECEIVED" | "CANCELLED";
  note: string | null;
  fromWarehouse: { id: string; name: string };
  toWarehouse: { id: string; name: string };
  createdBy: { name: string } | null;
  receivedBy: { name: string } | null;
  createdAt: string;
  receivedAt: string | null;
  items: TransferItem[];
};

type InventoryRow = {
  id: string;
  quantity: number;
  product: { id: string; sku: string; name: string };
};

type DraftItem = { productId: string; sku: string; name: string; stock: number; qty: number };

// Apakah transfer punya selisih (qty diterima ≠ qty dikirim di salah satu barang).
function hasDiscrepancy(t: Transfer): boolean {
  return t.items.some((it) => it.receivedQty != null && it.receivedQty !== it.sentQty);
}

export default function TransferStokPage() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const myWarehouseId = session?.user?.warehouseId ?? null;
  const isOwner = role === "OWNER";
  const isStaff = role === "WAREHOUSE_STAFF";

  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);

  // Create dialog state
  const [showCreate, setShowCreate] = useState(false);
  const [fromWh, setFromWh] = useState("");
  const [toWh, setToWh] = useState("");
  const [note, setNote] = useState("");
  const [sourceStock, setSourceStock] = useState<InventoryRow[]>([]);
  const [loadingStock, setLoadingStock] = useState(false);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [creating, setCreating] = useState(false);

  // Receive dialog state
  const [receiveTarget, setReceiveTarget] = useState<Transfer | null>(null);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, string>>({});
  const [receiving, setReceiving] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const [tRes, whRes] = await Promise.all([
      fetch("/api/stock-transfers"),
      fetch("/api/warehouses?all=1"),
    ]);
    const tData = await tRes.json();
    const whData = await whRes.json();
    if (Array.isArray(tData?.data)) setTransfers(tData.data);
    if (Array.isArray(whData)) setWarehouses(whData);
    setLoading(false);
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Load stok gudang asal tiap kali gudang asal berubah (buat pemilih barang).
  useEffect(() => {
    if (!fromWh) { setSourceStock([]); return; }
    let cancelled = false;
    setLoadingStock(true);
    fetch(`/api/inventory?warehouseId=${fromWh}`)
      .then((r) => r.json())
      .then((rows) => { if (!cancelled) setSourceStock(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (!cancelled) setSourceStock([]); })
      .finally(() => { if (!cancelled) setLoadingStock(false); });
    return () => { cancelled = true; };
  }, [fromWh]);

  function openCreate() {
    // STAFF: gudang asal dikunci ke gudangnya sendiri.
    setFromWh(isStaff && myWarehouseId ? myWarehouseId : "");
    setToWh("");
    setNote("");
    setDraftItems([]);
    setProductSearch("");
    setShowCreate(true);
  }

  function changeFrom(id: string) {
    setFromWh(id);
    setDraftItems([]); // ganti gudang asal → reset barang (konteks stok beda)
    if (id === toWh) setToWh("");
  }

  const addedIds = useMemo(() => new Set(draftItems.map((d) => d.productId)), [draftItems]);
  const stockMatches = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return sourceStock
      .filter((r) => !addedIds.has(r.product.id) && r.quantity > 0)
      .filter((r) => !q || r.product.sku.toLowerCase().includes(q) || r.product.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [sourceStock, productSearch, addedIds]);

  function addProduct(r: InventoryRow) {
    setDraftItems((prev) => [
      ...prev,
      { productId: r.product.id, sku: r.product.sku, name: r.product.name, stock: r.quantity, qty: 1 },
    ]);
    setProductSearch("");
  }

  function setQty(productId: string, qty: number) {
    setDraftItems((prev) => prev.map((d) => (d.productId === productId ? { ...d, qty } : d)));
  }

  function removeItem(productId: string) {
    setDraftItems((prev) => prev.filter((d) => d.productId !== productId));
  }

  async function handleCreate() {
    if (!fromWh || !toWh) { toast.error("Pilih gudang asal & tujuan"); return; }
    if (fromWh === toWh) { toast.error("Gudang asal & tujuan tidak boleh sama"); return; }
    if (draftItems.length === 0) { toast.error("Tambahkan minimal 1 barang"); return; }
    for (const d of draftItems) {
      if (!(d.qty > 0)) { toast.error(`Qty ${d.sku} harus lebih dari 0`); return; }
      if (d.qty > d.stock) { toast.error(`Qty ${d.sku} melebihi stok (${d.stock})`); return; }
    }
    setCreating(true);
    try {
      const res = await fetch("/api/stock-transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromWarehouseId: fromWh,
          toWarehouseId: toWh,
          note: note.trim() || undefined,
          items: draftItems.map((d) => ({ productId: d.productId, qty: d.qty })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal membuat transfer");
      toast.success(`Transfer ${data.transferNo ?? ""} dikirim`);
      setShowCreate(false);
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membuat transfer");
    }
    setCreating(false);
  }

  function openReceive(t: Transfer) {
    setReceiveTarget(t);
    const init: Record<string, string> = {};
    for (const it of t.items) init[it.id] = String(it.sentQty); // default: terima utuh
    setReceiveQtys(init);
  }

  async function handleReceive() {
    if (!receiveTarget) return;
    for (const it of receiveTarget.items) {
      const v = parseInt(receiveQtys[it.id] ?? "");
      if (isNaN(v) || v < 0) { toast.error(`Qty diterima ${it.product.sku} tidak valid`); return; }
    }
    setReceiving(true);
    try {
      const res = await fetch(`/api/stock-transfers/${receiveTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "receive",
          receivedItems: receiveTarget.items.map((it) => ({
            id: it.id,
            receivedQty: parseInt(receiveQtys[it.id] ?? String(it.sentQty)),
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menerima transfer");
      const selisih = hasDiscrepancy(data);
      toast.success(selisih ? "Diterima — ada selisih, cek riwayat" : "Transfer diterima");
      setReceiveTarget(null);
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menerima transfer");
    }
    setReceiving(false);
  }

  async function handleCancel(t: Transfer) {
    if (!confirm(`Batalkan transfer ${t.transferNo}? Stok akan dikembalikan ke ${t.fromWarehouse.name}.`)) return;
    setBusyId(t.id);
    try {
      const res = await fetch(`/api/stock-transfers/${t.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal membatalkan");
      toast.success("Transfer dibatalkan, stok dikembalikan");
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membatalkan");
    }
    setBusyId(null);
  }

  async function handleDelete(t: Transfer) {
    if (!confirm(`Hapus permanen transfer ${t.transferNo}?`)) return;
    setBusyId(t.id);
    try {
      const res = await fetch(`/api/stock-transfers/${t.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menghapus");
      toast.success("Transfer dihapus");
      fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus");
    }
    setBusyId(null);
  }

  const canReceive = (t: Transfer) => isOwner || (isStaff && myWarehouseId === t.toWarehouse.id);
  const canCancel = (t: Transfer) => isOwner || (isStaff && myWarehouseId === t.fromWarehouse.id);

  const inTransit = transfers.filter((t) => t.status === "IN_TRANSIT").length;
  const receivedCount = transfers.filter((t) => t.status === "RECEIVED").length;
  const discrepancyCount = transfers.filter((t) => t.status === "RECEIVED" && hasDiscrepancy(t)).length;

  const toOptions = warehouses.filter((w) => w.id !== fromWh);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-lg md:text-[22px] font-semibold tracking-tight">Transfer Stok</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5">
            Pindah stok antar gudang. Tidak memengaruhi HPP &amp; tidak masuk Mutasi Stok — hanya pindah lokasi.
          </p>
        </div>
        <Button onClick={openCreate} className="shrink-0">
          <Plus className="h-4 w-4 mr-1.5" />
          Buat Transfer
        </Button>
      </div>

      {/* Summary */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3">
        <Card className={inTransit > 0 ? "border-info-border bg-info-muted/40" : "border-border/60"}>
          <CardContent className="py-3 px-3.5">
            <p className={`text-xs ${inTransit > 0 ? "text-info" : "text-muted-foreground"}`}>Dalam Perjalanan</p>
            <p className={`text-[22px] font-semibold font-mono tracking-tight mt-1 ${inTransit > 0 ? "text-info" : ""}`}>{inTransit}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="py-3 px-3.5">
            <p className="text-xs text-muted-foreground">Diterima</p>
            <p className="text-[22px] font-semibold font-mono tracking-tight mt-1 text-success">{receivedCount}</p>
          </CardContent>
        </Card>
        <Card className={discrepancyCount > 0 ? "border-orange-border bg-orange-muted/40" : "border-border/60"}>
          <CardContent className="py-3 px-3.5">
            <p className={`text-xs ${discrepancyCount > 0 ? "text-orange" : "text-muted-foreground"}`}>Ada Selisih</p>
            <p className={`text-[22px] font-semibold font-mono tracking-tight mt-1 ${discrepancyCount > 0 ? "text-orange" : ""}`}>{discrepancyCount}</p>
          </CardContent>
        </Card>
      </div>

      {/* Table */}
      {loading ? (
        <div className="text-muted-foreground py-8 text-center">Memuat data...</div>
      ) : transfers.length === 0 ? (
        <Card className="border-border/60">
          <CardContent className="py-12 text-center">
            <ArrowLeftRight className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <p className="font-medium">Belum ada transfer stok</p>
            <p className="text-sm text-muted-foreground mt-1">Klik &quot;Buat Transfer&quot; untuk memindahkan stok antar gudang</p>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-border/60 overflow-hidden py-0">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">No. Transfer</TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">Tanggal</TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">Rute</TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-wider">Barang</TableHead>
                    <TableHead className="text-[10px] font-bold uppercase tracking-wider">Status</TableHead>
                    <TableHead className="text-right text-[10px] font-bold uppercase tracking-wider">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transfers.map((t) => {
                    const selisih = t.status === "RECEIVED" && hasDiscrepancy(t);
                    const totalSent = t.items.reduce((s, it) => s + it.sentQty, 0);
                    return (
                      <TableRow key={t.id} className="hover:bg-muted/30 align-top">
                        <TableCell className="font-mono text-[12px] whitespace-nowrap">{t.transferNo}</TableCell>
                        <TableCell className="text-[12px] whitespace-nowrap">{formatDate(t.createdAt)}</TableCell>
                        <TableCell className="text-[12px] whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            <Badge variant="neutral">{t.fromWarehouse.name}</Badge>
                            <ArrowLeftRight className="h-3 w-3 text-muted-foreground" />
                            <Badge variant="secondary">{t.toWarehouse.name}</Badge>
                          </span>
                        </TableCell>
                        <TableCell className="text-[12px] min-w-[180px]">
                          <div className="space-y-0.5">
                            {t.items.map((it) => (
                              <div key={it.id} className="flex items-baseline gap-1.5">
                                <span className="font-mono text-[11px] text-muted-foreground">{it.product.sku}</span>
                                <span className="truncate max-w-[160px]">{it.product.name}</span>
                                <span className="font-mono text-[11px] shrink-0">
                                  {it.receivedQty != null && it.receivedQty !== it.sentQty ? (
                                    <span className="text-orange">{it.receivedQty}/{it.sentQty}</span>
                                  ) : (
                                    <>×{it.sentQty}</>
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            {t.status === "IN_TRANSIT" && <Badge variant="info">Dalam Perjalanan</Badge>}
                            {t.status === "RECEIVED" && <Badge variant="success">Diterima</Badge>}
                            {t.status === "CANCELLED" && <Badge variant="neutral">Dibatalkan</Badge>}
                            {selisih && <Badge variant="orange">Selisih</Badge>}
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {t.status === "IN_TRANSIT" && (
                            <div className="inline-flex gap-1.5">
                              {canReceive(t) && (
                                <Button size="sm" className="h-7" disabled={busyId === t.id} onClick={() => openReceive(t)}>
                                  <PackageCheck className="h-3.5 w-3.5 mr-1" />
                                  Terima
                                </Button>
                              )}
                              {canCancel(t) && (
                                <Button size="sm" variant="outline" className="h-7" disabled={busyId === t.id} onClick={() => handleCancel(t)}>
                                  Batalkan
                                </Button>
                              )}
                            </div>
                          )}
                          {t.status === "CANCELLED" && isOwner && (
                            <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-destructive" disabled={busyId === t.id} onClick={() => handleDelete(t)} aria-label="Hapus transfer">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {t.status === "RECEIVED" && (
                            <span className="text-[11px] text-muted-foreground">{formatDate(t.receivedAt)}</span>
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
      )}

      {/* Create dialog */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShowCreate(false)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">Buat Transfer Stok</h3>
            <div className="space-y-4">
              {/* Gudang asal & tujuan */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Dari Gudang *</label>
                  <select
                    className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm disabled:opacity-60"
                    value={fromWh}
                    disabled={isStaff}
                    onChange={(e) => changeFrom(e.target.value)}
                  >
                    <option value="">Pilih gudang</option>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Ke Gudang *</label>
                  <select
                    className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                    value={toWh}
                    onChange={(e) => setToWh(e.target.value)}
                  >
                    <option value="">Pilih gudang</option>
                    {toOptions.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
              </div>

              {/* Pemilih barang */}
              <div>
                <label className="text-xs font-medium text-muted-foreground">Barang *</label>
                {!fromWh ? (
                  <p className="text-[12px] text-muted-foreground mt-1">Pilih gudang asal dulu untuk melihat stok.</p>
                ) : (
                  <div className="mt-1 relative">
                    <div className="relative">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                      <input
                        className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm"
                        placeholder={loadingStock ? "Memuat stok..." : "Cari SKU / nama barang..."}
                        value={productSearch}
                        onChange={(e) => setProductSearch(e.target.value)}
                      />
                    </div>
                    {productSearch && stockMatches.length > 0 && (
                      <div className="absolute z-10 mt-1 w-full rounded-lg border border-border bg-card shadow-lg max-h-52 overflow-y-auto">
                        {stockMatches.map((r) => (
                          <button
                            key={r.product.id}
                            type="button"
                            className="w-full text-left px-3 py-2 hover:bg-muted/60 flex items-center justify-between gap-2"
                            onClick={() => addProduct(r)}
                          >
                            <span className="min-w-0">
                              <span className="font-mono text-[11px] text-muted-foreground mr-1.5">{r.product.sku}</span>
                              <span className="text-[13px]">{r.product.name}</span>
                            </span>
                            <span className="text-[11px] font-mono text-muted-foreground shrink-0">stok {r.quantity}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {productSearch && !loadingStock && stockMatches.length === 0 && (
                      <p className="text-[12px] text-muted-foreground mt-1">Tidak ada barang cocok (atau stok 0 / sudah ditambahkan).</p>
                    )}
                  </div>
                )}
              </div>

              {/* Daftar barang yang dipilih */}
              {draftItems.length > 0 && (
                <div className="rounded-lg border border-border divide-y">
                  {draftItems.map((d) => (
                    <div key={d.productId} className="flex items-center gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] truncate">{d.name}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">{d.sku} · stok {d.stock}</div>
                      </div>
                      <input
                        type="number"
                        min={1}
                        max={d.stock}
                        className="h-9 w-20 rounded-lg border border-input bg-background px-2 text-sm text-right font-mono"
                        value={d.qty}
                        onChange={(e) => setQty(d.productId, parseInt(e.target.value) || 0)}
                      />
                      <button type="button" className="text-muted-foreground hover:text-destructive p-1" onClick={() => removeItem(d.productId)} aria-label="Hapus barang">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Catatan */}
              <div>
                <label className="text-xs font-medium text-muted-foreground">Catatan (opsional)</label>
                <input
                  className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  placeholder="mis. dikirim via ekspedisi X"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>

              <div className="flex gap-2 pt-1">
                <Button onClick={handleCreate} disabled={creating || !fromWh || !toWh || draftItems.length === 0} className="flex-1">
                  {creating ? "Mengirim..." : "Kirim Transfer"}
                </Button>
                <Button variant="outline" onClick={() => setShowCreate(false)}>Batal</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Receive dialog */}
      {receiveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setReceiveTarget(null)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold">Terima Transfer</h3>
            <p className="text-[12px] text-muted-foreground mt-0.5 mb-4">
              {receiveTarget.transferNo} · {receiveTarget.fromWarehouse.name} → {receiveTarget.toWarehouse.name}
            </p>
            <p className="text-[12px] text-muted-foreground mb-3">Isi jumlah <b>aktual</b> yang benar-benar diterima per barang. Kalau beda dengan yang dikirim, selisihnya akan ditandai untuk ditindaklanjuti.</p>
            <div className="rounded-lg border border-border divide-y">
              {receiveTarget.items.map((it) => {
                const rq = parseInt(receiveQtys[it.id] ?? "");
                const beda = !isNaN(rq) && rq !== it.sentQty;
                return (
                  <div key={it.id} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] truncate">{it.product.name}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{it.product.sku} · dikirim {it.sentQty}</div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      className={`h-9 w-20 rounded-lg border bg-background px-2 text-sm text-right font-mono ${beda ? "border-orange-border text-orange" : "border-input"}`}
                      value={receiveQtys[it.id] ?? ""}
                      onChange={(e) => setReceiveQtys((prev) => ({ ...prev, [it.id]: e.target.value }))}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex gap-2 mt-4">
              <Button onClick={handleReceive} disabled={receiving} className="flex-1">
                {receiving ? "Memproses..." : "Konfirmasi Diterima"}
              </Button>
              <Button variant="outline" onClick={() => setReceiveTarget(null)}>Batal</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { evaluatePoOverride } from "@/domains/rop/po-override";
import { formatRp } from "@/lib/format";
import { PoOverrideWarning } from "./po-override-warning";
import { LastSupplierInfo, RopItem, SupplierType, WarehouseOption, extractShopeeUsername } from "./types";

interface BulkBuyDialogProps {
  items: RopItem[];
  presetSupplierId?: string | null;
  lastSuppliers: Record<string, LastSupplierInfo>;
  suppliers: SupplierType[];
  warehouses: WarehouseOption[];
  buyLinksCount: Record<string, number>;
  onBuyLinksCountLoaded: (counts: Record<string, number>) => void;
  onSupplierCreated: (supplier: SupplierType) => void;
  onOpenBuyLinks: (productId: string, productName: string) => void;
  onClose: () => void;
  onSuccess: (poNumber: string, itemCount: number) => void;
}

function detectDefaultSupplier(
  items: RopItem[],
  lastSuppliers: Record<string, LastSupplierInfo>,
  presetSupplierId?: string | null
): string {
  if (presetSupplierId) return presetSupplierId;
  const supplierCount = new Map<string, number>();
  for (const item of items) {
    const last = lastSuppliers[item.productId];
    if (last?.supplierId) {
      supplierCount.set(last.supplierId, (supplierCount.get(last.supplierId) ?? 0) + 1);
    }
  }
  if (supplierCount.size === 0) return "";
  return Array.from(supplierCount.entries()).sort((a, b) => b[1] - a[1])[0][0];
}

export function BulkBuyDialog({
  items,
  presetSupplierId,
  lastSuppliers,
  suppliers,
  warehouses,
  buyLinksCount,
  onBuyLinksCountLoaded,
  onSupplierCreated,
  onOpenBuyLinks,
  onClose,
  onSuccess,
}: BulkBuyDialogProps) {
  const [bulkQtys, setBulkQtys] = useState<Record<string, string>>(
    () => Object.fromEntries(items.map((r) => [r.productId, String(r.orderQty)]))
  );
  const [bulkPrices, setBulkPrices] = useState<Record<string, string>>({});
  const [buyShopeeNo, setBuyShopeeNo] = useState("");
  const [buyInvoice, setBuyInvoice] = useState("");
  const [buySource, setBuySource] = useState("shopee");
  const [buySupplierId, setBuySupplierId] = useState(
    () => detectDefaultSupplier(items, lastSuppliers, presetSupplierId)
  );
  const [buyWarehouseId, setBuyWarehouseId] = useState("");
  const [buyNote, setBuyNote] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideRequester, setOverrideRequester] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [showNewSupplier, setShowNewSupplier] = useState(false);
  const [buySupplierSearch, setBuySupplierSearch] = useState("");
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);

  useEffect(() => {
    let active = true;
    const counts: Record<string, number> = {};
    Promise.all(
      items.map(async (item) => {
        try {
          const res = await fetch(`/api/products/${item.productId}/buy-links`);
          const linksData = await res.json();
          counts[item.productId] = Array.isArray(linksData) ? linksData.length : 0;
        } catch { /* ignore */ }
      })
    ).then(() => {
      if (active) onBuyLinksCountLoaded(counts);
    });
    return () => { active = false; };
  }, [items, onBuyLinksCountLoaded]);

  async function handleCreateSupplier() {
    if (!newSupplierName.trim()) return;
    const shopeeUrl = newSupplierName.includes("shopee") ? newSupplierName : null;
    const name = extractShopeeUsername(newSupplierName) ?? newSupplierName.trim();
    try {
      const res = await fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, shopeeUrl }),
      });
      if (!res.ok) throw new Error();
      const sup: SupplierType = await res.json();
      onSupplierCreated(sup);
      setBuySupplierId(sup.id);
      setNewSupplierName("");
      setShowNewSupplier(false);
      toast.success(`Supplier "${sup.name}" ditambahkan`);
    } catch {
      toast.error("Gagal menambah supplier");
    }
  }

  async function handleBulkBuy() {
    setSubmitting(true);
    try {
      const itemsPayload = items
        .filter((item) => parseInt(bulkQtys[item.productId] || "0") > 0)
        .map((item) => ({
          productId: item.productId,
          quantity: parseInt(bulkQtys[item.productId]),
          buyPrice: parseFloat(bulkPrices[item.productId] || "0") || 0,
        }));

      if (itemsPayload.length === 0) { toast.error("Minimal 1 produk dengan qty > 0"); setSubmitting(false); return; }
      if (itemsPayload.some((i) => !(i.buyPrice > 0))) { toast.error("Harga beli tiap SKU wajib diisi (> 0)"); setSubmitting(false); return; }
      if (buySource === "shopee" && !buyShopeeNo.trim()) { toast.error("No. Pesanan Shopee wajib diisi"); setSubmitting(false); return; }
      if (!(parseFloat(buyInvoice) > 0)) { toast.error("Total invoice wajib diisi (> 0)"); setSubmitting(false); return; }
      if (overrideCheck.isOverride && (overrideReason.trim().length < 5 || overrideRequester.trim().length < 2)) {
        toast.error("PO melebihi saran ROP — wajib isi alasan dan nama peminta");
        setSubmitting(false);
        return;
      }

      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: buySource,
          supplierId: buySupplierId || null,
          warehouseId: buyWarehouseId || null,
          note: buyNote || null,
          shopeeOrderNo: buySource === "shopee" ? buyShopeeNo.trim() : null,
          totalInvoice: parseFloat(buyInvoice) || 0,
          items: itemsPayload,
          overrideMeta: overrideCheck.isOverride
            ? {
                reason: overrideReason.trim(),
                requester: overrideRequester.trim(),
                isManualPo: items.some((i) => i.isManualPick),
              }
            : undefined,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || "Gagal membuat PO");
      }
      const newOrder = await res.json();
      onSuccess(newOrder.poNumber, itemsPayload.length);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Gagal membuat PO");
    }
    setSubmitting(false);
  }

  const flagged = items.filter((i) => i.poPendingQty > 0);
  const activeItems = items.filter((i) => parseInt(bulkQtys[i.productId] || "0") > 0);
  const overrideCheck = evaluatePoOverride(
    items.map((item) => ({
      productId: item.productId,
      sku: item.sku,
      name: item.name,
      requestedQty: parseInt(bulkQtys[item.productId] || "0") || 0,
      suggestedQty: item.suggestedOrderQty ?? item.orderQty,
      pendingOnly: item.pendingOnly,
      smartAvg: item.smartAvg,
      unitPrice: parseFloat(bulkPrices[item.productId] || "0") || 0,
    })),
  );
  const itemsSubtotal = activeItems.reduce(
    (s, i) => s + (parseFloat(bulkPrices[i.productId] || "0") || 0) * (parseInt(bulkQtys[i.productId] || "0") || 0),
    0
  );
  const invoiceNum = parseFloat(buyInvoice) || 0;
  const overrideValid =
    !overrideCheck.isOverride ||
    (overrideReason.trim().length >= 5 && overrideRequester.trim().length >= 2);
  const canSubmit =
    Boolean(buySupplierId) &&
    Boolean(buyWarehouseId) &&
    activeItems.length > 0 &&
    !activeItems.some((i) => !(parseFloat(bulkPrices[i.productId] || "0") > 0)) &&
    (buySource !== "shopee" || Boolean(buyShopeeNo.trim())) &&
    invoiceNum > 0 &&
    overrideValid;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-3xl mx-4 p-6 max-h-[90vh] flex flex-col overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-semibold mb-1">Buat PO Baru</h3>
        <p className="text-sm text-muted-foreground mb-4">{items.length} produk</p>

        {flagged.length > 0 && (
          <div className="mb-4 rounded-lg border border-warning-border bg-warning-muted px-3 py-2 text-sm text-warning">
            <p className="font-semibold">{flagged.length} SKU sudah punya PO menunggu persetujuan</p>
            <p className="mt-0.5 text-warning">{flagged.map((i) => i.sku).join(", ")}</p>
            <p className="mt-0.5 text-xs text-warning">Cek dulu sebelum mengajukan supaya tidak dobel beli.</p>
          </div>
        )}

        <PoOverrideWarning
          evaluation={overrideCheck}
          reason={overrideReason}
          requester={overrideRequester}
          onReasonChange={setOverrideReason}
          onRequesterChange={setOverrideRequester}
        />

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Beli Lewat</Label>
            <Select value={buySource} onValueChange={(v) => setBuySource(v ?? "shopee")}>
              <SelectTrigger className="h-9 w-full">
                <SelectValue>{() => (buySource === "shopee" ? "Shopee" : "WA Langganan")}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="shopee">Shopee</SelectItem>
                <SelectItem value="wa">WA Langganan</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Supplier <span className="text-danger">*</span></Label>
            {showNewSupplier ? (
              <div className="space-y-1.5">
                <Input
                  placeholder="Paste link Shopee atau ketik nama"
                  value={newSupplierName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewSupplierName(extractShopeeUsername(val) ?? val);
                  }}
                  className="h-9 text-sm"
                />
                <div className="flex gap-1">
                  <Button size="sm" onClick={handleCreateSupplier} disabled={!newSupplierName.trim()} className="h-9 px-3">
                    <Check className="h-3.5 w-3.5 mr-1" />Tambah
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setShowNewSupplier(false)} className="h-9 px-2">
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ) : (
              <div className="relative">
                <input
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  placeholder="Ketik nama supplier..."
                  value={buySupplierId ? (suppliers.find((s) => s.id === buySupplierId)?.name ?? "") : buySupplierSearch}
                  onChange={(e) => { setBuySupplierSearch(e.target.value); setBuySupplierId(""); setShowSupplierDropdown(true); }}
                  onFocus={() => setShowSupplierDropdown(true)}
                  onBlur={() => setTimeout(() => setShowSupplierDropdown(false), 200)}
                />
                {showSupplierDropdown && (
                  <div className="absolute z-[60] mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-auto">
                    {suppliers
                      .filter((s) => !buySupplierSearch || s.name.toLowerCase().includes(buySupplierSearch.toLowerCase()))
                      .map((s) => (
                        <button
                          key={s.id}
                          className="w-full text-left px-3 py-2 text-sm hover:bg-muted/50 border-b border-border/20 last:border-0"
                          onClick={() => { setBuySupplierId(s.id); setBuySupplierSearch(""); setShowSupplierDropdown(false); }}
                        >
                          {s.name}
                        </button>
                      ))}
                    <button
                      className="w-full text-left px-3 py-2 text-sm text-primary font-medium hover:bg-primary/5"
                      onClick={() => { setShowNewSupplier(true); setShowSupplierDropdown(false); }}
                    >
                      + Tambah Supplier Baru
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Gudang Tujuan <span className="text-danger">*</span></Label>
            <Select value={buyWarehouseId || "__none__"} onValueChange={(v) => setBuyWarehouseId(!v || v === "__none__" ? "" : v)}>
              <SelectTrigger className="h-9 w-full" aria-label="Gudang Tujuan">
                <SelectValue>{() => warehouses.find((w) => w.id === buyWarehouseId)?.name ?? "Pilih gudang"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {warehouses.map((wh) => <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-2">
          {buySource === "shopee" && (
            <div className="space-y-1.5">
              <Label className="text-xs">No. Pesanan Shopee <span className="text-danger">*</span></Label>
              <Input placeholder="cth. 2506XXXXXXXX" value={buyShopeeNo} onChange={(e) => setBuyShopeeNo(e.target.value)} className="h-9 font-mono text-sm" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">Total Tagihan (Rp) <span className="text-danger">*</span></Label>
            <Input type="number" min={0} placeholder="Total bayar + ongkir" value={buyInvoice} onChange={(e) => setBuyInvoice(e.target.value)} className="h-9 text-right" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Catatan</Label>
            <Input placeholder="Opsional" value={buyNote} onChange={(e) => setBuyNote(e.target.value)} className="h-9" />
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground rounded-md bg-muted/50 px-2.5 py-1.5 mb-4">
          {buySource === "shopee"
            ? "Pesanan sudah dibuat di Shopee. Isi harga per SKU dan total tagihan akhir (termasuk ongkir/diskon). Setelah disetujui, PO otomatis masuk ke Belum Bayar."
            : "Pesanan lewat WA Langganan. Isi harga per SKU dan total tagihan akhir. Setelah disetujui, PO masuk ke Belum Bayar untuk diupload bukti bayar."}
        </p>

        <div className="shrink-0 min-h-[120px] max-h-[260px] overflow-auto border border-border/40 rounded-lg mb-4">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="sticky top-0 z-10 bg-muted border-b">Produk</TableHead>
                <TableHead className="hidden sm:table-cell sticky top-0 z-10 bg-muted border-b text-right">
                  {buyWarehouseId ? `Stok ${warehouses.find((w) => w.id === buyWarehouseId)?.name ?? ""}` : "Stok Total"}
                </TableHead>
                <TableHead className="sticky top-0 z-10 bg-muted border-b text-right w-20">Jumlah</TableHead>
                <TableHead className="sticky top-0 z-10 bg-muted border-b text-right w-24">Harga/pcs <span className="text-danger">*</span></TableHead>
                <TableHead className="hidden sm:table-cell sticky top-0 z-10 bg-muted border-b text-right w-24">Subtotal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => {
                const whName = buyWarehouseId ? warehouses.find((w) => w.id === buyWarehouseId)?.name : null;
                const whStock = whName
                  ? (item.stockByWarehouse?.find((w) => w.warehouseName === whName)?.quantity ?? 0)
                  : item.totalStock;
                return (
                  <TableRow key={item.productId} className="hover:bg-muted/20">
                    <TableCell className="py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button className="text-[13px] leading-tight text-primary hover:underline text-left" onClick={() => onOpenBuyLinks(item.productId, item.name)}>
                          {item.name}
                        </button>
                        {(item.stage === "IKLAN_MATI" || item.reorderEnabled === false || item.pendingOnly) && (
                          <span className="rounded-full bg-warning-muted px-1.5 py-0.5 text-[10px] font-medium text-warning">
                            {(item.stage === "IKLAN_MATI" || item.reorderEnabled === false) ? "Iklan Mati · Tutup antre" : "Tutup antre"}
                          </span>
                        )}
                        {(buyLinksCount[item.productId] ?? 0) >= 1 ? (
                          <span className="text-[10px] bg-success-muted text-success px-1.5 py-0.5 rounded-full">{buyLinksCount[item.productId]} link</span>
                        ) : (
                          <span className="text-[10px] bg-danger-muted text-danger px-1.5 py-0.5 rounded-full">0 link</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-right py-2">
                      {whName ? <span title={`Total: ${item.totalStock}`}>{whStock}</span> : item.totalStock}
                    </TableCell>
                    <TableCell className="text-right py-2">
                      <Input
                        type="number"
                        min={1}
                        value={bulkQtys[item.productId] ?? ""}
                        onChange={(e) => setBulkQtys((p) => ({ ...p, [item.productId]: e.target.value }))}
                        className="h-8 w-20 text-sm text-right ml-auto tabular-nums"
                      />
                      {(() => {
                        const sug = item.suggestedOrderQty ?? item.orderQty;
                        const qty = parseInt(bulkQtys[item.productId] || "0") || 0;
                        const isDeadAd = item.stage === "IKLAN_MATI" || item.reorderEnabled === false || item.pendingOnly;
                        return (
                          <div className={`mt-0.5 font-mono text-[10px] tabular-nums ${qty > sug ? "text-danger font-semibold" : "text-muted-foreground"}`}>
                            Saran: {sug}{isDeadAd && qty > sug ? ` (+${qty - sug} melebihi antre)` : ""}
                          </div>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="text-right py-2">
                      <Input
                        type="number"
                        min={0}
                        placeholder="0"
                        value={bulkPrices[item.productId] ?? ""}
                        onChange={(e) => setBulkPrices((p) => ({ ...p, [item.productId]: e.target.value }))}
                        className="h-8 w-24 text-sm text-right ml-auto"
                      />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-right py-2 font-mono text-xs text-muted-foreground">
                      Rp {formatRp((parseFloat(bulkPrices[item.productId] || "0") || 0) * (parseInt(bulkQtys[item.productId] || "0") || 0))}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {itemsSubtotal > 0 && (
          <div className="flex items-center justify-between gap-3 text-[11.5px] mb-2 rounded-md bg-muted/50 px-2.5 py-1.5">
            <span className="text-muted-foreground">Subtotal item: <span className="font-mono text-foreground">Rp {formatRp(itemsSubtotal)}</span></span>
            {invoiceNum > 0 && Math.abs(invoiceNum - itemsSubtotal) > 0.5 && (
              <span className="text-muted-foreground">Selisih ongkir/diskon: <span className="font-mono text-warning">Rp {formatRp(invoiceNum - itemsSubtotal)}</span></span>
            )}
          </div>
        )}
        {!canSubmit && (
          <p className="text-[11px] text-muted-foreground mb-2">Lengkapi field bertanda <span className="text-danger font-semibold">*</span> dulu.</p>
        )}
        <div className="flex gap-2">
          <Button onClick={handleBulkBuy} disabled={submitting || !canSubmit} className="flex-1">
            {submitting ? "Menyimpan..." : `Ajukan Persetujuan — ${activeItems.length || items.length} SKU`}
          </Button>
          <Button variant="outline" onClick={onClose}>Batal</Button>
        </div>
      </div>
    </div>
  );
}

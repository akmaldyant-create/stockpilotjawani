"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatRp } from "@/lib/format";
import { PurchaseOrder, WarehouseOption, poTotalBuy } from "./types";

interface ReceivePoDialogProps {
  po: PurchaseOrder;
  warehouses: WarehouseOption[];
  onClose: () => void;
  onSuccess: () => void;
}

export function ReceivePoDialog({ po, warehouses, onClose, onSuccess }: ReceivePoDialogProps) {
  const [warehouseId, setWarehouseId] = useState("");
  const [qtys, setQtys] = useState<Record<string, string>>(
    () => Object.fromEntries(po.items.map((i) => [i.id, String(i.quantity)]))
  );
  const [damagedMap, setDamagedMap] = useState<Record<string, string>>(
    () => Object.fromEntries(po.items.map((i) => [i.id, "0"]))
  );
  const [submitting, setSubmitting] = useState(false);

  const lines = po.items.map((item) => {
    const ordered = item.quantity;
    const good = parseInt(qtys[item.id] ?? String(ordered)) || 0;
    const damaged = parseInt(damagedMap[item.id] ?? "0") || 0;
    return { item, ordered, good, damaged, short: ordered - good - damaged };
  });
  const totalOrdered = lines.reduce((s, line) => s + line.ordered, 0);
  const totalGood = lines.reduce((s, line) => s + line.good, 0);
  const totalDamaged = lines.reduce((s, line) => s + line.damaged, 0);
  const totalShort = lines.reduce((s, line) => s + line.short, 0);
  const invalid = lines.some((line) => line.good < 0 || line.damaged < 0 || line.short < 0);

  async function handleReceive() {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "RECEIVED",
          warehouseId: warehouseId || po.warehouseId || null,
          receivedItems: po.items.map((i) => ({
            id: i.id,
            receivedQty: parseInt(qtys[i.id] ?? String(i.quantity)) || 0,
            damagedQty: parseInt(damagedMap[i.id] ?? "0") || 0,
          })),
        }),
      });
      if (!res.ok) throw new Error();
      toast.success(`PO ${po.poNumber} diterima`);
      onSuccess();
    } catch {
      toast.error("Gagal update PO");
    }
    setSubmitting(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-2xl mx-4 p-6 max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-1">Terima Barang</h3>
        <p className="text-sm text-muted-foreground mb-1">PO: <span className="font-mono text-primary">{po.poNumber}</span></p>
        <p className="text-xs text-muted-foreground mb-4">Yang masuk stok hanya kolom bagus. Rusak dan kurang tidak menambah stok.</p>

        {!po.warehouseId && (
          <div className="space-y-1.5 mb-4">
            <Label className="text-xs font-medium">Gudang Tujuan *</Label>
            <Select value={warehouseId || "__none__"} onValueChange={(v) => setWarehouseId(!v || v === "__none__" ? "" : v)}>
              <SelectTrigger className="h-9 w-full" aria-label="Gudang Tujuan">
                <SelectValue>{() => warehouses.find((w) => w.id === warehouseId)?.name ?? "Pilih gudang"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {warehouses.map((wh) => <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        {po.warehouse && (
          <p className="text-sm mb-3">Gudang: <strong>{po.warehouse.name}</strong></p>
        )}

        <div className="flex-1 min-h-0 overflow-auto border border-border/40 rounded-lg mb-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="text-left py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b">SKU</th>
                <th className="text-left py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b">Nama</th>
                <th className="text-right py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b">Pesan</th>
                <th className="text-right py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b w-20">Bagus</th>
                <th className="text-right py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b w-20">Rusak</th>
                <th className="text-right py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b">Kurang</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(({ item, ordered, good, damaged, short }) => {
                const bad = short < 0 || good < 0 || damaged < 0;
                return (
                  <tr key={item.id} className={`border-b ${bad ? "bg-danger-muted" : short > 0 || damaged > 0 ? "bg-warning-muted" : ""}`}>
                    <td className="py-2 px-3 font-mono text-xs text-primary">{item.product.sku}</td>
                    <td className="py-2 px-3">{item.product.name}</td>
                    <td className="py-2 px-3 text-right text-muted-foreground">{ordered}</td>
                    <td className="py-2 px-3 text-right">
                      <input
                        type="number"
                        min={0}
                        max={ordered}
                        value={qtys[item.id] ?? String(ordered)}
                        onChange={(e) => setQtys((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        className="w-16 h-7 text-right text-sm rounded border border-input px-2 ml-auto block"
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      <input
                        type="number"
                        min={0}
                        max={ordered}
                        value={damagedMap[item.id] ?? "0"}
                        onChange={(e) => setDamagedMap((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        className="w-16 h-7 text-right text-sm rounded border border-input px-2 ml-auto block"
                      />
                    </td>
                    <td className={`py-2 px-3 text-right font-mono ${bad ? "text-danger" : short > 0 ? "text-warning" : "text-muted-foreground"}`}>{short}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="text-xs font-semibold border-t">
                <td colSpan={2} className="py-2 px-3 text-right">Total:</td>
                <td className="py-2 px-3 text-right">{totalOrdered}</td>
                <td className="py-2 px-3 text-right text-success">{totalGood}</td>
                <td className="py-2 px-3 text-right">{totalDamaged}</td>
                <td className="py-2 px-3 text-right">{totalShort}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {invalid && (
          <div className="bg-danger-muted border border-danger-border rounded-lg px-3 py-2 mb-3 text-xs text-danger">
            Jumlah bagus + rusak tidak boleh melebihi jumlah pesan.
          </div>
        )}

        <div className="flex gap-2">
          <Button onClick={handleReceive} disabled={submitting || invalid || (!po.warehouseId && !warehouseId)} className="flex-1">
            {submitting ? "Menyimpan..." : `Masukkan ${totalGood} pcs ke stok`}
          </Button>
          <Button variant="outline" onClick={onClose}>Batal</Button>
        </div>
      </div>
    </div>
  );
}

interface OrderDetailsDialogProps {
  po: PurchaseOrder;
  onClose: () => void;
  onSuccess: () => void;
}

export function OrderDetailsDialog({ po, onClose, onSuccess }: OrderDetailsDialogProps) {
  const [shopeeNo, setShopeeNo] = useState(po.shopeeOrderNo ?? "");
  const [prices, setPrices] = useState<Record<string, string>>(
    () => Object.fromEntries(po.items.map((i) => [i.id, i.buyPrice ? String(i.buyPrice) : ""]))
  );
  const [invoice, setInvoice] = useState(po.totalInvoice != null ? String(po.totalInvoice) : "");
  const [links, setLinks] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const found: Record<string, string> = {};
    Promise.all(
      po.items.map(async (it) => {
        try {
          const res = await fetch(`/api/products/${it.productId}/buy-links`);
          const data: { label: string; url: string }[] = await res.json();
          if (Array.isArray(data) && data.length) {
            const pick = data.find((l) => /shopee/i.test(l.url) || /shopee/i.test(l.label)) ?? data[0];
            found[it.productId] = pick.url;
          }
        } catch { /* ignore */ }
      })
    ).then(() => {
      if (active) setLinks(found);
    });
    return () => { active = false; };
  }, [po]);

  const totalHarga = po.items.reduce(
    (s, i) => s + (parseFloat(prices[i.id] || "0") || 0) * i.quantity,
    0
  );

  async function handleSubmit() {
    if (po.source === "shopee" && !shopeeNo.trim()) {
      toast.error("No. Pesanan Shopee wajib diisi");
      return;
    }
    setSubmitting(true);
    try {
      const priceItems = po.items.map((i) => ({ id: i.id, buyPrice: parseFloat(prices[i.id] || "0") || 0 }));
      const res = await fetch(`/api/purchase-orders/${po.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "ORDERED",
          shopeeOrderNo: po.source === "shopee" ? shopeeNo.trim() : null,
          priceItems,
          ...(invoice.trim() !== "" ? { totalInvoice: invoice } : {}),
        }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error); }
      toast.success(`PO ${po.poNumber} diorder — masuk Belum Bayar`);
      onSuccess();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal menyimpan detail order");
    }
    setSubmitting(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-lg mx-4 p-6 max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-1">Lengkapi Detail Pesanan</h3>
        <p className="text-sm text-muted-foreground">PO: <span className="font-mono text-primary">{po.poNumber}</span> · {po.source === "shopee" ? "Shopee" : "WA Langganan"}</p>
        <p className="text-sm text-muted-foreground mb-4">Gudang Tujuan: <span className="font-medium text-foreground">{po.warehouse?.name ?? "-"}</span></p>

        {po.source === "shopee" && (
          <div className="space-y-1.5 mb-3">
            <Label className="text-xs">No. Pesanan Shopee *</Label>
            <Input maxLength={14} value={shopeeNo} onChange={(e) => setShopeeNo(e.target.value)} placeholder="14 karakter" className="h-9" />
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto border border-border/40 rounded-lg mb-3">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="text-left py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b">SKU</th>
                <th className="text-right py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b">Jumlah</th>
                <th className="text-right py-2 px-3 font-medium sticky top-0 z-10 bg-muted border-b w-32">Harga Satuan</th>
              </tr>
            </thead>
            <tbody>
              {po.items.map((it) => (
                <tr key={it.id} className="border-b border-border/20">
                  <td className="py-1.5 px-3 font-mono text-xs">
                    {links[it.productId] ? (
                      <a href={links[it.productId]} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline inline-flex items-center gap-1" title="Buka halaman produk">
                        {it.product.sku}<ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-primary">{it.product.sku}</span>
                    )}
                  </td>
                  <td className="py-1.5 px-3 text-right">{it.quantity}</td>
                  <td className="py-1.5 px-3 text-right">
                    <Input
                      type="number"
                      min={0}
                      value={prices[it.id] ?? ""}
                      onChange={(e) => setPrices((p) => ({ ...p, [it.id]: e.target.value }))}
                      placeholder="0"
                      className="h-8 w-28 text-sm text-right ml-auto"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-between text-sm mb-3">
          <span className="text-muted-foreground">Total Harga Barang:</span>
          <span className="font-semibold">Rp {formatRp(totalHarga)}</span>
        </div>
        <div className="space-y-1.5 mb-4">
          <Label className="text-xs">Total Tagihan Supplier <span className="text-muted-foreground font-normal">(termasuk ongkir/diskon)</span></Label>
          <Input type="number" min={0} value={invoice} onChange={(e) => setInvoice(e.target.value)} placeholder="Total tagihan supplier" className="h-9" />
        </div>

        <div className="flex gap-2">
          <Button onClick={handleSubmit} disabled={submitting} className="flex-1">
            {submitting ? "Menyimpan..." : "Simpan → Masuk Belum Bayar"}
          </Button>
          <Button variant="outline" onClick={onClose}>Batal</Button>
        </div>
      </div>
    </div>
  );
}

interface PayPoDialogProps {
  po: PurchaseOrder;
  onClose: () => void;
  onSuccess: () => void;
}

export function PayPoDialog({ po, onClose, onSuccess }: PayPoDialogProps) {
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [storedProofSignedUrl, setStoredProofSignedUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!po.paymentProofUrl) return;
    let active = true;
    fetch(`/api/purchase-orders/${po.id}/attachment?kind=proof`)
      .then(async (res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.url) setStoredProofSignedUrl(data.url);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [po]);

  useEffect(() => {
    return () => {
      if (proofPreview) URL.revokeObjectURL(proofPreview);
    };
  }, [proofPreview]);

  async function handlePay() {
    if (po.source === "wa" && !proofFile && !po.paymentProofUrl) {
      toast.error("Upload bukti bayar dulu untuk PO WA");
      return;
    }
    setSubmitting(true);
    try {
      if (po.source === "wa" && proofFile) {
        const fd = new FormData();
        fd.append("file", proofFile);
        const up = await fetch(`/api/purchase-orders/${po.id}/upload?kind=proof`, { method: "POST", body: fd });
        if (!up.ok) { const e = await up.json().catch(() => ({})); throw new Error(e.error ?? "Upload bukti gagal"); }
      }
      const res = await fetch(`/api/purchase-orders/${po.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "PAID" }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error ?? "Gagal bayar"); }
      toast.success(`PO ${po.poNumber} ditandai lunas`);
      onSuccess();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal proses pembayaran");
    }
    setSubmitting(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-3">Bayar Pesanan</h3>
        <div className="rounded-lg border border-border/60 divide-y divide-border/40 mb-4 text-sm">
          <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">No. PO</span><span className="font-mono text-primary">{po.poNumber}</span></div>
          <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">Sumber</span><span>{po.source === "shopee" ? "Shopee" : "WA Langganan"}</span></div>
          <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">No. Pesanan</span><span className="font-mono">{po.shopeeOrderNo ?? "-"}</span></div>
          <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">Total Tagihan</span><span className="font-semibold">Rp {formatRp(po.totalInvoice ?? poTotalBuy(po))}</span></div>
        </div>

        {po.source === "wa" ? (
          <div className="space-y-1.5 mb-4">
            <Label className="text-xs">Bukti Transfer (wajib untuk WA) *</Label>
            <Input
              type="file"
              accept="image/png,image/jpeg,image/jpg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setProofFile(f);
                setProofPreview(f ? URL.createObjectURL(f) : null);
              }}
              className="h-9 text-xs"
            />
            {(proofPreview || storedProofSignedUrl) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={proofPreview ?? storedProofSignedUrl!} alt="Bukti bayar" className="max-h-40 rounded border border-border/40 mt-1" />
            )}
            <p className="text-[10px] text-muted-foreground">JPG/PNG/WebP, maks 5MB.</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground mb-4">Pembayaran via Shopee tidak wajib unggah bukti. Klik Tandai Lunas jika pesanan sudah dibayar.</p>
        )}

        <div className="flex gap-2">
          <Button onClick={handlePay} disabled={submitting || (po.source === "wa" && !proofFile && !po.paymentProofUrl)} className="flex-1">
            {submitting ? "Memproses..." : "Tandai Lunas"}
          </Button>
          <Button variant="outline" onClick={onClose}>Batal</Button>
        </div>
      </div>
    </div>
  );
}

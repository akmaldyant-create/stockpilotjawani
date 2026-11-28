"use client";

import React, { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  PurchaseOrder,
  SupplierDetail,
  SupplierType,
  extractShopeeUsername,
} from "./types";

interface EditSupplierDialogProps {
  supplier: SupplierDetail;
  onClose: () => void;
  onSaved: (saved: SupplierType, isNew: boolean) => void;
}

export function EditSupplierDialog({ supplier, onClose, onSaved }: EditSupplierDialogProps) {
  const [name, setName] = useState(supplier.name);
  const [contact, setContact] = useState(supplier.contact ?? "");
  const [shopeeUrl, setShopeeUrl] = useState(supplier.shopeeUrl ?? "");
  const [note, setNote] = useState(supplier.note ?? "");
  const [submitting, setSubmitting] = useState(false);

  async function handleSave() {
    setSubmitting(true);
    const isNew = !supplier.id;
    try {
      const res = await fetch("/api/suppliers", {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isNew ? {} : { id: supplier.id }),
          name,
          contact,
          shopeeUrl,
          note,
        }),
      });
      if (!res.ok) throw new Error();
      const result: SupplierType = await res.json();
      toast.success(isNew ? `Supplier "${result.name}" ditambahkan` : "Supplier diupdate");
      onSaved(result, isNew);
    } catch {
      toast.error("Gagal menyimpan");
    }
    setSubmitting(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-4">{supplier.id ? "Edit" : "Tambah"} Supplier</h3>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Nama *</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Kontak (No HP / WA)</Label>
            <Input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="08xxx" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Link Shopee</Label>
            <Input
              value={shopeeUrl}
              onChange={(e) => {
                const val = e.target.value;
                setShopeeUrl(val);
                const username = extractShopeeUsername(val);
                if (username && !name) setName(username);
              }}
              placeholder="https://shopee.co.id/namatoko"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Catatan</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Opsional" />
          </div>
          <div className="flex gap-2 pt-2">
            <Button onClick={handleSave} disabled={submitting || !name.trim()} className="flex-1">
              {submitting ? "Menyimpan..." : "Simpan"}
            </Button>
            <Button variant="outline" onClick={onClose}>Batal</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface BuyLinksDialogProps {
  product: { id: string; name: string };
  onClose: () => void;
  onCountChange: (productId: string, count: number) => void;
}

export function BuyLinksDialog({ product, onClose, onCountChange }: BuyLinksDialogProps) {
  const [links, setLinks] = useState<{ id: string; label: string; url: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [newLabel, setNewLabel] = useState("");
  const [newUrl, setNewUrl] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/products/${product.id}/buy-links`)
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        const list = Array.isArray(data) ? data : [];
        setLinks(list);
        onCountChange(product.id, list.length);
      })
      .catch(() => { if (active) setLinks([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [product.id, onCountChange]);

  async function addBuyLink() {
    if (!newLabel.trim() || !newUrl.trim()) return;
    try {
      const res = await fetch(`/api/products/${product.id}/buy-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: newLabel.trim(), url: newUrl.trim() }),
      });
      if (!res.ok) throw new Error();
      const link = await res.json();
      const nextCount = links.length + 1;
      setLinks((prev) => [link, ...prev]);
      onCountChange(product.id, nextCount);
      setNewLabel("");
      setNewUrl("");
      toast.success("Link ditambahkan");
    } catch {
      toast.error("Gagal menambah link");
    }
  }

  async function deleteBuyLink(linkId: string) {
    try {
      const res = await fetch(`/api/products/${product.id}/buy-links?linkId=${linkId}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      const nextCount = Math.max(0, links.length - 1);
      setLinks((prev) => prev.filter((l) => l.id !== linkId));
      onCountChange(product.id, nextCount);
    } catch {
      toast.error("Gagal menghapus");
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-1">Link Pembelian</h3>
        <p className="text-sm text-muted-foreground mb-4">{product.name}</p>

        {loading ? (
          <p className="text-sm text-muted-foreground py-2">Memuat...</p>
        ) : (
          <div className="space-y-2 max-h-48 overflow-auto">
            {links.map((link) => (
              <div key={link.id} className="flex items-center gap-2 p-2 rounded-lg border border-border hover:bg-muted/30 group">
                <a href={link.url} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-primary hover:underline">{link.label}</p>
                  <p className="text-xs text-muted-foreground truncate">{link.url}</p>
                </a>
                <button
                  onClick={(e) => { e.preventDefault(); deleteBuyLink(link.id); }}
                  className="opacity-0 group-hover:opacity-100 text-danger/70 hover:text-danger p-1"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 pt-3 border-t space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Tambah Link Baru</p>
          <div className="flex gap-2">
            <Input placeholder="Label (misal: Shopee - Toko ABC)" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} className="h-8 text-sm" />
          </div>
          <div className="flex gap-2">
            <Input placeholder="https://shopee.co.id/..." value={newUrl} onChange={(e) => setNewUrl(e.target.value)} className="h-8 text-sm flex-1" />
            <Button size="sm" onClick={addBuyLink} disabled={!newLabel.trim() || !newUrl.trim()} className="h-8 px-3">
              <Check className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <div className="mt-4 flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>Tutup</Button>
        </div>
      </div>
    </div>
  );
}

interface CancelPoDialogProps {
  po: PurchaseOrder;
  onClose: () => void;
  onConfirm: (po: PurchaseOrder) => void;
}

export function CancelPoDialog({ po, onClose, onConfirm }: CancelPoDialogProps) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border">
        <h2 className="text-[15px] font-bold">Batalkan {po.poNumber}?</h2>
        <p className="mt-2 text-[13px] text-muted-foreground">PO ini akan dibatalkan dan tidak bisa dilanjutkan lagi.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Tidak</Button>
          <Button onClick={() => onConfirm(po)}>Ya, batalkan</Button>
        </div>
      </div>
    </div>
  );
}

interface ResiDialogProps {
  po: PurchaseOrder;
  onClose: () => void;
  onSaved: () => void;
}

export function ResiDialog({ po, onClose, onSaved }: ResiDialogProps) {
  const [draft, setDraft] = useState(po.trackingNo ?? "");
  const [submitting, setSubmitting] = useState(false);

  async function handleSaveResi() {
    if (!draft.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trackingNo: draft.trim() }),
      });
      if (!res.ok) { toast.error("Gagal simpan resi"); return; }
      toast.success("Resi disimpan");
      onSaved();
    } catch {
      toast.error("Gagal simpan resi");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border">
        <h2 className="text-[15px] font-bold">Resi {po.poNumber}</h2>
        <p className="mt-2 text-[13px] text-muted-foreground">Khusus order WA yang sudah dibayar.</p>
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Nomor resi" className="mt-3 h-9" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={submitting}>Tutup</Button>
          <Button disabled={!draft.trim() || submitting} onClick={() => void handleSaveResi()}>
            {submitting ? "Menyimpan..." : "Simpan resi"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ImagePreviewModal({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="max-w-4xl w-full" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-2 text-white">
          <p className="text-sm font-medium">{title}</p>
          <button onClick={onClose} className="p-1 hover:bg-white/10 rounded" title="Tutup">
            <X className="h-5 w-5" />
          </button>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={title} className="w-full max-h-[80vh] object-contain rounded" />
      </div>
    </div>
  );
}

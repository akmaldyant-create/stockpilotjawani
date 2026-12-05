"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CATEGORIES, ProductLite } from "./types";

interface QuickAddProductDialogProps {
  itemName: string;
  instantSave?: boolean;
  onClose: () => void;
  onCreated: (itemName: string, product: ProductLite) => void;
}

export function QuickAddProductDialog({
  itemName,
  instantSave = false,
  onClose,
  onCreated,
}: QuickAddProductDialogProps) {
  const [category, setCategory] = useState("");
  const [skuSuffix, setSkuSuffix] = useState("");
  const [name, setName] = useState(itemName);
  const [saving, setSaving] = useState(false);

  const skuPrefix = CATEGORIES.find((c) => c.label === category)?.code ?? "";
  const fullSku = skuPrefix ? `${skuPrefix}-${skuSuffix}` : skuSuffix;

  async function handleQuickAdd() {
    if (!fullSku || !name || !category) return;
    setSaving(true);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: fullSku,
          name,
          category,
          unit: "pcs",
          leadTimeDays: 5,
          safetyStock: 0,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        const msg = err.error ? Object.values(err.error).flat().join(", ") : "Gagal menambah produk";
        toast.error(msg);
        setSaving(false);
        return;
      }
      const newProduct = await res.json();
      toast.success(`Produk ${newProduct.sku} ditambahkan`);
      onCreated(itemName, { id: newProduct.id, sku: newProduct.sku, name: newProduct.name });
    } catch {
      toast.error("Gagal menambah produk");
    }
    setSaving(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-1">Tambah Produk Baru</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Untuk item: <span className="font-medium text-foreground">{itemName}</span>
        </p>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Kategori *</Label>
            <Select value={category} onValueChange={(v) => setCategory(v ?? "")}>
              <SelectTrigger>
                <SelectValue placeholder="Pilih kategori" />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((cat) => (
                  <SelectItem key={cat.code} value={cat.label}>
                    {cat.label} ({cat.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>SKU *</Label>
            <div className="flex gap-1 items-center">
              {skuPrefix && (
                <span className="text-sm font-semibold text-success bg-success-muted border border-success-border rounded px-2 py-1.5 whitespace-nowrap">
                  {skuPrefix}-
                </span>
              )}
              <Input
                value={skuSuffix}
                onChange={(e) => setSkuSuffix(e.target.value.toUpperCase())}
                placeholder="KODE-PRODUK"
              />
            </div>
            {fullSku && (
              <p className="text-xs text-muted-foreground">SKU: <strong>{fullSku}</strong></p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>Nama Produk *</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama produk"
            />
          </div>

          <div className="flex gap-2 pt-2">
            <Button
              onClick={handleQuickAdd}
              disabled={saving || !fullSku || !name || !category}
              className="flex-1"
            >
              {saving ? "Menyimpan..." : instantSave ? "Buat & Simpan Mapping" : "Buat Produk & Pilih"}
            </Button>
            <Button variant="outline" onClick={onClose}>Batal</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

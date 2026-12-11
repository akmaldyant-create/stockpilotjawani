"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

const CATEGORIES = [
  { label: "FASHION", code: "FSN" },
  { label: "KACAMATA", code: "KCM" },
  { label: "PERLENGKAPAN RT", code: "RMT" },
  { label: "AKSESORIS HP", code: "AKH" },
  { label: "KECANTIKAN", code: "KCN" },
  { label: "KESEHATAN", code: "KSH" },
  { label: "ELEKTRONIK", code: "ELT" },
  { label: "PERTANIAN", code: "PRT" },
  { label: "OTOMOTIF", code: "OTM" },
  { label: "OLAHRAGA", code: "OLG" },
  { label: "MAKANAN MINUMAN", code: "MAM" },
] as const;

interface ProductFormProps {
  initialData?: {
    id: string;
    sku: string;
    name: string;
    category: string | null;
    description: string | null;
    unit: string;
    leadTimeDays: number;
    safetyStock: number;
    isConsumable?: boolean;
  };
}

export function ProductForm({ initialData }: ProductFormProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const isEdit = !!initialData;

  // Extract existing category and SKU suffix for edit mode
  const existingCat = CATEGORIES.find(c => c.label === initialData?.category);
  const existingPrefix = existingCat ? `${existingCat.code}-` : "";
  const existingSuffix = existingPrefix && initialData?.sku.startsWith(existingPrefix)
    ? initialData.sku.slice(existingPrefix.length)
    : initialData?.sku ?? "";

  const [category, setCategory] = useState(initialData?.category ?? "");
  const [skuSuffix, setSkuSuffix] = useState(existingSuffix);
  const [isConsumable, setIsConsumable] = useState(Boolean(initialData?.isConsumable));
  const skuPrefix = CATEGORIES.find(c => c.label === category)?.code ?? "";
  const fullSku = skuPrefix ? `${skuPrefix}-${skuSuffix}` : skuSuffix;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);

    const formData = new FormData(e.currentTarget);
    const data = {
      sku: fullSku,
      name: formData.get("name") as string,
      category,
      description: formData.get("description") as string,
      unit: formData.get("unit") as string,
      leadTimeDays: parseInt(formData.get("leadTimeDays") as string) || 5,
      safetyStock: parseInt(formData.get("safetyStock") as string) || 0,
      isConsumable,
    };

    const url = isEdit ? `/api/products/${initialData.id}` : "/api/products";
    const method = isEdit ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    if (!res.ok) {
      const err = await res.json();
      const messages = err.error
        ? Object.values(err.error).flat().join(", ")
        : "Gagal menyimpan produk";
      toast.error(messages);
      setLoading(false);
      return;
    }

    toast.success(isEdit ? "Produk berhasil diupdate" : "Produk berhasil ditambahkan");
    router.push("/products");
    router.refresh();
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>{isEdit ? "Edit Produk" : "Tambah Produk Baru"}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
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

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="sku">SKU *</Label>
              <div className="flex gap-1 items-center">
                {skuPrefix && (
                  <span className="text-sm font-semibold text-success bg-success-muted border border-success-border rounded px-2 py-1.5 whitespace-nowrap">
                    {skuPrefix}-
                  </span>
                )}
                <Input
                  id="sku"
                  value={skuSuffix}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase().replace(/[^A-Z0-9\-]/g, "").slice(0, 15);
                    setSkuSuffix(val);
                  }}
                  placeholder="PRODUK-VARIAN-DETAIL"
                  required
                  maxLength={15}
                />
              </div>
              {fullSku && (
                <p className="text-xs text-muted-foreground">SKU: <strong>{fullSku}</strong> ({skuSuffix.length}/15)</p>
              )}
              <p className="text-[10px] text-muted-foreground">Huruf, angka, dash (-) saja. Contoh: VSL-GRY-60-3, HYD, FCL</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="name">Nama Produk *</Label>
              <Input
                id="name"
                name="name"
                defaultValue={initialData?.name}
                placeholder="Nama produk"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="unit">Satuan</Label>
              <Input
                id="unit"
                name="unit"
                defaultValue={initialData?.unit ?? "pcs"}
                placeholder="pcs"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Deskripsi</Label>
            <Textarea
              id="description"
              name="description"
              defaultValue={initialData?.description ?? ""}
              placeholder="Deskripsi produk (opsional)"
              rows={3}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="leadTimeDays">Lead Time (hari)</Label>
              <Input
                id="leadTimeDays"
                name="leadTimeDays"
                type="number"
                min={0}
                defaultValue={initialData?.leadTimeDays ?? 5}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="safetyStock">Safety Stock</Label>
              <Input
                id="safetyStock"
                name="safetyStock"
                type="number"
                min={0}
                defaultValue={initialData?.safetyStock ?? 0}
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 rounded-[10px] border border-border bg-secondary/40 px-3 py-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isConsumable}
              onChange={(e) => setIsConsumable(e.target.checked)}
              className="h-4 w-4 rounded border-border accent-primary"
            />
            <span className="text-[13px] font-medium text-foreground">
              Bahan kemasan / habis pakai (mis. kardus, lakban)
            </span>
          </label>

          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={loading}>
              {loading ? "Menyimpan..." : isEdit ? "Update Produk" : "Tambah Produk"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => router.back()}
            >
              Batal
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

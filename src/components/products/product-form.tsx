"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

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
  };
}

export function ProductForm({ initialData }: ProductFormProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const isEdit = !!initialData;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);

    const formData = new FormData(e.currentTarget);
    const data = {
      sku: formData.get("sku") as string,
      name: formData.get("name") as string,
      category: formData.get("category") as string,
      description: formData.get("description") as string,
      unit: formData.get("unit") as string,
      leadTimeDays: parseInt(formData.get("leadTimeDays") as string) || 5,
      safetyStock: parseInt(formData.get("safetyStock") as string) || 0,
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
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="sku">SKU *</Label>
              <Input
                id="sku"
                name="sku"
                defaultValue={initialData?.sku}
                placeholder="SKU-001"
                required
              />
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
              <Label htmlFor="category">Kategori</Label>
              <Input
                id="category"
                name="category"
                defaultValue={initialData?.category ?? ""}
                placeholder="Contoh: Elektronik"
              />
            </div>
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

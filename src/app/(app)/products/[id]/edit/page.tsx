"use client";

import { useState, useEffect, use } from "react";
import { ProductForm } from "@/components/products/product-form";

export default function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/products/${id}`)
      .then((r) => r.json())
      .then((data) => {
        setProduct(data);
        setLoading(false);
      });
  }, [id]);

  if (loading) return <div className="text-muted-foreground">Memuat data...</div>;
  if (!product) return <div className="text-destructive">Produk tidak ditemukan</div>;

  return (
    <div className="space-y-4">
      <h1 className="text-[22px] font-extrabold tracking-tight">Edit Produk</h1>
      <ProductForm initialData={product} />
    </div>
  );
}

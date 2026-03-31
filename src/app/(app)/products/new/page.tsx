import { ProductForm } from "@/components/products/product-form";

export default function NewProductPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Tambah Produk Baru</h1>
      <ProductForm />
    </div>
  );
}

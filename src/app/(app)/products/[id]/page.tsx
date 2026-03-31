"use client";

import { useState, useEffect, use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Pencil, Trash2, ArrowLeft } from "lucide-react";
import { toast } from "sonner";

interface ProductDetail {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  description: string | null;
  unit: string;
  leadTimeDays: number;
  safetyStock: number;
  inventory: {
    quantity: number;
    warehouse: { name: string; city: string };
  }[];
  dailySales: {
    date: string;
    quantity: number;
  }[];
}

export default function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/products/${id}`)
      .then((r) => r.json())
      .then((data) => {
        setProduct(data);
        setLoading(false);
      });
  }, [id]);

  async function handleDelete() {
    if (!confirm("Yakin ingin menghapus produk ini?")) return;

    const res = await fetch(`/api/products/${id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("Produk berhasil dihapus");
      router.push("/products");
    }
  }

  if (loading) {
    return <div className="text-muted-foreground">Memuat data...</div>;
  }

  if (!product) {
    return <div className="text-destructive">Produk tidak ditemukan</div>;
  }

  const totalStock = product.inventory.reduce((s, i) => s + i.quantity, 0);
  const avgDailySales =
    product.dailySales.length > 0
      ? product.dailySales.reduce((s, d) => s + d.quantity, 0) /
        product.dailySales.length
      : 0;
  const rop = avgDailySales * product.leadTimeDays + product.safetyStock;
  const needsReorder = totalStock <= rop && avgDailySales > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold">{product.name}</h1>
          <p className="text-sm text-muted-foreground font-mono">{product.sku}</p>
        </div>
        <Link href={`/products/${id}/edit`}>
          <Button variant="outline">
            <Pencil className="mr-2 h-4 w-4" />
            Edit
          </Button>
        </Link>
        <Button variant="destructive" size="icon" onClick={handleDelete}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Stok
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{totalStock.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">{product.unit}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Avg Sales/Hari
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{avgDailySales.toFixed(1)}</p>
            <p className="text-xs text-muted-foreground">30 hari terakhir</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              ROP
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{rop.toFixed(0)}</p>
            <p className="text-xs text-muted-foreground">
              Lead time: {product.leadTimeDays} hari
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Status
            </CardTitle>
          </CardHeader>
          <CardContent>
            {needsReorder ? (
              <Badge variant="destructive" className="text-base py-1">
                Perlu Reorder
              </Badge>
            ) : avgDailySales === 0 ? (
              <Badge variant="secondary" className="text-base py-1">
                Belum ada data sales
              </Badge>
            ) : (
              <Badge className="text-base py-1 bg-primary hover:bg-primary">Aman</Badge>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Info Produk</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Kategori</span>
              <span>{product.category || "-"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Satuan</span>
              <span>{product.unit}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Lead Time</span>
              <span>{product.leadTimeDays} hari</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Safety Stock</span>
              <span>{product.safetyStock}</span>
            </div>
            {product.description && (
              <div className="pt-2 border-t">
                <p className="text-muted-foreground mb-1">Deskripsi</p>
                <p>{product.description}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Stok per Gudang</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Gudang</TableHead>
                  <TableHead className="text-right">Stok</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {product.inventory.map((inv) => (
                  <TableRow key={inv.warehouse.name}>
                    <TableCell>{inv.warehouse.name}</TableCell>
                    <TableCell className="text-right font-medium">
                      {inv.quantity.toLocaleString()}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

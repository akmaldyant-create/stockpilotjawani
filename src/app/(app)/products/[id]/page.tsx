"use client";

import { useState, useEffect, use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Pencil, Trash2, ArrowLeft, DollarSign, TrendingDown, Clock } from "lucide-react";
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

interface PurchaseHistoryItem {
  id: string;
  poNumber: string;
  date: string;
  receivedDate: string | null;
  source: string;
  status: string;
  supplier: string;
  quantity: number;
  receivedQty: number | null;
  buyPrice: number;
  adjustedPrice: number | null;
}

interface PurchaseHistoryData {
  hpp: number;
  lowestPrice: number;
  lastPrice: number;
  totalPurchased: number;
  history: PurchaseHistoryItem[];
}

import { formatDate, formatRp } from "@/lib/format";

const statusBadge: Record<string, { label: string; className: string }> = {
  ORDERED: { label: "Dipesan", className: "bg-warning-muted text-warning border-warning-border" },
  RECEIVED: { label: "Diterima", className: "bg-success-muted text-success border-success-border" },
  CANCELLED: { label: "Dibatalkan", className: "bg-neutral-muted text-muted-foreground border-neutral-border" },
};

export default function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [purchaseData, setPurchaseData] = useState<PurchaseHistoryData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch(`/api/products/${id}`).then((r) => r.json()),
      fetch(`/api/products/${id}/purchase-history`).then((r) => r.json()),
    ]).then(([prod, hist]) => {
      setProduct(prod);
      setPurchaseData(hist);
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

  if (loading) return <div className="text-muted-foreground">Memuat data...</div>;
  if (!product) return <div className="text-destructive">Produk tidak ditemukan</div>;

  const totalStock = product.inventory.reduce((s, i) => s + i.quantity, 0);
  const avgDailySales = product.dailySales.length > 0
    ? product.dailySales.reduce((s, d) => s + d.quantity, 0) / product.dailySales.length
    : 0;
  const rop = avgDailySales * product.leadTimeDays + product.safetyStock;
  const isOutOfStock = totalStock === 0;
  const needsReorder = !isOutOfStock && totalStock <= rop && avgDailySales > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">{product.name}</h1>
          <p className="text-sm text-muted-foreground font-mono">{product.sku}</p>
        </div>
        <Link href={`/products/${id}/edit`}>
          <Button variant="outline"><Pencil className="mr-2 h-4 w-4" />Edit</Button>
        </Link>
        <Button variant="destructive" size="icon" onClick={handleDelete}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {/* Summary cards */}
      <div className="grid gap-4 md:grid-cols-5">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Stok</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-[22px] font-semibold tracking-tight">{totalStock.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">{product.unit}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Avg Sales/Hari</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-[22px] font-semibold tracking-tight">{avgDailySales.toFixed(1)}</p>
            <p className="text-xs text-muted-foreground">30 hari terakhir</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">ROP</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-[22px] font-semibold tracking-tight">{rop.toFixed(0)}</p>
            <p className="text-xs text-muted-foreground">Lead time: {product.leadTimeDays} hari</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">HPP</CardTitle>
          </CardHeader>
          <CardContent>
            {purchaseData && purchaseData.hpp > 0 ? (
              <>
                <p className="text-[22px] font-semibold tracking-tight">Rp {formatRp(purchaseData.hpp)}</p>
                <p className="text-xs text-muted-foreground">Weighted average</p>
              </>
            ) : (
              <>
                <p className="text-[22px] font-semibold tracking-tight text-muted-foreground">-</p>
                <p className="text-xs text-muted-foreground">Belum ada data beli</p>
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Status</CardTitle>
          </CardHeader>
          <CardContent>
            {isOutOfStock ? (
              <Badge className="text-base py-1 bg-danger-solid text-white hover:bg-danger-solid">Stok Habis</Badge>
            ) : needsReorder ? (
              <Badge variant="destructive" className="text-base py-1">Perlu Reorder</Badge>
            ) : avgDailySales === 0 ? (
              <Badge variant="secondary" className="text-base py-1">Belum ada data sales</Badge>
            ) : (
              <Badge className="text-base py-1 bg-primary hover:bg-primary">Aman</Badge>
            )}
          </CardContent>
        </Card>
      </div>

      {/* HPP Detail + Info Produk + Stok */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* HPP Detail */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <DollarSign className="h-4 w-4" />
              Detail Harga Beli
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">HPP (Avg)</span>
              <span className="font-semibold">{purchaseData?.hpp ? `Rp ${formatRp(purchaseData.hpp)}` : "-"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground flex items-center gap-1"><TrendingDown className="h-3 w-3" />Harga Termurah</span>
              <span className="font-semibold text-success">{purchaseData?.lowestPrice ? `Rp ${formatRp(purchaseData.lowestPrice)}` : "-"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground flex items-center gap-1"><Clock className="h-3 w-3" />Harga Terakhir</span>
              <span className="font-semibold">{purchaseData?.lastPrice ? `Rp ${formatRp(purchaseData.lastPrice)}` : "-"}</span>
            </div>
            <div className="flex justify-between pt-2 border-t">
              <span className="text-muted-foreground">Total Pernah Dibeli</span>
              <span className="font-semibold">{purchaseData?.totalPurchased?.toLocaleString() ?? 0} pcs</span>
            </div>
          </CardContent>
        </Card>

        {/* Info Produk */}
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

        {/* Stok per Gudang */}
        <Card>
          <CardHeader>
            <CardTitle>Stok per Gudang</CardTitle>
          </CardHeader>
          <CardContent>
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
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
                    <TableCell className="text-right font-mono font-medium tabular-nums">{inv.quantity.toLocaleString()}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* Riwayat Pembelian */}
      {purchaseData && purchaseData.history.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Riwayat Pembelian</CardTitle>
          </CardHeader>
          <CardContent>
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
              <TableHeader>
                <TableRow>
                  <TableHead>No. PO</TableHead>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Sumber</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Harga Beli</TableHead>
                  <TableHead className="text-right">HPP (Adjusted)</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {purchaseData.history.map((h) => {
                  const badge = statusBadge[h.status] ?? { label: h.status, className: "" };
                  return (
                    <TableRow key={h.id}>
                      <TableCell className="font-mono text-xs text-primary">{h.poNumber}</TableCell>
                      <TableCell className="text-sm">{formatDate(h.date)}</TableCell>
                      <TableCell className="text-sm">{h.supplier}</TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="text-xs capitalize">{h.source}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{h.quantity}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">Rp {formatRp(h.buyPrice)}</TableCell>
                      <TableCell className="text-right font-mono font-semibold tabular-nums">
                        {h.adjustedPrice ? `Rp ${formatRp(h.adjustedPrice)}` : "-"}
                      </TableCell>
                      <TableCell>
                        <Badge className={badge.className}>{badge.label}</Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

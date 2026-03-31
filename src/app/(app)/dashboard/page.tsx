"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Package,
  Warehouse,
  AlertTriangle,
  TrendingDown,
  Upload,
} from "lucide-react";

interface RopItem {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  avgDailySales: number;
  rop: number;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  status: "REORDER" | "WARNING" | "OK" | "NO_DATA";
}

export default function DashboardPage() {
  const [ropData, setRopData] = useState<RopItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/rop")
      .then((r) => r.json())
      .then((data) => {
        setRopData(data);
        setLoading(false);
      });
  }, []);

  const totalProducts = ropData.length;
  const reorderCount = ropData.filter((r) => r.status === "REORDER").length;
  const warningCount = ropData.filter((r) => r.status === "WARNING").length;

  const warehouseStocks = ["Kediri", "Bogor", "Depok"].map((name) => {
    const total = ropData.reduce((sum, item) => {
      const wh = item.stockByWarehouse.find((w) => w.warehouseName === name);
      return sum + (wh?.quantity ?? 0);
    }, 0);
    return { name, total };
  });

  const alertItems = ropData.filter(
    (r) => r.status === "REORDER" || r.status === "WARNING"
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Dashboard</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Ringkasan inventory Anda</p>
        </div>
        <Link href="/upload">
          <Button>
            <Upload className="mr-2 h-4 w-4" />
            Quick Upload
          </Button>
        </Link>
      </div>

      {loading ? (
        <div className="text-muted-foreground py-8 text-center">Memuat data...</div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            <Card className="border-border/60">
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Total Produk</p>
                    <p className="text-3xl font-bold mt-1">{totalProducts.toLocaleString()}</p>
                  </div>
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10">
                    <Package className="h-5 w-5 text-primary" />
                  </div>
                </div>
              </CardContent>
            </Card>
            {warehouseStocks.map((wh) => (
              <Card key={wh.name} className="border-border/60">
                <CardContent className="pt-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-muted-foreground">Stok {wh.name}</p>
                      <p className="text-3xl font-bold mt-1">{wh.total.toLocaleString()}</p>
                    </div>
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10">
                      <Warehouse className="h-5 w-5 text-primary" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {(reorderCount > 0 || warningCount > 0) && (
            <div className="grid gap-4 md:grid-cols-2">
              <Card className="border-red-200 bg-red-50/50">
                <CardContent className="pt-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-red-100">
                      <AlertTriangle className="h-5 w-5 text-red-600" />
                    </div>
                    <div>
                      <p className="text-sm text-red-600/80">Perlu Reorder</p>
                      <p className="text-3xl font-bold text-red-700">{reorderCount}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card className="border-amber-200 bg-amber-50/50">
                <CardContent className="pt-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100">
                      <TrendingDown className="h-5 w-5 text-amber-600" />
                    </div>
                    <div>
                      <p className="text-sm text-amber-600/80">Mendekati ROP</p>
                      <p className="text-3xl font-bold text-amber-700">{warningCount}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {alertItems.length > 0 && (
            <Card className="border-border/60">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-500" />
                  ROP Alerts
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>SKU</TableHead>
                      <TableHead>Nama</TableHead>
                      <TableHead className="text-right">Total Stok</TableHead>
                      <TableHead className="text-right">ROP</TableHead>
                      <TableHead className="text-right">Avg Sales/Hari</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {alertItems.map((item) => (
                      <TableRow key={item.productId} className="hover:bg-muted/50">
                        <TableCell className="font-mono text-xs">
                          <Link href={`/products/${item.productId}`} className="text-primary hover:underline">
                            {item.sku}
                          </Link>
                        </TableCell>
                        <TableCell className="font-medium">{item.name}</TableCell>
                        <TableCell className="text-right">{item.totalStock.toLocaleString()}</TableCell>
                        <TableCell className="text-right">{item.rop.toFixed(0)}</TableCell>
                        <TableCell className="text-right">{item.avgDailySales.toFixed(1)}</TableCell>
                        <TableCell>
                          {item.status === "REORDER" ? (
                            <Badge variant="destructive">Reorder</Badge>
                          ) : (
                            <Badge className="bg-amber-100 text-amber-700 hover:bg-amber-100 border-amber-200">Warning</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {alertItems.length === 0 && totalProducts > 0 && (
            <Card className="border-border/60">
              <CardContent className="py-12 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 mx-auto mb-3">
                  <Package className="h-6 w-6 text-primary" />
                </div>
                <p className="text-muted-foreground">Semua stok aman. Tidak ada SKU yang mendekati ROP.</p>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

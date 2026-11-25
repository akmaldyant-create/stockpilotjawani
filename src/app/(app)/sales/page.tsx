"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Search,
  ShoppingCart,
  BarChart3,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { formatDate } from "@/lib/format";
import { InfoTip } from "@/components/info-tip";
import { toast } from "sonner";

interface DailyData {
  date: string;
  quantity: number;
  channel: string;
}

interface SalesProduct {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  total14d: number;
  avg7d: number;
  avg14d: number;
  trendPercent: number;
  channels: { scalev: number; shopee: number; tiktok: number };
  dailyData: DailyData[];
}

interface SalesCategory {
  name: string;
  total14d: number;
  avg7d: number;
  avg14d: number;
  trendPercent: number;
  skuCount: number;
}

interface SalesOverall {
  total14d: number;
  avg7d: number;
  avg14d: number;
  productCount: number;
}

interface DailyTotal {
  date: string;
  quantity: number;
}

function SalesChart({ data }: { data: DailyTotal[] }) {
  const max = Math.max(...data.map((d) => d.quantity), 1);
  return (
    <Card className="rounded-2xl border border-border/60">
      <CardHeader className="pb-2 pt-3 px-3.5">
        <CardTitle className="text-[13px] font-semibold flex items-center gap-1.5">
          <BarChart3 className="h-3.5 w-3.5 text-primary" />
          Trend Sales 14 Hari
        </CardTitle>
      </CardHeader>
      <CardContent className="px-3.5 pb-3">
        <div className="flex items-end gap-1 sm:gap-1.5 h-[140px]">
          {data.map((d) => {
            const h = (d.quantity / max) * 100;
            return (
              <div
                key={d.date}
                className="group relative flex-1 flex flex-col items-end justify-end h-full"
              >
                <div className="absolute -top-7 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none bg-foreground text-background text-[10px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap z-10">
                  {formatDate(d.date, false)}: {d.quantity.toLocaleString()}
                </div>
                <div
                  className={`w-full rounded-t transition-colors ${
                    d.quantity === 0
                      ? "bg-muted border-t border-dashed border-border/60"
                      : "bg-primary/70 group-hover:bg-primary"
                  }`}
                  style={{
                    height: d.quantity === 0 ? "2px" : `${Math.max(h, 4)}%`,
                  }}
                />
              </div>
            );
          })}
        </div>
        <div className="flex gap-1 sm:gap-1.5 mt-1.5">
          {data.map((d) => (
            <div
              key={d.date}
              className="flex-1 text-center text-[9px] text-muted-foreground tabular-nums"
            >
              {d.date.slice(8, 10)}/{d.date.slice(5, 7)}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function TrendBadge({ percent }: { percent: number }) {
  if (Math.abs(percent) < 1) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Minus className="h-3 w-3" /> Stabil
      </span>
    );
  }
  if (percent > 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-success font-medium">
        <TrendingUp className="h-3 w-3" /> +{percent.toFixed(0)}%
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-danger font-medium">
      <TrendingDown className="h-3 w-3" /> {percent.toFixed(0)}%
    </span>
  );
}

export default function SalesPage() {
  const [data, setData] = useState<{
    products: SalesProduct[];
    categories: SalesCategory[];
    overall: SalesOverall;
    missingDates?: string[];
    dailyTotals?: DailyTotal[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  const fetchSales = useCallback(() => {
    fetch("/api/sales")
      .then((r) => r.json())
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchSales();
  }, [fetchSales]);

  // Manual trigger Scalev sync. Tarik data Scalev kemarin WIB (default), ingest ke
  // DailySales, lalu refresh tampilan. Endpoint sama yang dipanggil cron harian jam 03 WIB.
  const handleSyncNow = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/scalev/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error ?? "Sync gagal");
      const salesCount = typeof payload.processed === "number" ? payload.processed : 0;
      const dateLabel = typeof payload.wibDate === "string" ? ` (${payload.wibDate})` : "";
      const fallbackLabel =
        payload.fetchStrategy === "verified_unfiltered_cursor_fallback" ? " • fallback terverifikasi" : "";
      toast.success(`Sync berhasil${dateLabel} — ${salesCount} record${fallbackLabel}`);
      fetchSales();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync gagal");
    } finally {
      setSyncing(false);
    }
  }, [fetchSales]);

  function toggleRow(productId: string) {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }

  const filteredProducts = useMemo(() => {
    if (!data) return [];
    if (!search) return data.products;
    const q = search.toLowerCase();
    return data.products.filter(
      (p) =>
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.category ?? "").toLowerCase().includes(q)
    );
  }, [data, search]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">Penjualan</h1>
            <InfoTip label="Info Penjualan">Data penjualan 14 hari terakhir</InfoTip>
          </div>
        </div>
        <Button
          size="sm"
          className="h-8 px-2.5 text-[11px]"
          disabled={syncing}
          onClick={handleSyncNow}
          title="Tarik data Scalev kemarin (WIB) sekarang. Cron otomatis juga jalan tiap hari jam 03:00 WIB."
        >
          <RefreshCw className={`mr-1 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing..." : "Sync Scalev"}
        </Button>
      </div>

      {/* Missing days alert */}
      {data?.missingDates && data.missingDates.length > 0 && (
        <Card className="rounded-2xl border-warning-border bg-warning-muted/60">
          <CardContent className="py-2.5 px-3 flex items-start gap-2">
            <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
            <div className="text-[12px]">
              <p className="font-semibold text-warning leading-tight">
                {data.missingDates.length} hari belum ada data sales
              </p>
              <p className="text-[11px] text-warning mt-0.5">
                Tanggal: {data.missingDates.map((d) => formatDate(d, false)).join(", ")}
              </p>
              <p className="text-[11px] text-warning mt-0.5">
                Klik Sync Scalev di atas, tunggu cron otomatis jam 03:00 WIB, atau upload manual via Quick Upload.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="text-[13px] text-muted-foreground py-6 text-center">Memuat data...</div>
      ) : !data || data.products.length === 0 ? (
        <Card className="rounded-2xl border border-border/60">
          <CardContent className="py-10 text-center">
            <ShoppingCart className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
            <p className="font-medium text-[13px]">Belum ada data sales</p>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              Upload data sales via Quick Upload atau Scalev CSV
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Overall Summary */}
          <div className="grid gap-2 grid-cols-2 md:grid-cols-4">
            <Card className="rounded-2xl border border-border/60">
              <CardContent className="py-3 px-3.5">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total 14 Hari</p>
                    <p className="text-[22px] font-semibold mt-0.5 tabular-nums leading-none">
                      {data.overall.total14d.toLocaleString()}
                    </p>
                  </div>
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10">
                    <ShoppingCart className="h-3.5 w-3.5 text-primary" />
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card className="rounded-2xl border border-border/60">
              <CardContent className="py-3 px-3.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Avg / Hari (7d)</p>
                <p className="text-[22px] font-semibold mt-0.5 tabular-nums leading-none">
                  {data.overall.avg7d.toFixed(1)}
                </p>
              </CardContent>
            </Card>
            <Card className="rounded-2xl border border-border/60">
              <CardContent className="py-3 px-3.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Avg / Hari (14d)</p>
                <p className="text-[22px] font-semibold mt-0.5 tabular-nums leading-none">
                  {data.overall.avg14d.toFixed(1)}
                </p>
              </CardContent>
            </Card>
            <Card className="rounded-2xl border border-border/60">
              <CardContent className="py-3 px-3.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Produk Terjual</p>
                <p className="text-[22px] font-semibold mt-0.5 tabular-nums leading-none">
                  {data.overall.productCount}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Daily Sales Chart */}
          {data.dailyTotals && data.dailyTotals.length > 0 && (
            <SalesChart data={data.dailyTotals} />
          )}

          {/* Category Summary */}
          {data.categories.length > 0 && (
            <Card className="rounded-2xl border border-border/60">
              <CardHeader className="pb-2 pt-3 px-3.5">
                <CardTitle className="text-[13px] font-semibold flex items-center gap-1.5">
                  <BarChart3 className="h-3.5 w-3.5 text-primary" />
                  Ringkasan per Kategori
                </CardTitle>
              </CardHeader>
              <CardContent className="px-2 pb-2">
                <div className="overflow-x-auto">
                  <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="text-[10px] font-bold uppercase tracking-wider">Kategori</TableHead>
                        <TableHead className="text-right text-[10px] font-bold uppercase tracking-wider">SKU</TableHead>
                        <TableHead className="text-right text-[10px] font-bold uppercase tracking-wider">Total 14d</TableHead>
                        <TableHead className="text-right text-[10px] font-bold uppercase tracking-wider">Avg 7d</TableHead>
                        <TableHead className="text-right text-[10px] font-bold uppercase tracking-wider">Avg 14d</TableHead>
                        <TableHead className="text-[10px] font-bold uppercase tracking-wider">Trend</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.categories.map((cat) => (
                        <TableRow key={cat.name} className="hover:bg-muted/30">
                          <TableCell className="font-medium text-[12px]">{cat.name}</TableCell>
                          <TableCell className="text-right text-[12px] text-muted-foreground tabular-nums">{cat.skuCount}</TableCell>
                          <TableCell className="text-right text-[12px] font-semibold tabular-nums">{cat.total14d.toLocaleString()}</TableCell>
                          <TableCell className="text-right text-[12px] tabular-nums">{cat.avg7d.toFixed(1)}</TableCell>
                          <TableCell className="text-right text-[12px] tabular-nums">{cat.avg14d.toFixed(1)}</TableCell>
                          <TableCell><TrendBadge percent={cat.trendPercent} /></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Search */}
          <div className="relative max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
            <Input
              placeholder="Cari SKU atau nama produk..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-7 h-8 text-[12px] rounded-lg"
            />
          </div>

          {/* Product Sales Table */}
          <Card className="rounded-2xl border border-border/60">
            <CardHeader className="pb-2 pt-3 px-3.5">
              <CardTitle className="text-[13px] font-semibold">
                Sales per Produk ({filteredProducts.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="px-2 pb-2">
              <div className="max-h-[600px] overflow-auto rounded-md border border-border/40">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent bg-muted/30">
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-6"></TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider">SKU</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider">Nama</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider">Kategori</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-right text-[10px] font-bold uppercase tracking-wider">Scalev</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-right text-[10px] font-bold uppercase tracking-wider">Shopee</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-right text-[10px] font-bold uppercase tracking-wider">14d</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-right text-[10px] font-bold uppercase tracking-wider">Avg 7d</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-right text-[10px] font-bold uppercase tracking-wider">Avg 14d</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider">Trend</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredProducts.map((p) => {
                      const isExpanded = expandedRows.has(p.productId);
                      return (
                        <>
                          <TableRow
                            key={p.productId}
                            className="hover:bg-muted/30 cursor-pointer"
                            onClick={() => toggleRow(p.productId)}
                          >
                            <TableCell className="w-6 pr-0">
                              {isExpanded ? (
                                <ChevronDown className="h-3 w-3 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="h-3 w-3 text-muted-foreground" />
                              )}
                            </TableCell>
                            <TableCell className="font-mono text-[11px]">
                              <Link
                                href={`/products/${p.productId}`}
                                className="text-primary hover:underline"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {p.sku}
                              </Link>
                            </TableCell>
                            <TableCell className="font-medium text-[12px] max-w-[220px] truncate">{p.name}</TableCell>
                            <TableCell>
                              {p.category && (
                                <Badge variant="secondary" className="font-normal text-[10px] px-1.5 py-0 h-4">
                                  {p.category}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-right text-[12px] text-muted-foreground tabular-nums">
                              {p.channels.scalev > 0 ? p.channels.scalev.toLocaleString() : "-"}
                            </TableCell>
                            <TableCell className="text-right text-[12px] text-orange tabular-nums">
                              {p.channels.shopee > 0 ? p.channels.shopee.toLocaleString() : "-"}
                            </TableCell>
                            <TableCell className="text-right text-[12px] font-semibold tabular-nums">
                              {p.total14d.toLocaleString()}
                            </TableCell>
                            <TableCell className="text-right text-[12px] tabular-nums">{p.avg7d.toFixed(1)}</TableCell>
                            <TableCell className="text-right text-[12px] tabular-nums">{p.avg14d.toFixed(1)}</TableCell>
                            <TableCell>
                              <TrendBadge percent={p.trendPercent} />
                            </TableCell>
                          </TableRow>
                          {isExpanded && (
                            <TableRow key={`${p.productId}-detail`}>
                              <TableCell colSpan={10} className="bg-muted/20 p-0">
                                <div className="px-6 py-2.5">
                                  <p className="text-[11px] font-medium text-muted-foreground mb-1.5">
                                    Detail harian - {p.name}
                                  </p>
                                  <div className="grid grid-cols-7 gap-1.5">
                                    {p.dailyData.length === 0 ? (
                                      <p className="text-[11px] text-muted-foreground col-span-7">
                                        Tidak ada data
                                      </p>
                                    ) : (
                                      p.dailyData.map((d) => (
                                        <div
                                          key={d.date}
                                          className="text-center rounded-lg border border-border/40 bg-card py-1.5 px-1"
                                        >
                                          <p className="text-[9px] text-muted-foreground tabular-nums">
                                            {formatDate(d.date, false)}
                                          </p>
                                          <p className="text-[12px] font-semibold mt-0.5 tabular-nums">
                                            {d.quantity}
                                          </p>
                                        </div>
                                      ))
                                    )}
                                  </div>
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </>
                      );
                    })}
                    {filteredProducts.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={10} className="text-center py-6 text-[12px] text-muted-foreground">
                          {search ? "Tidak ada produk yang cocok" : "Belum ada data sales"}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

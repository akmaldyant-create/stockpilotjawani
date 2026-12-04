"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Pause, Play, ShoppingBag } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { computeDoi, getItemHpp } from "@/domains/rop/dashboard-metrics";
import type { DailySalesPoint } from "@/domains/rop/daily-sales-series";
import { formatDate, formatRp, formatRpCurrency } from "@/lib/format";
import { SkuReorderHighlight } from "./sku-reorder-highlight";
import { SkuSalesChart } from "./sku-sales-chart";
import { STAGE_BADGE_META, STATUS_BADGE_META, type RopResult } from "./types";

interface PoHistoryRow {
  id: string;
  poNumber: string;
  date: string;
  status: string;
  supplier: string;
  quantity: number;
  receivedQty: number | null;
  buyPrice: number;
  adjustedPrice: number | null;
}

interface SkuDetailDrawerProps {
  item: RopResult | null;
  hppMap: Record<string, number>;
  showCost: boolean;
  canBuildPo: boolean;
  canToggleReorder: boolean;
  canViewProducts?: boolean;
  isUpdatingReorder: boolean;
  onClose: () => void;
  onToggleReorder: (item: RopResult, nextEnabled: boolean) => void;
}

const fmt = new Intl.NumberFormat("id-ID");

const PO_STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: "Menunggu Approval",
  APPROVED: "Siap Diorder",
  ORDERED: "Belum Bayar",
  PAID: "Sudah Bayar",
  RECEIVED: "Diterima",
  CANCELLED: "Dibatalkan",
};

export function SkuDetailDrawer({
  item,
  hppMap,
  showCost,
  canBuildPo,
  canToggleReorder,
  canViewProducts = true,
  isUpdatingReorder,
  onClose,
  onToggleReorder,
}: SkuDetailDrawerProps) {
  const [historyState, setHistoryState] = useState<{
    productId: string;
    rows: PoHistoryRow[];
    error: boolean;
  } | null>(null);
  const [salesState, setSalesState] = useState<{
    productId: string;
    days: DailySalesPoint[];
    error: boolean;
    attempt: number;
  } | null>(null);
  const [salesRetryCount, setSalesRetryCount] = useState(0);

  const productId = item?.productId ?? null;
  const isCurrentProduct = Boolean(productId && historyState?.productId === productId);
  const history = isCurrentProduct && historyState ? historyState.rows : [];
  const historyError = isCurrentProduct && historyState ? historyState.error : false;
  const historyLoading = Boolean(productId && showCost && !isCurrentProduct);

  const isCurrentSales = Boolean(
    productId &&
      salesState?.productId === productId &&
      salesState.attempt === salesRetryCount,
  );
  const dailySales = isCurrentSales && salesState ? salesState.days : [];
  const salesError = isCurrentSales && salesState ? salesState.error : false;
  const salesLoading = Boolean(productId && !isCurrentSales);

  useEffect(() => {
    if (!productId) {
      return;
    }

    const controller = new AbortController();

    fetch(`/api/rop/${productId}/daily-sales`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        setSalesState({
          productId,
          days: Array.isArray(data?.days) ? data.days : [],
          error: false,
          attempt: salesRetryCount,
        });
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setSalesState({
          productId,
          days: [],
          error: true,
          attempt: salesRetryCount,
        });
      });

    return () => controller.abort();
  }, [productId, salesRetryCount]);

  useEffect(() => {
    if (!productId || !showCost) {
      return;
    }

    const controller = new AbortController();

    fetch(`/api/products/${productId}/purchase-history`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        setHistoryState({
          productId,
          rows: Array.isArray(data?.history) ? data.history.slice(0, 5) : [],
          error: false,
        });
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setHistoryState({
          productId,
          rows: [],
          error: true,
        });
      });

    return () => controller.abort();
  }, [productId, showCost]);

  const hpp = item ? getItemHpp(item.productId, hppMap) : 0;
  const doi = item ? computeDoi(item) : 0;
  const statusMeta = item ? STATUS_BADGE_META[item.status] : null;
  const stageMeta = item ? STAGE_BADGE_META[item.stage] : null;

  return (
    <Sheet open={Boolean(item)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {item && statusMeta && stageMeta && (
          <>
            <SheetHeader className="border-b border-border pb-3">
              <div className="flex flex-wrap items-center gap-1.5 pr-7">
                <Badge className={`${statusMeta.className} h-5 gap-1.5 px-2 text-[10.5px]`}>
                  <span className={`size-1.5 rounded-full ${statusMeta.dotClass}`} />
                  {statusMeta.label}
                </Badge>
                <Badge variant={stageMeta.variant} className="text-[10.5px]">
                  {stageMeta.label}
                </Badge>
                {item.isOutOfStock && item.status === "REORDER" && (
                  <Badge variant="destructive" className="text-[10.5px]">Habis</Badge>
                )}
                {item.isOutOfStock && item.status === "HEALTHY" && item.poActiveQty > 0 && (
                  <Badge variant="info" className="text-[10.5px]">PO jalan</Badge>
                )}
                {item.isNewProduct && (
                  <Badge variant="info" className="text-[10.5px]">Produk baru</Badge>
                )}
                {!item.reorderEnabled && (
                  <Badge variant="violet" className="text-[10.5px]">Stop restock</Badge>
                )}
                {!item.reorderEnabled && item.orderQty > 0 && (
                  <Badge variant="warning" className="text-[10.5px]">Tutup antre</Badge>
                )}
                {item.category ? (
                  <Badge variant="neutral" className="text-[10.5px]">
                    {item.category}
                  </Badge>
                ) : null}
              </div>
              <SheetTitle className="mt-1 text-[16px] font-semibold leading-snug">
                {item.name}
              </SheetTitle>
              <SheetDescription className="font-mono text-[12px] text-[var(--bos-accent)]">
                {item.sku}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-4 px-4 py-2 text-[13px]">
              {/* Highlight Saran Beli */}
              <SkuReorderHighlight item={item} doi={doi} />

              {/* Stok per Gudang */}
              <section className="rounded-xl border border-border bg-background/50 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-muted-foreground">
                    Stok Fisik Semua Gudang
                  </span>
                  <span className="font-mono text-[15px] font-semibold text-foreground tabular-nums">
                    {fmt.format(item.totalStock)} {item.unit}
                  </span>
                </div>
                {showCost && (
                  <div className="mt-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
                    <span>Estimasi Nilai Stok (HPP {hpp > 0 ? `Rp ${formatRp(hpp)}` : "belum ada"})</span>
                    <span className="font-mono font-semibold text-foreground tabular-nums">
                      {hpp > 0 ? `Rp ${formatRp(item.totalStock * hpp)}` : "–"}
                    </span>
                  </div>
                )}
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {item.stockByWarehouse.map((w) => (
                    <span
                      key={w.warehouseName}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 font-mono text-[11.5px]"
                    >
                      <span className="font-sans text-muted-foreground">{w.warehouseName}</span>
                      <span className="font-semibold text-foreground tabular-nums">
                        {fmt.format(w.quantity)}
                      </span>
                    </span>
                  ))}
                </div>
              </section>

              {/* Tren Penjualan & Parameter ROP v4 */}
              <section className="space-y-2.5">
                <SkuSalesChart
                  data={dailySales}
                  loading={salesLoading}
                  error={salesError}
                  smartAvg={item.smartAvg}
                  unit={item.unit}
                  momentum={item.momentum}
                  onRetry={() => setSalesRetryCount((c) => c + 1)}
                />
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border bg-background/50 p-3 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">WMA (laju acuan)</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums">{item.smartAvg.toFixed(1)}/hr</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Sisa hari stok</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums">
                      {item.smartAvg > 0 ? `${doi} hari` : item.totalStock > 0 ? "∞" : "0 hari"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Lead time efektif</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums">
                      {item.effectiveLeadTimeDays} hr
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Titik ROP / Target</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums">
                      {Math.round(item.rop)} ({item.targetDays} hr)
                    </span>
                  </div>
                  <div className="col-span-2 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                    <span className="text-muted-foreground">PO aktif / diajukan</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums">
                      {fmt.format(item.poActiveQty)} / {fmt.format(item.poPendingQty)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Order antre</span>
                    <span className={`shrink-0 font-mono font-semibold tabular-nums ${item.pendingOrderQty > 0 ? "text-warning" : ""}`}>
                      {fmt.format(item.pendingOrderQty)} {item.unit}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Stok efektif bersih</span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums">
                      {fmt.format(item.totalStock + item.poActiveQty - item.pendingOrderQty)} {item.unit}
                    </span>
                  </div>
                </div>
              </section>

              {/* Sinyal Gacor */}
              {showCost && item.gacorSignal && (
                <section className="rounded-xl border border-border bg-background/50 p-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[12.5px] font-semibold text-foreground">
                      Sinyal Iklan Gacor (7 Hari Settled)
                    </h3>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Umur iklan {item.gacorSignal.adAgeDays} hr
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
                    {[
                      { label: "Adv. Profit 7h", amount: item.gacorSignal.settledAp7d },
                      { label: "Spend 7h", amount: item.gacorSignal.settledSpend7d },
                      {
                        label: "Status Settled",
                        text: item.gacorSignal.settledIncomplete ? "Belum lengkap" : "Lengkap",
                      },
                      { label: "Spend 3h", amount: item.gacorSignal.spendRecent3d },
                    ].map((row) => (
                      <div key={row.label} className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{row.label}</span>
                        <span
                          title={typeof row.amount === "number" ? formatRpCurrency(row.amount, false) : undefined}
                          className="shrink-0 whitespace-nowrap font-mono font-semibold tabular-nums"
                        >
                          {row.text ?? (row.amount !== null && row.amount !== undefined ? formatRpCurrency(row.amount, true) : "–")}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Riwayat PO Terakhir */}
              {showCost && (
                <section className="space-y-2">
                  <h3 className="text-[12.5px] font-semibold text-foreground">
                    Riwayat Pembelian Terakhir
                  </h3>
                  {historyLoading ? (
                    <div className="flex items-center gap-2 rounded-xl border border-border p-3 text-[12px] text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      Memuat riwayat PO…
                    </div>
                  ) : historyError ? (
                    <div className="rounded-xl border border-danger-border bg-danger-muted/50 p-3 text-[12px] text-danger">
                      Gagal memuat riwayat PO produk ini.
                    </div>
                  ) : history.length === 0 ? (
                    <div className="rounded-xl border border-border p-3 text-[12px] text-muted-foreground">
                      Belum ada riwayat Purchase Order.
                    </div>
                  ) : (
                    <div className="divide-y divide-border/70 rounded-xl border border-border bg-card">
                      {history.map((po) => (
                        <div
                          key={po.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-foreground">
                                {po.poNumber}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                · {formatDate(po.date)}
                              </span>
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {po.supplier} · {PO_STATUS_LABEL[po.status] ?? po.status}
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <div className="font-semibold text-foreground">
                              {fmt.format(po.receivedQty ?? po.quantity)} pcs
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              Rp {formatRp(po.adjustedPrice ?? po.buyPrice)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>

            <SheetFooter className="border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-2">
                {canBuildPo && item.orderQty > 0 && (
                  <Link
                    href={`/pembelian?tab=perlu-beli&select=${item.productId}`}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    <ShoppingBag className="size-4" aria-hidden="true" />
                    Buat PO ({fmt.format(item.orderQty)} {item.unit})
                  </Link>
                )}
                {canToggleReorder && (
                  <Button
                    variant="outline"
                    disabled={isUpdatingReorder}
                    onClick={() => onToggleReorder(item, item.reorderEnabled === false)}
                    className="h-9 rounded-[10px] px-3 text-[13px]"
                  >
                    {isUpdatingReorder ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : item.reorderEnabled === false ? (
                      <Play className="mr-1.5 size-3.5" />
                    ) : (
                      <Pause className="mr-1.5 size-3.5" />
                    )}
                    {item.reorderEnabled === false ? "Aktifkan Restock" : "Stop Restock"}
                  </Button>
                )}
                {canViewProducts && (
                  <Link
                    href={`/products/${item.productId}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-border bg-card px-3 text-[13px] font-medium text-foreground hover:bg-secondary"
                  >
                    Detail Produk
                    <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

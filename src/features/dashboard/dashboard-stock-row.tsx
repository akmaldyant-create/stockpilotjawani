"use client";

import Link from "next/link";
import {
  Loader2,
  Pause,
  Play,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import { computeDoi, getItemHpp } from "@/domains/rop/dashboard-metrics";
import { formatRp } from "@/lib/format";
import {
  STAGE_BADGE_META,
  STATUS_BADGE_META,
  whBreakdown,
  type RopResult,
} from "./types";

interface DashboardStockRowProps {
  item: RopResult;
  hppMap: Record<string, number>;
  isBuyMode: boolean;
  isSlowMode: boolean;
  isDeadMode: boolean;
  isInactiveMode: boolean;
  showCheckboxes: boolean;
  showCost: boolean;
  canBuildPo: boolean;
  canToggleReorder: boolean;
  isSelected: boolean;
  isUpdating: boolean;
  onToggleSelect: (productId: string) => void;
  onToggleReorder: (item: RopResult, nextEnabled: boolean) => void;
  onSelectItem: (item: RopResult) => void;
}

const fmt = new Intl.NumberFormat("id-ID");

export function DashboardStockRow({
  item,
  hppMap,
  isBuyMode,
  isSlowMode,
  isDeadMode,
  isInactiveMode,
  showCheckboxes,
  showCost,
  canBuildPo,
  canToggleReorder,
  isSelected,
  isUpdating,
  onToggleSelect,
  onToggleReorder,
  onSelectItem,
}: DashboardStockRowProps) {
  const badge = STATUS_BADGE_META[item.status];
  const stageMeta = STAGE_BADGE_META[item.stage];
  const doi = computeDoi(item);
  const hpp = getItemHpp(item.productId, hppMap);
  const stockVal = item.totalStock * hpp;
  const orderVal = item.orderQty * hpp;
  const criticalDoi = item.smartAvg > 0 && doi <= item.effectiveLeadTimeDays;

  return (
    <TableRow
      onClick={() => onSelectItem(item)}
      className={`cursor-pointer border-border/50 transition-colors ${
        isSelected ? "bg-accent/70 hover:bg-accent" : "hover:bg-secondary/45"
      }`}
    >
      {showCheckboxes && (
        <TableCell
          className="pl-3"
          onClick={(e) => {
            e.stopPropagation();
            if (item.orderQty > 0) onToggleSelect(item.productId);
          }}
        >
          {item.orderQty > 0 ? (
            <button
              type="button"
              aria-label={`Pilih ${item.sku}`}
              aria-pressed={isSelected}
              className={`flex h-[17px] w-[17px] items-center justify-center rounded-[5px] border text-[11px] ${
                isSelected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card"
              }`}
            >
              {isSelected ? "✓" : ""}
            </button>
          ) : null}
        </TableCell>
      )}

      <TableCell className="max-w-[260px] whitespace-normal">
        <div className="line-clamp-1 text-[13px] font-semibold text-foreground">{item.name}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground">
          <span className="text-[var(--bos-accent)]">{item.sku}</span>
          <span>·</span>
          <span>{whBreakdown(item.stockByWarehouse)}</span>
        </div>
      </TableCell>

      <TableCell>
        <Badge variant={stageMeta.variant} className="text-[10.5px]">
          {stageMeta.label}
        </Badge>
      </TableCell>

      <TableCell className="text-right">
        <div
          className={`font-mono text-[12.5px] font-semibold tabular-nums ${
            item.totalStock <= 0 ? "text-danger" : "text-foreground"
          }`}
        >
          {fmt.format(item.totalStock)}
        </div>
        {(item.poActiveQty > 0 || item.poPendingQty > 0 || item.pendingOrderQty > 0) && (
          <div className="mt-0.5 flex flex-wrap justify-end gap-1 font-mono text-[10px]">
            {item.poActiveQty > 0 && (
              <span className="text-info">+{fmt.format(item.poActiveQty)} PO</span>
            )}
            {item.pendingOrderQty > 0 && (
              <span className="text-warning">-{fmt.format(item.pendingOrderQty)} antre</span>
            )}
            {item.poPendingQty > 0 && (
              <span className="text-muted-foreground">({fmt.format(item.poPendingQty)} diajukan)</span>
            )}
          </div>
        )}
      </TableCell>

      {isBuyMode && (
        <>
          <TableCell className="text-right font-mono text-[12px] tabular-nums text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              {item.smartAvg > 0 ? item.smartAvg.toFixed(1) : "–"}
              {item.momentum === "rising" && (
                <TrendingUp className="size-3 text-success" aria-label="Tren naik" />
              )}
              {item.momentum === "falling" && (
                <TrendingDown className="size-3 text-warning" aria-label="Tren turun" />
              )}
            </span>
          </TableCell>
          <TableCell className="text-right font-mono text-[12px] tabular-nums">
            {item.smartAvg > 0 ? (
              <div>
                <span className={criticalDoi ? "font-bold text-danger" : "text-foreground"}>
                  {doi} hr
                </span>
                <div className="text-[10px] text-muted-foreground">
                  LT {item.effectiveLeadTimeDays} hr
                </div>
              </div>
            ) : (
              <span className="text-muted-foreground">–</span>
            )}
          </TableCell>
          <TableCell className="text-right">
            {item.orderQty > 0 ? (
              <div>
                <span className="font-mono text-[12.5px] font-bold text-danger tabular-nums">
                  {fmt.format(item.orderQty)}
                </span>
                {showCost && hpp > 0 && (
                  <div className="font-mono text-[10px] text-muted-foreground tabular-nums">
                    Rp {formatRp(orderVal)}
                  </div>
                )}
              </div>
            ) : (
              <span className="text-muted-foreground">–</span>
            )}
          </TableCell>
        </>
      )}

      {isSlowMode && (
        <>
          <TableCell className="text-right font-mono text-[12px] tabular-nums text-muted-foreground">
            <span>{item.avg7d.toFixed(1)}</span>
            <span className="mx-1 text-border">/</span>
            <span>{item.avg30d.toFixed(1)}</span>
          </TableCell>
          <TableCell className="text-right font-mono text-[12px] font-semibold text-warning tabular-nums">
            {doi >= 999 ? "∞" : `${doi} hr`}
          </TableCell>
        </>
      )}

      {(isDeadMode || isInactiveMode) && (
        <TableCell className="text-right font-mono text-[12px] text-muted-foreground tabular-nums">
          {item.avg30d.toFixed(1)} / hr
        </TableCell>
      )}

      {!isBuyMode && !isSlowMode && !isDeadMode && !isInactiveMode && (
        <>
          <TableCell className="text-right font-mono text-[12px] text-muted-foreground tabular-nums">
            {item.smartAvg > 0 ? item.smartAvg.toFixed(1) : "–"}
          </TableCell>
          <TableCell className="text-right font-mono text-[12px] text-muted-foreground tabular-nums">
            {item.smartAvg > 0 ? `${doi} hr` : item.totalStock > 0 ? "∞" : "–"}
          </TableCell>
        </>
      )}

      {showCost && !isBuyMode && !isInactiveMode && (
        <TableCell className="text-right font-mono text-[12px] font-semibold tabular-nums">
          {hpp > 0 ? (
            <span className={isDeadMode ? "text-danger" : "text-foreground"}>
              Rp {formatRp(stockVal)}
            </span>
          ) : item.totalStock > 0 ? (
            <span className="text-[11px] font-normal text-warning">Tanpa HPP</span>
          ) : (
            <span className="text-muted-foreground">–</span>
          )}
        </TableCell>
      )}

      <TableCell>
        <div className="flex flex-wrap items-center gap-1">
          <Badge className={`${badge.className} h-5 gap-1.5 px-2 text-[10.5px]`}>
            <span className={`size-1.5 rounded-full ${badge.dotClass}`} />
            {badge.label}
          </Badge>
          {item.isOutOfStock && item.status === "REORDER" && (
            <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">Habis</Badge>
          )}
          {item.isOutOfStock && item.status === "HEALTHY" && item.poActiveQty > 0 && (
            <Badge variant="info" className="h-5 px-1.5 text-[10px]">PO jalan</Badge>
          )}
          {item.isNewProduct && (
            <Badge variant="info" className="h-5 px-1.5 text-[10px]">Produk baru</Badge>
          )}
          {!item.reorderEnabled && (
            <Badge variant="violet" className="h-5 px-1.5 text-[10px]">Stop restock</Badge>
          )}
          {!item.reorderEnabled && item.orderQty > 0 && (
            <Badge variant="warning" className="h-5 px-1.5 text-[10px]">Tutup antre</Badge>
          )}
          {item.adOffHint && (
            <Badge variant="warning" className="h-5 px-1.5 text-[10px]">Iklan mati?</Badge>
          )}
          {item.resumeHint && (
            <Badge variant="info" className="h-5 px-1.5 text-[10px]">Ada jualan</Badge>
          )}
        </div>
      </TableCell>

      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
        <div className="inline-flex items-center justify-end gap-1.5">
          {canBuildPo && item.orderQty > 0 && (
            <Link
              href={`/pembelian?tab=perlu-beli&select=${item.productId}`}
              className="inline-flex h-[28px] items-center gap-1 rounded-lg bg-primary px-2.5 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              <ShoppingBag className="size-3" aria-hidden="true" />
              Beli
            </Link>
          )}
          {canToggleReorder && (
            <Button
              size="sm"
              variant="outline"
              disabled={isUpdating}
              aria-label={item.reorderEnabled === false ? "Aktifkan restock" : "Stop restock"}
              onClick={() => onToggleReorder(item, item.reorderEnabled === false)}
              className="h-[28px] px-2 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {isUpdating ? (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              ) : item.reorderEnabled === false ? (
                <Play className="size-3" aria-hidden="true" />
              ) : (
                <Pause className="size-3" aria-hidden="true" />
              )}
              <span className="ml-1">{item.reorderEnabled === false ? "Aktifkan" : "Stop"}</span>
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

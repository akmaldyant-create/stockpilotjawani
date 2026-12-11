"use client";

import Link from "next/link";
import {
  ShoppingBag,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { InfoTip } from "@/components/info-tip";
import { TableCell, TableRow } from "@/components/ui/table";
import { computeDoi, getItemHpp } from "@/domains/rop/dashboard-metrics";
import { formatRp } from "@/lib/format";
import {
  STAGE_BADGE_META,
  STATUS_BADGE_META,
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
  showActionCol: boolean;
  showCost: boolean;
  canBuildPo: boolean;
  isSelected: boolean;
  onToggleSelect: (productId: string) => void;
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
  showActionCol,
  showCost,
  canBuildPo,
  isSelected,
  onToggleSelect,
  onSelectItem,
}: DashboardStockRowProps) {
  const badge = STATUS_BADGE_META[item.status];
  const stageMeta = STAGE_BADGE_META[item.stage];
  const doi = computeDoi(item);
  const hpp = getItemHpp(item.productId, hppMap);
  const stockVal = item.totalStock * hpp;
  const orderVal = item.orderQty * hpp;
  const criticalDoi = item.smartAvg > 0 && doi <= item.effectiveLeadTimeDays;
  const isTutupAntre = item.pendingOnly || !item.reorderEnabled || item.stage === "IKLAN_MATI";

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
        <div className="mt-0.5 font-mono text-[10.5px] text-[var(--bos-accent)]">
          {item.sku}
        </div>
      </TableCell>

      <TableCell>
        {item.isConsumable ? (
          <Badge variant="info" className="text-[10.5px]">
            Kemasan
          </Badge>
        ) : (
          <Badge variant={stageMeta.variant} className="text-[10.5px]">
            {stageMeta.label}
          </Badge>
        )}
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
              <span className="text-info">+{fmt.format(item.poPendingQty)} diajukan</span>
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
              <InfoTip tip={`Lead time efektif: ${item.effectiveLeadTimeDays} hari`}>
                <span className={`cursor-help ${criticalDoi ? "font-bold text-danger" : "text-foreground"}`}>
                  {doi} hr
                </span>
              </InfoTip>
            ) : (
              <span className="text-muted-foreground">–</span>
            )}
          </TableCell>
          <TableCell className="text-right">
            {item.orderQty > 0 ? (
              <div>
                <div className="inline-flex items-center justify-end">
                  <span className={`font-mono text-[12.5px] font-bold tabular-nums ${isTutupAntre ? "text-warning" : "text-danger"}`}>
                    {fmt.format(item.orderQty)}
                  </span>
                  {isTutupAntre && (
                    <InfoTip
                      tip={
                        item.stage === "IKLAN_MATI"
                          ? "Iklan mati — beli pas tutup order antre tanpa forecast"
                          : "Tanpa forecast — beli pas tutup order antre"
                      }
                    >
                      <span className="ml-1 inline-flex cursor-help rounded bg-warning-muted px-1 py-0.5 text-[9.5px] font-medium text-warning">
                        Antre
                      </span>
                    </InfoTip>
                  )}
                </div>
                {showCost && (
                  hpp > 0 ? (
                    <div className="font-mono text-[10px] text-muted-foreground tabular-nums">
                      Rp {formatRp(orderVal)}
                    </div>
                  ) : (
                    <div className="text-[10px] font-medium text-warning">
                      Tanpa HPP
                    </div>
                  )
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
          {item.isOutOfStock && item.status === "REORDER" ? (
            <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">Habis</Badge>
          ) : item.adOffHint ? (
            <Badge variant="warning" className="h-5 px-1.5 text-[10px]">Iklan mati?</Badge>
          ) : item.isOutOfStock && item.status === "HEALTHY" && item.poActiveQty + item.poPendingQty > 0 ? (
            <Badge variant="info" className="h-5 px-1.5 text-[10px]">PO jalan</Badge>
          ) : item.isNewProduct ? (
            <Badge variant="info" className="h-5 px-1.5 text-[10px]">Produk baru</Badge>
          ) : null}
        </div>
      </TableCell>

      {showActionCol && (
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
          </div>
        </TableCell>
      )}
    </TableRow>
  );
}

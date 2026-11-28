"use client";

import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { formatRp } from "@/lib/format";
import type { ActiveStatusFilter, PoStats, RopItem, Tab } from "./types";

interface PembelianSummaryStripProps {
  canManage: boolean;
  canViewApproval: boolean;
  showCost: boolean;
  activeTab: Tab;
  activeStatusFilter: ActiveStatusFilter;
  needToBuy: RopItem[];
  hppMap: Record<string, number>;
  poStats: PoStats;
  onSelectNeedToBuy: () => void;
  onSelectPoStatus: (status: ActiveStatusFilter) => void;
}

const fmt = new Intl.NumberFormat("id-ID");

export function PembelianSummaryStrip({
  canManage,
  canViewApproval,
  showCost,
  activeTab,
  activeStatusFilter,
  needToBuy,
  hppMap,
  poStats,
  onSelectNeedToBuy,
  onSelectPoStatus,
}: PembelianSummaryStripProps) {
  const totalNeedQty = needToBuy.reduce((s, r) => s + r.orderQty, 0);
  const needToBuyValue = needToBuy.reduce(
    (s, r) => s + r.orderQty * (hppMap[r.productId] ?? 0),
    0,
  );

  const activeBox = "border-[var(--bos-accent)] bg-[var(--bos-accent-bg)]/55";
  const idleBox = "border-border bg-card hover:bg-secondary/40";
  const cardBase =
    "flex flex-col justify-between rounded-2xl border p-3.5 text-left shadow-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {canManage ? (
        <button
          type="button"
          onClick={onSelectNeedToBuy}
          aria-pressed={activeTab === "perlu-beli"}
          className={`${cardBase} ${activeTab === "perlu-beli" ? activeBox : idleBox}`}
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            <span className="size-2 shrink-0 rounded-full bg-danger-solid" />
            Perlu Dibeli
          </span>
          <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
            {fmt.format(needToBuy.length)}{" "}
            <span className="font-sans text-[12px] font-medium text-muted-foreground">SKU</span>
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
            {showCost && needToBuyValue > 0
              ? `Est. Rp ${formatRp(needToBuyValue)}`
              : `${fmt.format(totalNeedQty)} unit`}
          </p>
        </button>
      ) : (
        <Card className="py-0">
          <CardContent className="flex h-full flex-col justify-between p-3.5">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
              <span className="size-2 shrink-0 rounded-full bg-neutral-solid" />
              PO Aktif
            </span>
            <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
              {fmt.format(poStats.pendingApproval + poStats.approved + poStats.active)}{" "}
              <span className="font-sans text-[12px] font-medium text-muted-foreground">PO</span>
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">Sedang berjalan</p>
          </CardContent>
        </Card>
      )}

      {canViewApproval ? (
        <Link href="/approval" className={`${cardBase} ${idleBox}`}>
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            <span className="size-2 shrink-0 rounded-full bg-violet-solid" />
            Menunggu Persetujuan
          </span>
          <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
            {fmt.format(poStats.pendingApproval)}{" "}
            <span className="font-sans text-[12px] font-medium text-muted-foreground">PO</span>
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Menunggu dicek advertiser</p>
        </Link>
      ) : (
        <button
          type="button"
          onClick={() => onSelectPoStatus("PENDING_APPROVAL")}
          aria-pressed={activeTab === "sudah-beli" && activeStatusFilter === "PENDING_APPROVAL"}
          className={`${cardBase} ${
            activeTab === "sudah-beli" && activeStatusFilter === "PENDING_APPROVAL"
              ? activeBox
              : idleBox
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            <span className="size-2 shrink-0 rounded-full bg-violet-solid" />
            Menunggu Persetujuan
          </span>
          <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
            {fmt.format(poStats.pendingApproval)}{" "}
            <span className="font-sans text-[12px] font-medium text-muted-foreground">PO</span>
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Menunggu dicek advertiser</p>
        </button>
      )}

      <button
        type="button"
        onClick={() => onSelectPoStatus("ORDERED")}
        aria-pressed={activeTab === "sudah-beli" && activeStatusFilter === "ORDERED"}
        className={`${cardBase} ${
          activeTab === "sudah-beli" && activeStatusFilter === "ORDERED" ? activeBox : idleBox
        }`}
      >
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
          <span className="size-2 shrink-0 rounded-full bg-info-solid" />
          Belum Dibayar
        </span>
        <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
          {fmt.format(poStats.ordered)}{" "}
          <span className="font-sans text-[12px] font-medium text-muted-foreground">PO</span>
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Siap diproses finance</p>
      </button>

      <button
        type="button"
        onClick={() => onSelectPoStatus("PAID")}
        aria-pressed={activeTab === "sudah-beli" && activeStatusFilter === "PAID"}
        className={`${cardBase} ${
          activeTab === "sudah-beli" && activeStatusFilter === "PAID" ? activeBox : idleBox
        }`}
      >
        <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
          <span className="size-2 shrink-0 rounded-full bg-warning-solid" />
          Menunggu Barang Datang
        </span>
        <p className="mt-1 font-mono text-[20px] font-semibold tracking-tight text-foreground tabular-nums">
          {fmt.format(poStats.paid)}{" "}
          <span className="font-sans text-[12px] font-medium text-muted-foreground">PO</span>
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Sudah bayar · siap diterima</p>
      </button>
    </div>
  );
}

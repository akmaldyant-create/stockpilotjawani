"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type {
  RecentOverridePoRow,
  TopStuckPoRow,
} from "@/domains/inventory-health/types";
import { formatDate, formatRp } from "@/lib/format";

interface SupplierPoTabsProps {
  topStuckPos: TopStuckPoRow[];
  recentOverrides: RecentOverridePoRow[];
}

const fmt = new Intl.NumberFormat("id-ID");
const DEFAULT_LIMIT = 8;

export function SupplierPoTabs({
  topStuckPos,
  recentOverrides,
}: SupplierPoTabsProps) {
  const [showAllStuck, setShowAllStuck] = useState(false);
  const [showAllOverrides, setShowAllOverrides] = useState(false);

  const visibleStuck = showAllStuck ? topStuckPos : topStuckPos.slice(0, DEFAULT_LIMIT);
  const visibleOverrides = showAllOverrides
    ? recentOverrides
    : recentOverrides.slice(0, DEFAULT_LIMIT);

  return (
    <Card className="overflow-hidden py-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/45 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[13.5px] font-semibold text-foreground">
            PO Nyangkut &amp; Override
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {topStuckPos.length} nyangkut · {recentOverrides.length} override
          </span>
        </div>

        <Link
          href="/pembelian?tab=supplier"
          className="text-[12px] font-medium text-[var(--bos-accent)] hover:underline"
        >
          Performa Supplier →
        </Link>
      </div>

      <CardContent className="p-0">
        <div className="grid grid-cols-1 divide-y divide-border lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          <div className="p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-foreground">
                PO Nyangkut
              </h3>
              <span className="font-mono text-[11px] text-muted-foreground">
                {topStuckPos.length} item
              </span>
            </div>
            {topStuckPos.length === 0 ? (
              <p className="py-6 text-center text-[12px] text-muted-foreground">
                Tidak ada PO nyangkut.
              </p>
            ) : (
              <>
                <div className="divide-y divide-border/70 rounded-xl border border-border">
                  {visibleStuck.map((row) => (
                    <Link
                      key={`${row.poId}-${row.productId}`}
                      href={`/products/${row.productId}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-[12px] transition-colors hover:bg-secondary/50"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-[var(--bos-accent)]">
                            {row.sku}
                          </span>
                          <span className="truncate font-medium text-foreground">{row.name}</span>
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {row.poNumber} · {row.supplierName} · Terima {formatDate(row.receivedDate, false)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div className="font-semibold text-danger">
                          Rp {formatRp(row.stuckValue)}
                        </div>
                        <div className="text-[10.5px] text-muted-foreground">
                          Laku {fmt.format(row.soldQty)}/{fmt.format(row.receivedQty)} ({row.sellThroughPct.toFixed(0)}%)
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
                {topStuckPos.length > DEFAULT_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setShowAllStuck((prev) => !prev)}
                    className="mt-2 text-[11.5px] font-medium text-[var(--bos-accent)] hover:underline"
                  >
                    {showAllStuck ? "Ringkas" : `Lihat semua (${topStuckPos.length})`}
                  </button>
                )}
              </>
            )}
          </div>

          <div className="p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-foreground">
                PO Override
              </h3>
              <span className="font-mono text-[11px] text-muted-foreground">
                {recentOverrides.length} PO
              </span>
            </div>
            {recentOverrides.length === 0 ? (
              <p className="py-6 text-center text-[12px] text-muted-foreground">
                Belum ada PO override.
              </p>
            ) : (
              <>
                <div className="divide-y divide-border/70 rounded-xl border border-border">
                  {visibleOverrides.map((row) => (
                    <Link
                      key={row.poId}
                      href={row.status === "PENDING_APPROVAL" ? "/approval" : "/pembelian?tab=sudah-beli"}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-[12px] transition-colors hover:bg-secondary/50"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-foreground">
                            {row.poNumber}
                          </span>
                          <Badge
                            variant={row.source === "TAGGED" ? "danger" : "warning"}
                            className="h-4 px-1.5 text-[10px]"
                          >
                            {row.source === "TAGGED" ? "Override" : "0-Sales 7h"}
                          </Badge>
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {row.requester}: {row.reason}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div className="font-semibold text-foreground">
                          Rp {formatRp(row.totalValue)}
                        </div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {formatDate(row.orderDate, false)}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
                {recentOverrides.length > DEFAULT_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setShowAllOverrides((prev) => !prev)}
                    className="mt-2 text-[11.5px] font-medium text-[var(--bos-accent)] hover:underline"
                  >
                    {showAllOverrides ? "Ringkas" : `Lihat semua (${recentOverrides.length})`}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

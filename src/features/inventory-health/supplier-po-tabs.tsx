"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  RecentOverridePoRow,
  SupplierLeadRankingRow,
  TopStuckPoRow,
} from "@/domains/inventory-health/types";
import { formatDate, formatRp } from "@/lib/format";

interface SupplierPoTabsProps {
  suppliers: SupplierLeadRankingRow[];
  topStuckPos: TopStuckPoRow[];
  recentOverrides: RecentOverridePoRow[];
}

const fmt = new Intl.NumberFormat("id-ID");

const GRADE_META: Record<
  SupplierLeadRankingRow["grade"],
  { label: string; variant: "success" | "info" | "danger" }
> = {
  FAST: { label: "Cepat (<=3h)", variant: "success" },
  NORMAL: { label: "Normal (<=4h)", variant: "info" },
  SLOW: { label: "Lambat (>4h)", variant: "danger" },
};

export function SupplierPoTabs({
  suppliers,
  topStuckPos,
  recentOverrides,
}: SupplierPoTabsProps) {
  const [activeTab, setActiveTab] = useState<"supplier" | "po">("supplier");

  return (
    <Card className="overflow-hidden py-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/45 px-4 py-2.5">
        <div
          role="tablist"
          aria-label="Detail Supplier dan PO Bermasalah"
          className="inline-flex items-center rounded-lg border border-border bg-card p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "supplier"}
            onClick={() => setActiveTab("supplier")}
            className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors sm:px-3 sm:text-[12px] ${
              activeTab === "supplier"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Lead Time Supplier ({suppliers.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "po"}
            onClick={() => setActiveTab("po")}
            className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors sm:px-3 sm:text-[12px] ${
              activeTab === "po"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            PO Nyangkut &amp; Override ({topStuckPos.length + recentOverrides.length})
          </button>
        </div>

        <Link
          href="/pembelian"
          className="text-[12px] font-medium text-[var(--bos-accent)] hover:underline"
        >
          Pembelian →
        </Link>
      </div>

      <CardContent className="p-0">
        {activeTab === "supplier" ? (
          suppliers.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-muted-foreground">
              Belum ada PO diterima 90 hari terakhir.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[640px] [&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2.5">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Supplier</TableHead>
                    <TableHead className="text-right">PO Diterima (90h)</TableHead>
                    <TableHead className="text-right">Median LT</TableHead>
                    <TableHead className="text-right">P75 LT</TableHead>
                    <TableHead className="text-right">% Telat (&gt;4h)</TableHead>
                    <TableHead className="pr-4 text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {suppliers.slice(0, 20).map((s) => {
                    const meta = GRADE_META[s.grade];
                    return (
                      <TableRow key={s.supplierId} className="hover:bg-secondary/35">
                        <TableCell className="pl-4 font-medium text-foreground">
                          {s.supplierName}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {fmt.format(s.poCount)}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {s.medianDays.toFixed(1)} hr
                        </TableCell>
                        <TableCell className="text-right font-mono font-semibold tabular-nums">
                          {s.p75Days.toFixed(1)} hr
                        </TableCell>
                        <TableCell
                          className={`text-right font-mono tabular-nums ${
                            s.pctLateOver4d >= 40 ? "font-semibold text-danger" : "text-muted-foreground"
                          }`}
                        >
                          {s.pctLateOver4d.toFixed(1)}%
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <Badge variant={meta.variant} className="text-[10.5px]">
                            {meta.label}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )
        ) : (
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
                <div className="divide-y divide-border/70 rounded-xl border border-border">
                  {topStuckPos.slice(0, 8).map((row) => (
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
                <div className="divide-y divide-border/70 rounded-xl border border-border">
                  {recentOverrides.slice(0, 8).map((row) => (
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
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

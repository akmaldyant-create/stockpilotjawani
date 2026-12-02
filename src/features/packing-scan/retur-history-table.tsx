"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, MessageSquareText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { PaginationControls } from "@/components/ui/pagination-controls";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatChannelLabel,
  formatHistoryDateTime,
  getClaimDisplayMeta,
  getReturnReceiptMeta,
  getReturnSlaInfo,
  summarizeHistoryItems,
  type ReturnSlaTone,
} from "./history-formatters";
import type { ReturnRow } from "./retur-detail-drawer";

export type ReturnSortKey = "date" | "claimStatus";

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-35" />;
  return dir === "asc"
    ? <ArrowUp className="ml-1 inline h-3 w-3 text-[var(--bos-accent)]" />
    : <ArrowDown className="ml-1 inline h-3 w-3 text-[var(--bos-accent)]" />;
}

const SLA_TEXT_CLASSES: Record<ReturnSlaTone, string> = {
  success: "text-success",
  warning: "text-warning",
  orange: "text-orange",
  danger: "text-danger",
};

interface ReturHistoryTableProps {
  rows: ReturnRow[];
  loading: boolean;
  page: number;
  totalPages: number;
  total: number;
  sortKey: ReturnSortKey;
  sortDir: "asc" | "desc";
  onChangeSort: (key: ReturnSortKey) => void;
  onPageChange: (page: number) => void;
  onSelectRow: (row: ReturnRow) => void;
}

export function ReturHistoryTable({
  rows,
  loading,
  page,
  totalPages,
  total,
  sortKey,
  sortDir,
  onChangeSort,
  onPageChange,
  onSelectRow,
}: ReturHistoryTableProps) {
  return (
    <Card className="rounded-2xl border border-border/60 overflow-hidden py-0">
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Resi</TableHead>
              <TableHead>Produk</TableHead>
              <TableHead>Penerimaan</TableHead>
              <TableHead
                aria-sort={sortKey === "claimStatus" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                className="cursor-pointer select-none whitespace-nowrap"
                onClick={() => onChangeSort("claimStatus")}
              >
                Klaim &amp; SLA<SortIcon active={sortKey === "claimStatus"} dir={sortDir} />
              </TableHead>
              <TableHead className="hidden lg:table-cell">Diproses</TableHead>
              <TableHead
                aria-sort={sortKey === "date" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                className="cursor-pointer select-none text-right whitespace-nowrap"
                onClick={() => onChangeSort("date")}
              >
                Waktu<SortIcon active={sortKey === "date"} dir={sortDir} />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={6} className="py-8 text-center text-[12.5px] text-muted-foreground">Memuat...</TableCell></TableRow>
            ) : rows.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="py-8 text-center text-[12.5px] text-muted-foreground">Belum ada retur</TableCell></TableRow>
            ) : rows.map((r) => {
              const summary = summarizeHistoryItems(r.items, 2);
              const receipt = getReturnReceiptMeta(r.kind, r.condition);
              const claim = getClaimDisplayMeta(r.channel, r.claimStatus);
              const sla = getReturnSlaInfo(r.createdAt);
              const dt = formatHistoryDateTime(r.createdAt);
              return (
                <TableRow
                  key={`${r.kind}-${r.id}`}
                  tabIndex={0}
                  onClick={() => onSelectRow(r)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectRow(r);
                    }
                  }}
                  className="cursor-pointer transition-colors hover:bg-secondary/45 focus-visible:bg-secondary/45 focus-visible:outline-none"
                >
                  <TableCell>
                    <div className="font-mono text-[12.5px] font-medium text-foreground">{r.resi}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {formatChannelLabel(r.channel)} · {r.warehouseName}
                    </div>
                  </TableCell>
                  <TableCell>
                    {summary.visible.length === 0 ? (
                      <span className="text-[12px] text-muted-foreground">—</span>
                    ) : (
                      <div className="space-y-0.5">
                        {summary.visible.map((item, idx) => (
                          <div key={`${item.sku}-${idx}`} className="font-mono text-[12px]">
                            <span className="text-[var(--bos-accent)]">{item.sku}</span>
                            <span className="ml-1 font-semibold tabular-nums text-foreground">×{item.quantity}</span>
                          </div>
                        ))}
                        {summary.hiddenCount > 0 && (
                          <div className="text-[11px] font-medium text-[var(--bos-accent)]">
                            +{summary.hiddenCount} SKU lainnya
                          </div>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={receipt.variant} className="text-[11px]">
                      {receipt.label}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div>
                      {claim.kind === "badge" ? (
                        <Badge variant={claim.variant} className="max-w-[140px] truncate text-[11px]" title={claim.label}>
                          {claim.label}
                        </Badge>
                      ) : (
                        <span className="text-[12px] text-muted-foreground">{claim.label}</span>
                      )}
                    </div>
                    <div className={`mt-0.5 text-[11px] font-medium tabular-nums ${SLA_TEXT_CLASSES[sla.tone]}`}>
                      {sla.label}
                    </div>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <div className="text-[12.5px] text-foreground">{r.packedByName ?? "—"}</div>
                    {r.notes && (
                      <div className="mt-0.5 flex max-w-[190px] items-center gap-1 text-[11px] text-muted-foreground" title={r.notes}>
                        <MessageSquareText className="size-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{r.notes}</span>
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <div className="text-[12px] text-foreground">{dt.date}</div>
                    {dt.time && <div className="mt-0.5 text-[11px] text-muted-foreground">{dt.time}</div>}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
      <PaginationControls
        page={page}
        totalPages={totalPages}
        total={total}
        limit={50}
        itemLabel="retur"
        disabled={loading}
        onPageChange={onPageChange}
      />
    </Card>
  );
}

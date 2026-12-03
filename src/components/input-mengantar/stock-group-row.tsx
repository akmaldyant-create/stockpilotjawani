"use client";

import { ChevronDown, ChevronRight, PackageX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { TableCell, TableRow } from "@/components/ui/table";
import { STOCK_ISSUE_META, type StokKurangGroup } from "./types";

export function StockGroupRow({
  group,
  isExpanded,
  onToggle,
}: {
  group: StokKurangGroup;
  isExpanded: boolean;
  onToggle: (key: string) => void;
}) {
  const isSkuGroup = group.key.startsWith("sku:");

  return (
    <TableRow
      className={`select-none transition-colors ${
        isExpanded
          ? "bg-[var(--bos-accent-bg)]/55 hover:bg-[var(--bos-accent-bg)]/75"
          : "bg-secondary/45 hover:bg-secondary/75"
      }`}
    >
      <TableCell
        colSpan={5}
        className={`p-0 ${isExpanded ? "border-l-2 border-l-[var(--bos-accent)]" : ""}`}
      >
        <button
          type="button"
          className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left text-[12px] text-foreground outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--bos-accent)]/35"
          onClick={() => onToggle(group.key)}
          aria-expanded={isExpanded}
        >
          {isExpanded ? (
            <ChevronDown className="size-4 shrink-0 text-[var(--bos-accent)]" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <PackageX className="size-3.5 shrink-0 text-danger" aria-hidden="true" />
          <span
            className={
              isSkuGroup
                ? "font-mono text-[12.5px] font-semibold text-foreground"
                : "text-[12.5px] font-semibold text-foreground"
            }
          >
            {group.label}
          </span>
          <Badge variant="neutral" className="font-mono text-[11px] tabular-nums">
            {group.rows.length} order
          </Badge>

          {group.shortages.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
              {group.shortages.map((s) => (
                <span
                  key={`${s.sku}-${s.warehouse}`}
                  className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground"
                >
                  <span>Gudang {s.warehouse}</span>
                  <Badge
                    variant={s.available === 0 ? "danger" : "warning"}
                    className="font-mono text-[11px] tabular-nums"
                  >
                    Butuh {s.needed} · Stok {s.available}
                  </Badge>
                </span>
              ))}
            </div>
          ) : (
            <span className="truncate text-[11.5px] text-muted-foreground sm:ml-auto">
              {STOCK_ISSUE_META[group.issueReason].description}
            </span>
          )}
        </button>
      </TableCell>
    </TableRow>
  );
}

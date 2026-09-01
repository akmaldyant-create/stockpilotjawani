"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

type PaginationControlsProps = {
  page: number;
  totalPages: number;
  total: number;
  limit?: number;
  itemLabel?: string;
  disabled?: boolean;
  onPageChange: (page: number) => void;
};

function visiblePages(page: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const pages = new Set([1, totalPages, page - 1, page, page + 1]);
  const sorted = [...pages].filter((item) => item >= 1 && item <= totalPages).sort((a, b) => a - b);
  const result: Array<number | "ellipsis"> = [];
  for (const item of sorted) {
    const previous = result.at(-1);
    if (typeof previous === "number" && item - previous > 1) result.push("ellipsis");
    result.push(item);
  }
  return result;
}

export function PaginationControls({
  page,
  totalPages,
  total,
  limit = 50,
  itemLabel = "item",
  disabled = false,
  onPageChange,
}: PaginationControlsProps) {
  if (total === 0) return null;
  const start = (page - 1) * limit + 1;
  const end = Math.min(page * limit, total);

  return (
    <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs text-muted-foreground">
        Menampilkan <span className="font-medium text-foreground">{start.toLocaleString("id-ID")}–{end.toLocaleString("id-ID")}</span> dari{" "}
        <span className="font-medium text-foreground">{total.toLocaleString("id-ID")}</span> {itemLabel}
      </p>
      <div className="flex items-center gap-1" aria-label="Navigasi halaman">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="Halaman sebelumnya"
          disabled={disabled || page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft />
        </Button>
        {visiblePages(page, totalPages).map((item, index) =>
          item === "ellipsis" ? (
            <span key={`ellipsis-${index}`} className="w-7 text-center text-xs text-muted-foreground">…</span>
          ) : (
            <Button
              key={item}
              type="button"
              variant={item === page ? "default" : "outline"}
              size="icon-sm"
              aria-label={`Halaman ${item}`}
              aria-current={item === page ? "page" : undefined}
              disabled={disabled}
              onClick={() => onPageChange(item)}
            >
              {item}
            </Button>
          ),
        )}
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="Halaman berikutnya"
          disabled={disabled || page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

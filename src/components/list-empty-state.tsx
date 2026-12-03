"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export function FilterEmptyState({
  noun,
  query,
  onClear,
}: {
  noun: "produk" | "order" | "handler";
  query: string;
  onClear: () => void;
}) {
  const q = query.trim();
  return (
    <div className="flex flex-col items-center gap-2 py-2">
      <p className="text-[12px] text-muted-foreground">
        {q
          ? `Tidak ada ${noun} yang cocok dengan '${q}'`
          : `Tidak ada ${noun} yang cocok dengan filter ini`}
      </p>
      <Button type="button" variant="outline" size="sm" className="h-8 px-3 text-[12px]" onClick={onClear}>
        Hapus filter
      </Button>
    </div>
  );
}

export function NextStepEmptyState({
  lead,
  action,
  href,
}: {
  lead: string;
  action: string;
  href?: string;
}) {
  return (
    <p className="text-[12px] text-muted-foreground">
      {lead}{" "}
      {href ? (
        <Link href={href} className="font-semibold text-primary underline underline-offset-2">
          {action}
        </Link>
      ) : (
        action
      )}
    </p>
  );
}

"use client";

import * as React from "react";
import { Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type SearchInputProps = Omit<React.ComponentProps<"input">, "size" | "type"> & {
  size?: "sm" | "default";
  onClear?: () => void;
  containerClassName?: string;
};

/**
 * Search input seragam dengan ikon Search dan tombol clear opsional.
 */
function SearchInput({
  size = "sm",
  value,
  onClear,
  className,
  containerClassName,
  ...props
}: SearchInputProps) {
  const hasValue = typeof value === "string" ? value.length > 0 : Boolean(value);
  const isDefault = size === "default";

  return (
    <div className={cn("relative", containerClassName)}>
      <Search
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground",
          isDefault ? "left-3 size-4" : "left-2.5 size-3.5"
        )}
      />
      <Input
        type="search"
        value={value}
        className={cn(
          "bg-card [&::-webkit-search-cancel-button]:hidden",
          isDefault
            ? "h-9 rounded-[10px] pl-9 text-[13px]"
            : "h-8 rounded-lg pl-8 text-[12.5px]",
          onClear && hasValue ? "pr-7" : "pr-3",
          className
        )}
        {...props}
      />
      {onClear && hasValue && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Hapus pencarian"
          className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export { SearchInput };

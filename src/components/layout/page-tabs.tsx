"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PageTabItem {
  key: string;
  label: string;
  href?: string;
  active: boolean;
  icon?: LucideIcon;
  count?: number | null;
  badgeTone?: "neutral" | "danger" | "warning";
  activeTone?: "primary" | "warning";
  onClick?: () => void;
}

interface PageTabsProps {
  items: PageTabItem[];
  ariaLabel?: string;
  sticky?: boolean;
  className?: string;
}

/**
 * Standar navigasi tab tingkat-1 (Underline Tab) di dalam halaman StockPilot.
 * Otomatis tidak dirender bila hanya ada 0 atau 1 tab yang tampil untuk role user.
 */
export function PageTabs({ items, ariaLabel = "Navigasi halaman", sticky = false, className }: PageTabsProps) {
  if (items.length <= 1) return null;

  return (
    <div
      className={cn(
        sticky && "sticky -top-4 z-20 -mx-4 bg-background px-4 md:-top-6 md:-mx-6 md:px-6",
        className
      )}
    >
      <nav
        aria-label={ariaLabel}
        className="flex items-center gap-1 border-b border-border overflow-x-auto overflow-y-hidden"
      >
        {items.map((item) => {
          const Icon = item.icon;
          const activeClass =
            item.activeTone === "warning"
              ? "border-warning text-warning"
              : "border-primary text-primary";

          const tabClass = cn(
            "-mb-px inline-flex h-[38px] shrink-0 items-center gap-1.5 border-b-2 px-3.5 text-[13px] font-semibold transition-colors whitespace-nowrap",
            item.active
              ? activeClass
              : "border-transparent text-muted-foreground hover:text-foreground"
          );

          const badge =
            item.count != null ? (
              item.badgeTone === "danger" && item.count > 0 ? (
                <span className="ml-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-destructive px-1.5 font-mono text-[10px] font-semibold text-white">
                  {item.count.toLocaleString("id-ID")}
                </span>
              ) : item.badgeTone === "warning" && item.count > 0 ? (
                <span className="ml-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-warning-muted px-1.5 font-mono text-[10px] font-semibold text-warning border border-warning-border">
                  {item.count.toLocaleString("id-ID")}
                </span>
              ) : (
                <span className="ml-1 font-mono text-[11px] opacity-75">
                  {item.count.toLocaleString("id-ID")}
                </span>
              )
            ) : null;

          if (item.href) {
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                className={tabClass}
              >
                {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
                <span>{item.label}</span>
                {badge}
              </Link>
            );
          }

          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              aria-pressed={item.active}
              className={tabClass}
            >
              {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
              <span>{item.label}</span>
              {badge}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

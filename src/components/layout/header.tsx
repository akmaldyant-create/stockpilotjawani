"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { ChevronRight, Menu } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetTitle,
} from "@/components/ui/sheet";
import { MobileNav } from "./mobile-nav";
import { getBreadcrumbForPath } from "@/lib/nav-items";

export function Header() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const trail = getBreadcrumbForPath(pathname);
  const currentTitle = trail.items[trail.items.length - 1]?.label ?? "StockPilot";

  return (
    <header className="sticky top-0 z-30 flex h-12 md:h-11 items-center gap-3 border-b border-border bg-background/90 backdrop-blur-sm px-4 md:px-6">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          aria-label="Buka menu navigasi"
          className="md:hidden inline-flex items-center justify-center rounded-lg p-1.5 hover:bg-muted"
        >
          <Menu className="h-5 w-5 text-muted-foreground" />
        </SheetTrigger>
        <SheetContent
          side="left"
          className="w-60 p-0 bg-sidebar text-sidebar-foreground [&_[data-slot=sheet-close]]:text-sidebar-foreground [&_[data-slot=sheet-close]:hover]:bg-sidebar-accent [&_[data-slot=sheet-close]:hover]:text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Menu navigasi</SheetTitle>
          <MobileNav onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>

      {/* Mobile: tampilkan judul halaman aktif */}
      <span className="md:hidden truncate text-[13.5px] font-semibold text-foreground">
        {currentTitle}
      </span>

      {/* Desktop: tampilkan breadcrumb lokasi halaman */}
      <nav aria-label="Breadcrumb" className="hidden md:flex min-w-0 items-center gap-1.5 text-[12.5px]">
        {trail.section && (
          <>
            <span className="font-medium text-muted-foreground">{trail.section}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
          </>
        )}
        {trail.items.map((item, idx) => {
          const isLast = idx === trail.items.length - 1;
          return (
            <Fragment key={`${item.label}-${idx}`}>
              {idx > 0 && (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
              )}
              {isLast || !item.href ? (
                <span className="truncate font-semibold text-foreground">{item.label}</span>
              ) : (
                <Link
                  href={item.href}
                  className="truncate font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {item.label}
                </Link>
              )}
            </Fragment>
          );
        })}
      </nav>

      <div className="flex-1" />

      {/* Mobile only: avatar singkat karena sidebar tersembunyi di mobile */}
      {session?.user && (
        <div className="flex md:hidden items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
            {session.user.name?.charAt(0) ?? "U"}
          </div>
        </div>
      )}
    </header>
  );
}

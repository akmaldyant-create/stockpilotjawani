"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { Menu } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetTitle,
} from "@/components/ui/sheet";
import { MobileNav } from "./mobile-nav";

export function Header() {
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-4 border-b border-border bg-background/85 backdrop-blur-sm px-4 md:px-6">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger aria-label="Buka menu navigasi" className="md:hidden inline-flex items-center justify-center rounded-lg p-2 hover:bg-muted">
          <Menu className="h-5 w-5 text-muted-foreground" />
        </SheetTrigger>
        <SheetContent side="left" className="w-60 p-0 bg-sidebar text-sidebar-foreground [&_[data-slot=sheet-close]]:text-sidebar-foreground [&_[data-slot=sheet-close]:hover]:bg-sidebar-accent [&_[data-slot=sheet-close]:hover]:text-sidebar-foreground">
          <SheetTitle className="sr-only">Menu navigasi</SheetTitle>
          <MobileNav onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex-1" />
      {session?.user && (
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
            {session.user.name?.charAt(0) ?? "U"}
          </div>
          <span className="text-sm font-medium text-foreground">
            {session.user.name}
          </span>
        </div>
      )}
    </header>
  );
}

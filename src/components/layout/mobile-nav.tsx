"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LogOut, ChevronDown } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { signOut, useSession } from "next-auth/react";
import { navItems, filterNavForRole, navHrefs, isNavActive } from "@/lib/nav-items";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";

const NAV_FOCUS =
  "outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white";

const ALERT_MAP: Record<string, "pembelian" | "stokMinus" | "mapping" | "pendingApprovals" | "siapDiorder"> = {
  "/pembelian": "siapDiorder",
  "/approval": "pendingApprovals",
  "/inventory": "stokMinus",
  "/mapping": "mapping",
};

export function MobileNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const alerts = useSidebarAlerts();
  const { data: session } = useSession();
  const items = filterNavForRole(navItems, session?.user?.role, session?.user?.allowedFeatures);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  const isActive = (href: string) => isNavActive(pathname, href, navHrefs(items));
  const toggleGroup = (g: string) =>
    setOpenGroups((prev) => {
      const n = new Set(prev);
      if (n.has(g)) n.delete(g); else n.add(g);
      return n;
    });

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <LogoMark className="h-7 w-7 rounded-lg" />
        <span className="font-extrabold text-[15px] tracking-tight text-white">StockPilot</span>
      </div>
      <nav className="flex-1 space-y-px overflow-auto overscroll-contain px-2.5 py-2">
        {items.map((item, idx) => {
          if ("divider" in item) {
            return <div key={`div-${idx}`} className="my-2 border-t border-sidebar-border mx-2" />;
          }

          if ("group" in item) {
            const hasActive = item.children.some((c) => isActive(c.href));
            const open = openGroups.has(item.group) || hasActive;
            const panelId = `mobile-grup-${item.group.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
            return (
              <div key={`grp-${item.group}`}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => toggleGroup(item.group)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[13px] font-medium transition-colors",
                    NAV_FOCUS,
                    hasActive ? "text-white" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <item.icon className="h-4 w-4" />
                  {item.group}
                  <ChevronDown className={cn("ml-auto h-4 w-4 text-white/35 transition-transform", open ? "" : "-rotate-90")} />
                </button>
                <div id={panelId} hidden={!open} className="mt-0.5 space-y-px pl-4">
                    {item.children.map((child) => (
                      <Link
                        key={child.href}
                        href={child.href}
                        onClick={onNavigate}
                        aria-current={isActive(child.href) ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[13px] transition-colors",
                          NAV_FOCUS,
                          isActive(child.href)
                            ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
                            : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                        )}
                      >
                        <child.icon className="h-4 w-4" />
                        {child.label}
                      </Link>
                    ))}
                </div>
              </div>
            );
          }

          const alertKey = ALERT_MAP[item.href];
          const alertCount = alertKey ? alerts[alertKey] : 0;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive(item.href) ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[13px] font-medium transition-colors",
                NAV_FOCUS,
                isActive(item.href)
                  ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
                  : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
              {alertCount > 0 && (
                <span className="ml-auto flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-destructive px-1.5 font-mono text-[10px] font-semibold text-white">
                  {alertCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-sidebar-border p-2">
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="flex w-full items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[13px] font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
        >
          <LogOut className="h-4 w-4" />
          Keluar
        </button>
      </div>
    </div>
  );
}

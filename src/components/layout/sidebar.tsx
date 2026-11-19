"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Power, ChevronDown } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { signOut, useSession } from "next-auth/react";
import { navItems, filterNavForRole, navHrefs, isNavActive } from "@/lib/nav-items";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";

const NAV_FOCUS =
  "outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white";

const ALERT_MAP: Record<string, keyof ReturnType<typeof useSidebarAlerts>> = {
  "/pembelian": "siapDiorder",
  "/approval": "pendingApprovals",
  "/inventory": "stokMinus",
  "/mapping": "mapping",
};

function roleLabel(role?: string) {
  if (!role) return "";
  return role.charAt(0) + role.slice(1).toLowerCase().replace(/_/g, " ");
}

export function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const alerts = useSidebarAlerts(Boolean(session?.user) && session?.user?.role !== "STOCK_VIEWER");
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
    <aside className="hidden md:flex md:w-[218px] md:flex-col md:fixed md:inset-y-0 z-40 bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-2.5 px-[18px] pt-4 pb-3.5">
        <LogoMark className="h-7 w-7 rounded-lg" />
        <span className="font-extrabold text-[16px] tracking-tight text-white">StockPilot</span>
      </div>
      <nav className="flex-1 space-y-px overflow-auto overscroll-contain px-2.5 pb-2.5">
        {items.map((item, idx) => {
          if ("divider" in item) {
            return <div key={`div-${idx}`} className="my-2 border-t border-sidebar-border mx-2" />;
          }

          if ("group" in item) {
            const hasActive = item.children.some((c) => isActive(c.href));
            const open = openGroups.has(item.group) || hasActive;
            const panelId = `sidebar-grup-${item.group.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
            return (
              <div key={`grp-${item.group}`}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => toggleGroup(item.group)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[12.5px] font-medium transition-colors",
                    NAV_FOCUS,
                    hasActive ? "text-white" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <item.icon className="h-[15px] w-[15px]" />
                  {item.group}
                  <ChevronDown className={cn("ml-auto h-3.5 w-3.5 text-white/35 transition-transform", open ? "" : "-rotate-90")} />
                </button>
                <div id={panelId} hidden={!open} className="mt-0.5 space-y-px pl-3.5">
                    {item.children.map((child) => (
                      <Link
                        key={child.href}
                        href={child.href}
                        aria-current={isActive(child.href) ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[12.5px] transition-colors",
                          NAV_FOCUS,
                          isActive(child.href)
                            ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
                            : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                        )}
                      >
                        <child.icon className="h-[14px] w-[14px]" />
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
              aria-current={isActive(item.href) ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[12.5px] font-medium transition-colors",
                NAV_FOCUS,
                isActive(item.href)
                  ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
                  : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              )}
            >
              <item.icon className="h-[15px] w-[15px]" />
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
      <div className="flex items-center gap-2.5 border-t border-sidebar-border px-3 py-[11px]">
        <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklch,var(--primary)_55%,white)] text-[12px] font-bold text-sidebar">
          {(session?.user?.name ?? "U").charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[12px] font-semibold text-white">{session?.user?.name ?? ""}</div>
          <div className="text-[10.5px] text-white/50">{roleLabel(session?.user?.role)}</div>
        </div>
        <button
          type="button"
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="rounded-md p-1.5 text-white/40 transition-colors hover:bg-sidebar-accent hover:text-white"
          title="Keluar"
          aria-label="Keluar"
        >
          <Power className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

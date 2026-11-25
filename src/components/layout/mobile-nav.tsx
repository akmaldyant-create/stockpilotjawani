"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LogOut } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { signOut, useSession } from "next-auth/react";
import { filterNavForRole, isNavActive, type ResolvedNavItem } from "@/lib/nav-items";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";

const NAV_FOCUS =
  "outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white";

function resolveAlertCount(
  item: ResolvedNavItem,
  alerts: ReturnType<typeof useSidebarAlerts>
): number {
  if (!item.alertKey) return 0;
  if (item.alertKey === "pembelian") {
    let total = 0;
    if (item.activeFeatures.includes("pembelian")) total += alerts.siapDiorder;
    if (item.activeFeatures.includes("approval")) total += alerts.pendingApprovals;
    return total;
  }
  if (item.alertKey === "approval") return alerts.pendingApprovals;
  if (item.alertKey === "inventory") return alerts.stokMinus;
  if (item.alertKey === "mapping") return alerts.mapping;
  return 0;
}

export function MobileNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const alerts = useSidebarAlerts(Boolean(session?.user) && session?.user?.role !== "STOCK_VIEWER");
  const { sections, footerItems } = filterNavForRole(
    session?.user?.role,
    session?.user?.allowedFeatures
  );
  const allItems = [...sections.flatMap((s) => s.items), ...footerItems];

  const renderLink = (item: ResolvedNavItem) => {
    const active = isNavActive(pathname, item, allItems);
    const alertCount = resolveAlertCount(item, alerts);
    return (
      <Link
        key={item.id}
        href={item.href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-[9px] px-[11px] py-2 text-[13px] font-medium transition-colors",
          NAV_FOCUS,
          active
            ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
            : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )}
      >
        <item.icon className="h-4 w-4 shrink-0" />
        <span className="truncate">{item.label}</span>
        {alertCount > 0 && (
          <span className="ml-auto flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-destructive px-1.5 font-mono text-[10px] font-semibold text-white">
            {alertCount}
          </span>
        )}
      </Link>
    );
  };

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <LogoMark className="h-7 w-7 rounded-lg" />
        <span className="font-extrabold text-[15px] tracking-tight text-white">StockPilot</span>
      </div>

      <nav aria-label="Navigasi seluler" className="flex-1 overflow-auto overscroll-contain px-2.5 py-2">
        {sections.map((section, idx) => (
          <div key={section.title} className={idx > 0 ? "mt-3.5" : ""}>
            <div className="px-[11px] pb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-white/40">
              {section.title}
            </div>
            <div className="space-y-0.5">
              {section.items.map(renderLink)}
            </div>
          </div>
        ))}
      </nav>

      {footerItems.length > 0 && (
        <div className="border-t border-sidebar-border px-2.5 py-2 space-y-0.5">
          {footerItems.map(renderLink)}
        </div>
      )}

      <div className="border-t border-sidebar-border p-2">
        <button
          type="button"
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

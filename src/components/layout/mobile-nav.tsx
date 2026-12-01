"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LogOut } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { signOut, useSession } from "next-auth/react";
import { filterNavForRole, isNavActive, type ResolvedNavItem } from "@/lib/nav-items";
import { can } from "@/lib/permissions";
import { displayRoleLabel } from "@/lib/roles";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";
import { BOSBOT_HQ_URL, isBosbotDomain } from "@/lib/bosbot-sso";

const NAV_FOCUS =
  "outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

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
  const alerts = useSidebarAlerts(
    Boolean(session?.user) && can(session?.user, "catalog.view")
  );
  const { sections, footerItems } = filterNavForRole(
    session?.user,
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
          "flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] font-medium transition-colors",
          NAV_FOCUS,
          active
            ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
            : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )}
      >
        <item.icon className={cn("h-4 w-4 shrink-0", active && "text-[var(--bos-accent)]")} />
        <span className="truncate">{item.label}</span>
        {alertCount > 0 && (
          <span className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger-muted border border-danger-border px-1.5 font-mono text-[10px] font-semibold text-danger">
            {alertCount}
          </span>
        )}
      </Link>
    );
  };

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 items-center gap-2.5 mx-4 border-b border-sidebar-border">
        <LogoMark className="h-8 w-8 rounded-[9px]" />
        <div className="min-w-0 leading-tight">
          <div className="font-semibold text-[16px] tracking-tight text-foreground">Stokin</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {displayRoleLabel(session?.user?.roleKey ?? session?.user?.role, session?.user?.roleLabel)}
          </div>
        </div>
      </div>

      <nav aria-label="Navigasi seluler" className="flex-1 overflow-auto overscroll-contain px-4 py-3">
        {sections.map((section, idx) => (
          <div key={section.title} className={idx > 0 ? "mt-3" : ""}>
            <div className="px-2 pt-1.5 pb-1.5 text-[12px] font-medium text-muted-foreground">
              {section.title}
            </div>
            <div className="space-y-0.5">
              {section.items.map(renderLink)}
            </div>
          </div>
        ))}
      </nav>

      {footerItems.length > 0 && (
        <div className="border-t border-sidebar-border px-4 py-2 space-y-0.5">
          {footerItems.map(renderLink)}
        </div>
      )}

      <div className="border-t border-sidebar-border p-3 space-y-1">
        <a
          href={`${BOSBOT_HQ_URL}/`}
          className={cn(
            "flex w-full h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors",
            NAV_FOCUS
          )}
        >
          ← Bosbot HQ
        </a>
        <button
          type="button"
          onClick={async () => {
            await fetch("/api/auth/bosbot-sso", { method: "DELETE" }).catch(() => {});
            await signOut({ redirect: false });
            window.location.href = isBosbotDomain(window.location.hostname)
              ? `${BOSBOT_HQ_URL}/`
              : "/login";
          }}
          className={cn(
            "flex w-full h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors",
            NAV_FOCUS
          )}
        >
          <LogOut className="h-4 w-4" />
          Keluar
        </button>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Power } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { signOut, useSession } from "next-auth/react";
import { filterNavForRole, isNavActive, type ResolvedNavItem } from "@/lib/nav-items";
import { ROLE_LABEL, type AppUserRole } from "@/lib/roles";
import { can } from "@/lib/permissions";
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

function roleLabel(role?: string) {
  if (!role) return "";
  if (role in ROLE_LABEL) return ROLE_LABEL[role as AppUserRole];
  return role.charAt(0) + role.slice(1).toLowerCase().replace(/_/g, " ");
}

export function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const role = session?.user?.roleKey ?? session?.user?.role;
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
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] font-medium transition-colors",
          NAV_FOCUS,
          active
            ? "bg-sidebar-primary text-sidebar-primary-foreground font-semibold"
            : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )}
      >
        <item.icon className={cn("h-[17px] w-[17px] shrink-0", active && "text-[var(--bos-accent)]")} />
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
    <aside className="hidden md:flex md:w-[244px] md:flex-col md:fixed md:inset-y-0 z-40 border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-2.5 mx-4 pt-5 pb-4 mb-2 border-b border-sidebar-border">
        <LogoMark className="h-8 w-8 shrink-0 rounded-[9px]" />
        <div className="min-w-0 leading-tight">
          <div className="font-semibold text-[16px] tracking-tight text-foreground">Stokin</div>
          <div className="text-[11px] text-muted-foreground">Inventory</div>
        </div>
      </div>

      <nav aria-label="Navigasi utama" className="flex-1 overflow-auto overscroll-contain px-4 pb-3">
        {sections.map((section, idx) => (
          <div key={section.title} className={idx > 0 ? "mt-3" : ""}>
            <div className="px-2 pt-2 pb-1.5 text-[12px] font-medium text-muted-foreground">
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

      <div className="flex items-center gap-2.5 border-t border-sidebar-border mx-4 py-3">
        <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-[12px] font-semibold text-foreground">
          {(session?.user?.name ?? "U").charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-medium text-foreground">{session?.user?.name ?? ""}</div>
          <div className="text-[11.5px] text-muted-foreground">{roleLabel(role)}</div>
        </div>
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
            "rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground",
            NAV_FOCUS
          )}
          title="Keluar"
          aria-label="Keluar"
        >
          <Power className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

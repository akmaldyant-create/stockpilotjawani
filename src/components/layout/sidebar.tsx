"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LogOut, ChevronDown } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { signOut, useSession } from "next-auth/react";
import { navItems, filterNavForRole } from "@/lib/nav-items";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";

const ALERT_MAP: Record<string, keyof ReturnType<typeof useSidebarAlerts>> = {
  "/pembelian": "siapDiorder",
  "/approval": "pendingApprovals",
  "/inventory": "stokMinus",
  "/mapping": "mapping",
};

export function Sidebar() {
  const pathname = usePathname();
  const alerts = useSidebarAlerts();
  const { data: session } = useSession();
  const items = filterNavForRole(navItems, session?.user?.role, session?.user?.allowedFeatures);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");
  const toggleGroup = (g: string) =>
    setOpenGroups((prev) => {
      const n = new Set(prev);
      if (n.has(g)) n.delete(g); else n.add(g);
      return n;
    });

  return (
    <aside className="hidden md:flex md:w-52 md:flex-col md:fixed md:inset-y-0 z-40 bg-[oklch(0.22_0.05_150)] text-white">
      <div className="flex h-14 items-center gap-2 px-4">
        <LogoMark className="h-7 w-7" />
        <span className="font-semibold text-[15px] tracking-tight">StockPilot</span>
      </div>
      <nav className="flex-1 space-y-0.5 px-2 py-2 overflow-auto">
        {items.map((item, idx) => {
          if ("divider" in item) {
            return <div key={`div-${idx}`} className="my-1.5 border-t border-white/10 mx-2" />;
          }

          if ("group" in item) {
            const hasActive = item.children.some((c) => isActive(c.href));
            const open = openGroups.has(item.group) || hasActive;
            return (
              <div key={`grp-${item.group}`}>
                <button
                  onClick={() => toggleGroup(item.group)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                    hasActive ? "text-white" : "text-white/70 hover:bg-white/10 hover:text-white"
                  )}
                >
                  <item.icon className="h-[15px] w-[15px]" />
                  {item.group}
                  <ChevronDown className={cn("ml-auto h-3.5 w-3.5 transition-transform", open ? "" : "-rotate-90")} />
                </button>
                {open && (
                  <div className="mt-0.5 space-y-0.5 pl-3.5">
                    {item.children.map((child) => (
                      <Link
                        key={child.href}
                        href={child.href}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] transition-colors",
                          isActive(child.href)
                            ? "bg-white/15 text-white font-medium"
                            : "text-white/60 hover:bg-white/10 hover:text-white"
                        )}
                      >
                        <child.icon className="h-[14px] w-[14px]" />
                        {child.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            );
          }

          const alertKey = ALERT_MAP[item.href];
          const alertCount = alertKey ? alerts[alertKey] : 0;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                isActive(item.href)
                  ? "bg-white/15 text-white"
                  : "text-white/70 hover:bg-white/10 hover:text-white"
              )}
            >
              <item.icon className="h-[15px] w-[15px]" />
              {item.label}
              {alertCount > 0 && (
                <span className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">
                  {alertCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-white/10 p-2">
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-white/60 hover:bg-white/10 hover:text-white transition-colors"
        >
          <LogOut className="h-[15px] w-[15px]" />
          Keluar
        </button>
      </div>
    </aside>
  );
}

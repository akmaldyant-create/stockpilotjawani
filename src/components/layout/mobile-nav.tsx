"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LogOut } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { signOut, useSession } from "next-auth/react";
import { navItems, filterNavForRole } from "@/lib/nav-items";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";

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

  return (
    <div className="flex h-full flex-col bg-[oklch(0.22_0.05_150)] text-white">
      <div className="flex h-14 items-center gap-2 px-4">
        <LogoMark className="h-7 w-7" />
        <span className="font-semibold text-[15px] tracking-tight">StockPilot</span>
      </div>
      <nav className="flex-1 space-y-0.5 px-2 py-2 overflow-auto">
        {items.map((item, idx) => {
          if ("divider" in item) {
            return <div key={`div-${idx}`} className="my-1.5 border-t border-white/10 mx-2" />;
          }
          const isActive =
            pathname === item.href || pathname.startsWith(item.href + "/");
          const alertKey = ALERT_MAP[item.href];
          const alertCount = alertKey ? alerts[alertKey] : 0;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors",
                isActive
                  ? "bg-white/15 text-white"
                  : "text-white/70 hover:bg-white/10 hover:text-white"
              )}
            >
              <item.icon className="h-4 w-4" />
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
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-white/60 hover:bg-white/10 hover:text-white transition-colors"
        >
          <LogOut className="h-4 w-4" />
          Keluar
        </button>
      </div>
    </div>
  );
}

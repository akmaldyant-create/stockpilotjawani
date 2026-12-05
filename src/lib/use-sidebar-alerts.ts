"use client";

import { useEffect, useState } from "react";
import type { SidebarAlerts } from "@/lib/sidebar-alerts";
import {
  createSidebarAlertPoller,
  EMPTY_SIDEBAR_ALERTS,
  type SidebarAlertPoller,
} from "@/lib/sidebar-alert-poller";

const POLLER_KEY = "__stockpilotSidebarAlertPoller";

function sharedPoller(): SidebarAlertPoller {
  const host = globalThis as typeof globalThis & { [POLLER_KEY]?: SidebarAlertPoller };
  if (!host[POLLER_KEY]) {
    host[POLLER_KEY] = createSidebarAlertPoller({
      isHidden: () => typeof document === "undefined" || document.hidden,
      fetchAlerts: async () => {
        const res = await fetch("/api/sidebar-alerts");
        if (!res.ok) return null;
        return (await res.json()) as SidebarAlerts;
      },
    });
  }
  return host[POLLER_KEY];
}

export function refreshSidebarAlerts(): Promise<void> {
  return sharedPoller().tick();
}

export function useSidebarAlerts(enabled = true) {
  const [alerts, setAlerts] = useState<SidebarAlerts>(() =>
    enabled ? sharedPoller().snapshot() : EMPTY_SIDEBAR_ALERTS,
  );

  useEffect(() => {
    if (!enabled) return;
    return sharedPoller().subscribe(setAlerts);
  }, [enabled]);

  return alerts;
}

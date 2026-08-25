"use client";

import { useState, useEffect } from "react";

interface SidebarAlerts {
  pembelian: number;
  stokMinus: number;
  mapping: number;
  pendingApprovals: number;
  siapDiorder: number;
}

const REFRESH_INTERVAL = 60_000; // 1 menit

export function useSidebarAlerts(enabled = true) {
  const [alerts, setAlerts] = useState<SidebarAlerts>({ pembelian: 0, stokMinus: 0, mapping: 0, pendingApprovals: 0, siapDiorder: 0 });

  useEffect(() => {
    if (!enabled) return;
    let mounted = true;

    async function fetchAlerts() {
      try {
        const res = await fetch("/api/sidebar-alerts");
        if (res.ok && mounted) {
          setAlerts(await res.json());
        }
      } catch {
        // silent fail
      }
    }

    fetchAlerts();
    const interval = setInterval(fetchAlerts, REFRESH_INTERVAL);
    return () => { mounted = false; clearInterval(interval); };
  }, [enabled]);

  return alerts;
}

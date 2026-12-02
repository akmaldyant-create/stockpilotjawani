import type { SidebarAlerts } from "@/lib/sidebar-alerts";

export const SIDEBAR_ALERT_REFRESH_MS = 180_000;

export const EMPTY_SIDEBAR_ALERTS: SidebarAlerts = {
  pembelian: 0,
  stokMinus: 0,
  mapping: 0,
  pendingApprovals: 0,
  siapDiorder: 0,
};

type Listener = (alerts: SidebarAlerts) => void;

export interface SidebarAlertPollerOptions {
  fetchAlerts: () => Promise<SidebarAlerts | null>;
  isHidden: () => boolean;
  intervalMs?: number;
  minVisibilityRefreshMs?: number;
  now?: () => number;
  schedule?: (callback: () => void, ms: number) => () => void;
  listenVisibility?: (callback: () => void) => () => void;
}

export interface SidebarAlertPoller {
  subscribe: (listener: Listener) => () => void;
  tick: () => Promise<void>;
  onVisibilityChange: () => Promise<void>;
  snapshot: () => SidebarAlerts;
  whenIdle: () => Promise<void>;
}

function defaultSchedule(callback: () => void, ms: number) {
  const id = setInterval(callback, ms);
  return () => clearInterval(id);
}

function defaultListenVisibility(callback: () => void) {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", callback);
  return () => document.removeEventListener("visibilitychange", callback);
}

export function createSidebarAlertPoller(options: SidebarAlertPollerOptions): SidebarAlertPoller {
  const intervalMs = options.intervalMs ?? SIDEBAR_ALERT_REFRESH_MS;
  const minVisibilityRefreshMs = options.minVisibilityRefreshMs ?? intervalMs;
  const getNow = options.now ?? (() => Date.now());
  let current = EMPTY_SIDEBAR_ALERTS;
  const listeners = new Set<Listener>();
  let subscribers = 0;
  let inFlight: Promise<void> | null = null;
  let lastFetchedAt = 0;
  let stopSchedule: (() => void) | null = null;
  let stopVisibility: (() => void) | null = null;

  function refresh(): Promise<void> {
    if (options.isHidden()) return Promise.resolve();
    if (inFlight) return inFlight;

    let finish!: () => void;
    const request = new Promise<void>((resolve) => {
      finish = resolve;
    });
    inFlight = request;

    void (async () => {
      try {
        const next = await options.fetchAlerts();
        if (next) {
          current = next;
          lastFetchedAt = getNow();
          for (const listener of listeners) listener(current);
        }
      } catch {
        // Gagal jaringan tidak mengosongkan badge terakhir.
      } finally {
        if (inFlight === request) inFlight = null;
        finish();
      }
    })();

    return request;
  }

  function handleVisibilityChange(): Promise<void> {
    if (options.isHidden()) return Promise.resolve();
    if (lastFetchedAt > 0 && getNow() - lastFetchedAt < minVisibilityRefreshMs) {
      return Promise.resolve();
    }
    return refresh();
  }

  function ensureStarted() {
    if (stopSchedule) return;
    const schedule = options.schedule ?? defaultSchedule;
    stopSchedule = schedule(() => {
      void refresh();
    }, intervalMs);
    const listen = options.listenVisibility ?? defaultListenVisibility;
    stopVisibility = listen(() => {
      void handleVisibilityChange();
    });
  }

  function stop() {
    stopSchedule?.();
    stopSchedule = null;
    stopVisibility?.();
    stopVisibility = null;
  }

  return {
    snapshot: () => current,
    tick: () => refresh(),
    onVisibilityChange: () => handleVisibilityChange(),
    async whenIdle() {
      while (inFlight) await inFlight;
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(current);
      subscribers += 1;
      if (subscribers === 1) {
        ensureStarted();
        void refresh();
      }
      return () => {
        listeners.delete(listener);
        subscribers -= 1;
        if (subscribers <= 0) {
          subscribers = 0;
          stop();
        }
      };
    },
  };
}

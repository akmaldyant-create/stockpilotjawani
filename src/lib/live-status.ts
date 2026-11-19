"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";

function createLiveStatusStore() {
  let text = "";
  const listeners = new Set<() => void>();
  return {
    get: () => text,
    set: (next: string) => {
      if (text === next) return;
      text = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// Teks live region tidak ikut render pertama (kosong), lalu diumumkan setelah paint.
export function useLiveStatus(message: string) {
  const store = useMemo(() => createLiveStatusStore(), []);
  const text = useSyncExternalStore(store.subscribe, store.get, store.get);
  useEffect(() => {
    store.set(message);
  }, [store, message]);
  return text;
}

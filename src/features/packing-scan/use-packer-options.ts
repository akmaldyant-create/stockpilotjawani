"use client";

import { useEffect, useRef, useState } from "react";

export type PackerFilterOption = {
  id: string;
  name: string;
  warehouseId?: string | null;
};

/**
 * Fetch active Bosbot/Stokin packer options scoped to the selected warehouse.
 */
export function usePackerOptions(
  scope: "packing" | "returns",
  warehouseId: string,
  onSyncValidNames?: (validNames: Set<string>) => void,
): PackerFilterOption[] {
  const [packers, setPackers] = useState<PackerFilterOption[]>([]);
  const onSyncRef = useRef(onSyncValidNames);

  useEffect(() => {
    onSyncRef.current = onSyncValidNames;
  }, [onSyncValidNames]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ scope });
    if (warehouseId && warehouseId !== "all") {
      params.set("warehouseId", warehouseId);
    }

    fetch(`/api/packers?${params}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (controller.signal.aborted || !Array.isArray(data)) return;
        const list = data as PackerFilterOption[];
        setPackers(list);
        onSyncRef.current?.(new Set(list.map((item) => item.name)));
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
      });

    return () => controller.abort();
  }, [scope, warehouseId]);

  return packers;
}

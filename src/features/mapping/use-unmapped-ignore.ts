"use client";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import type { useMappingData } from "./use-mapping-data";

type MappingDataHook = ReturnType<typeof useMappingData>;

export interface IgnoreTargetItem {
  key: string;
  itemName?: string;
  skuInduk?: string;
  namaVariasi?: string;
  pendingRows: number;
}

export function useUnmappedIgnore(data: MappingDataHook) {
  const { channel, tab, debouncedSearch, refreshData } = data;
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<IgnoreTargetItem[] | null>(null);

  useEffect(() => {
    void Promise.resolve().then(() => setSelectedKeys(new Set()));
  }, [channel, tab, debouncedSearch]);

  function toggleKey(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAllVisible(keys: string[], allSelected: boolean) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (allSelected) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  }

  async function patchItems(action: "ignore" | "restore", items: IgnoreTargetItem[]): Promise<boolean> {
    if (items.length === 0) return false;
    setBusy(true);
    try {
      const res =
        channel === "shopee"
          ? await fetch("/api/unmapped-shopee-items", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action,
                items: items.map((i) => ({
                  skuInduk: i.skuInduk ?? "",
                  namaVariasi: i.namaVariasi ?? "",
                })),
              }),
            })
          : await fetch("/api/unmapped-items", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action,
                source: channel,
                itemNames: items.map((i) => i.itemName ?? i.key),
              }),
            });
      if (!res.ok) throw new Error();
      setSelectedKeys(new Set());
      await refreshData();
      return true;
    } catch {
      toast.error(action === "ignore" ? "Gagal mengabaikan item" : "Gagal memulihkan item");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function executeIgnore(items: IgnoreTargetItem[]) {
    const ok = await patchItems("ignore", items);
    if (!ok) return;
    const label = items.length === 1 ? `"${items[0].itemName ?? items[0].skuInduk}"` : `${items.length} item`;
    toast.success(`${label} dipindahkan ke Diabaikan`, {
      action: {
        label: "Batalkan",
        onClick: () => {
          void restoreItems(items);
        },
      },
    });
  }

  function requestIgnore(items: IgnoreTargetItem[]) {
    if (items.length === 0) return;
    const totalPending = items.reduce((sum, i) => sum + i.pendingRows, 0);
    if (totalPending > 0) {
      setPendingConfirm(items);
      return;
    }
    void executeIgnore(items);
  }

  async function confirmPendingIgnore() {
    if (!pendingConfirm) return;
    const items = pendingConfirm;
    setPendingConfirm(null);
    await executeIgnore(items);
  }

  async function restoreItems(items: IgnoreTargetItem[]) {
    const ok = await patchItems("restore", items);
    if (!ok) return;
    const label = items.length === 1 ? `"${items[0].itemName ?? items[0].skuInduk}"` : `${items.length} item`;
    toast.success(`${label} dipulihkan ke Belum Mapping`);
  }

  return {
    selectedKeys,
    setSelectedKeys,
    busy,
    pendingConfirm,
    setPendingConfirm,
    toggleKey,
    toggleAllVisible,
    requestIgnore,
    confirmPendingIgnore,
    restoreItems,
  };
}

"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import type { RopItem, Tab } from "./types";

interface UsePreselectFromQueryOptions {
  canManage: boolean;
  loading: boolean;
  needToBuy: RopItem[];
  setTab: (tab: Tab) => void;
  setSelected: (ids: Set<string>) => void;
}

export function usePreselectFromQuery({
  canManage,
  loading,
  needToBuy,
  setTab,
  setSelected,
}: UsePreselectFromQueryOptions) {
  const appliedRef = useRef(false);

  useEffect(() => {
    if (appliedRef.current || !canManage || loading || typeof window === "undefined") {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const rawSelect = params.get("select");
    if (!rawSelect) {
      appliedRef.current = true;
      return;
    }

    const requestedIds = rawSelect
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (requestedIds.length === 0) {
      appliedRef.current = true;
      return;
    }

    const availableSet = new Set(needToBuy.map((item) => item.productId));
    const matched = requestedIds.filter((id) => availableSet.has(id));

    appliedRef.current = true;
    setTab("perlu-beli");

    if (matched.length > 0) {
      setSelected(new Set(matched));
      toast.info(`${matched.length} SKU dari Dashboard siap dibuat PO — klik Buat PO.`);
    }

    params.delete("select");
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}`;
    window.history.replaceState(null, "", nextUrl);
  }, [canManage, loading, needToBuy, setTab, setSelected]);
}

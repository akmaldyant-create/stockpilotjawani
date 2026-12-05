"use client";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import { historyFieldsForSave, type ScalevHistoryChoice } from "@/lib/scalev-mapping-history";
import {
  MappingChannel,
  ProductLite,
  ShopeeStagedProduct,
  StagedProduct,
} from "./types";
import type { useMappingData } from "./use-mapping-data";

type MappingDataHook = ReturnType<typeof useMappingData>;

export interface EditTarget {
  channel: MappingChannel;
  itemName?: string;
  scalevVariantUniqueId?: string | null;
  skuInduk?: string;
  namaVariasi?: string;
  gudangSku?: string;
  items: ShopeeStagedProduct[];
}

export type DeleteConfirmTarget =
  | { kind: "scalev"; id: string; itemName: string }
  | { kind: "gudang"; id: string; gudangSku: string }
  | { kind: "shopee"; id: string; skuInduk: string; namaVariasi: string };

export function useMappingActions(
  data: MappingDataHook,
  setActiveDropdown: (key: string | null) => void,
  setProductSearch: React.Dispatch<React.SetStateAction<Record<string, string>>>,
) {
  const {
    setUnmatchedItems,
    setUploadedUnmatched,
    setUnmatchedMengantarItems,
    setUnmatchedGudangItems,
    setUnmatchedShopeeItems,
    warehousesList,
    setPendingCounts,
    setPendingShopeeCounts,
    debouncedSearch,
    tab,
    channel,
    refreshData,
  } = data;

  const [qtyInputs, setQtyInputs] = useState<Record<string, number>>({});
  const [shopeeWarehouseInputs, setShopeeWarehouseInputs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [staged, setStaged] = useState<Record<string, StagedProduct[]>>({});
  const [shopeeStaged, setShopeeStaged] = useState<Record<string, ShopeeStagedProduct[]>>({});

  const [selectedItemNames, setSelectedItemNames] = useState<Set<string>>(new Set());
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
  const [bulkStaged, setBulkStaged] = useState<StagedProduct[]>([]);
  const [bulkSaving, setBulkSaving] = useState(false);

  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmTarget | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [historyPrompt, setHistoryPrompt] = useState<
    | { mode: "bulk" }
    | { mode: "edit"; target: EditTarget; draftItems: ShopeeStagedProduct[] }
    | null
  >(null);
  const [historyChoice, setHistoryChoice] = useState<ScalevHistoryChoice>("new-only");
  const [historyFrom, setHistoryFrom] = useState("");
  const [historySaving, setHistorySaving] = useState(false);

  useEffect(() => {
    void Promise.resolve().then(() => setSelectedItemNames(new Set()));
  }, [channel, tab, debouncedSearch]);

  function stageProduct(itemName: string, product: ProductLite) {
    const qtyPerOrder = qtyInputs[itemName] ?? 1;
    setStaged((prev) => {
      const existing = prev[itemName] ?? [];
      if (existing.some((s) => s.productId === product.id)) return prev;
      return { ...prev, [itemName]: [...existing, { productId: product.id, sku: product.sku, name: product.name, qtyPerOrder }] };
    });
    setActiveDropdown(null);
    setProductSearch((s) => { const next = { ...s }; delete next[itemName]; return next; });
    setQtyInputs((s) => { const next = { ...s }; delete next[itemName]; return next; });
  }

  function unstageProduct(itemName: string, productId: string) {
    setStaged((prev) => {
      const filtered = (prev[itemName] ?? []).filter((s) => s.productId !== productId);
      if (filtered.length === 0) { const next = { ...prev }; delete next[itemName]; return next; }
      return { ...prev, [itemName]: filtered };
    });
  }

  function updateStagedQty(itemName: string, productId: string, qty: number) {
    const safeQty = Math.max(1, qty || 1);
    setStaged((prev) => ({
      ...prev,
      [itemName]: (prev[itemName] ?? []).map((s) =>
        s.productId === productId ? { ...s, qtyPerOrder: safeQty } : s,
      ),
    }));
  }

  async function saveItem(itemName: string): Promise<boolean> {
    const items = staged[itemName];
    if (!items || items.length === 0) return false;
    const rowMatch = [...data.unmatchedItems, ...data.unmatchedMengantarItems].find(
      (r) => r.itemName === itemName,
    );
    const scalevVariantUniqueId = rowMatch?.scalevVariantUniqueId ?? null;

    setSaving((s) => ({ ...s, [itemName]: true }));
    try {
      const res = await fetch("/api/scalev-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mappings: items.map((i) => ({
            itemName,
            productId: i.productId,
            qtyPerOrder: i.qtyPerOrder,
            ...(scalevVariantUniqueId ? { scalevVariantUniqueId } : {}),
          })),
        }),
      });
      if (!res.ok) throw new Error();
      const saveResult = await res.json().catch(() => ({}));
      const flushed: number = typeof saveResult.flushed === "number" ? saveResult.flushed : 0;

      setUnmatchedItems((prev) => prev.filter((n) => n.itemName !== itemName));
      setUploadedUnmatched((prev) => prev?.filter((n) => n.itemName !== itemName) ?? null);
      setUnmatchedMengantarItems((prev) => prev.filter((n) => n.itemName !== itemName));
      setPendingCounts((prev) => { const next = { ...prev }; delete next[itemName.toLowerCase().trim()]; return next; });
      setStaged((prev) => { const next = { ...prev }; delete next[itemName]; return next; });
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(itemName)}&source=scalev`, { method: "DELETE" }).catch(() => {});
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(itemName)}&source=mengantar`, { method: "DELETE" }).catch(() => {});

      toast.success(
        flushed > 0
          ? `${items.length} produk di-mapping + ${flushed} data sales lama auto-import`
          : `${items.length} produk di-mapping untuk "${itemName}"`,
      );
      await refreshData();
      return true;
    } catch {
      toast.error("Gagal menyimpan");
      return false;
    } finally {
      setSaving((s) => ({ ...s, [itemName]: false }));
    }
  }

  function openBulkHistoryPrompt() {
    setHistoryChoice("new-only");
    setHistoryFrom("");
    setHistoryPrompt({ mode: "bulk" });
  }

  async function commitBulkMapping(history?: { applyToHistory: boolean; applyFrom: string | null }) {
    if (bulkStaged.length === 0) { toast.error("Pilih minimal satu SKU dulu"); return false; }
    const itemNames = Array.from(selectedItemNames);
    if (itemNames.length === 0) return false;

    setBulkSaving(true);
    try {
      const payload = {
        mappings: itemNames.flatMap((itemName) => {
          const scalevVariantUniqueId =
            data.mappings.find((m) => m.itemName === itemName)?.scalevVariantUniqueId ?? null;
          return bulkStaged.map((s) => ({
            itemName,
            productId: s.productId,
            qtyPerOrder: s.qtyPerOrder,
            ...(scalevVariantUniqueId ? { scalevVariantUniqueId } : {}),
            ...(history ? { applyToHistory: history.applyToHistory, applyFrom: history.applyFrom } : {}),
          }));
        }),
      };
      const res = await fetch("/api/scalev-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error();
      const result = await res.json().catch(() => ({}));
      const total = typeof result.created === "number" ? result.created : payload.mappings.length;
      const flushed = typeof result.flushed === "number" ? result.flushed : 0;
      toast.success(
        flushed > 0
          ? `${total} mapping diproses (${bulkStaged.length} SKU × ${itemNames.length} item) + ${flushed} sales lama auto-import`
          : `${total} mapping diproses (${bulkStaged.length} SKU × ${itemNames.length} item)`,
      );
      setSelectedItemNames(new Set());
      setBulkDialogOpen(false);
      setBulkStaged([]);
      await refreshData();
      return true;
    } catch {
      toast.error("Gagal menyimpan bulk mapping");
      return false;
    } finally {
      setBulkSaving(false);
    }
  }

  async function commitEditScalev(
    target: EditTarget,
    draftItems: ShopeeStagedProduct[],
    history?: { applyToHistory: boolean; applyFrom: string | null },
  ): Promise<boolean> {
    if (!target.itemName || draftItems.length === 0) return false;
    setEditSaving(true);
    try {
      const res = await fetch("/api/scalev-mapping", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemName: target.itemName,
          scalevVariantUniqueId: target.scalevVariantUniqueId ?? null,
          mappings: draftItems.map((i) => ({ productId: i.productId, qtyPerOrder: i.qtyPerOrder })),
          ...(history ? { applyToHistory: history.applyToHistory, applyFrom: history.applyFrom } : {}),
        }),
      });
      if (!res.ok) throw new Error();
      const result = await res.json().catch(() => ({}));
      const flushed = typeof result.flushed === "number" ? result.flushed : 0;
      toast.success(
        flushed > 0
          ? `Mapping "${target.itemName}" diperbarui + ${flushed} sales lama auto-import`
          : `Mapping "${target.itemName}" diperbarui`,
      );
      setEditTarget(null);
      await refreshData();
      return true;
    } catch {
      toast.error("Gagal memperbarui mapping");
      return false;
    } finally {
      setEditSaving(false);
    }
  }

  async function saveEditedMapping(target: EditTarget, draftItems: ShopeeStagedProduct[]) {
    if (draftItems.length === 0) {
      toast.error("Minimal satu produk wajib dipilih");
      return;
    }
    if (target.channel === "scalev" || target.channel === "mengantar") {
      setHistoryChoice("new-only");
      setHistoryFrom("");
      setHistoryPrompt({ mode: "edit", target, draftItems });
      return;
    }
    setEditSaving(true);
    try {
      if (target.channel === "gudang" && target.gudangSku) {
        const res = await fetch("/api/gudang-mapping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ gudangSku: target.gudangSku, productId: draftItems[0].productId }),
        });
        if (!res.ok) throw new Error();
        toast.success(`Mapping "${target.gudangSku}" diperbarui`);
      } else if (target.channel === "shopee" && target.skuInduk) {
        const res = await fetch("/api/shopee-mapping", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            skuInduk: target.skuInduk,
            namaVariasi: target.namaVariasi ?? "",
            mappings: draftItems.map((i) => ({
              productId: i.productId,
              qtyPerOrder: i.qtyPerOrder,
              warehouseId: i.warehouseId,
            })),
          }),
        });
        if (!res.ok) throw new Error();
        toast.success(`Mapping Shopee "${target.skuInduk}" diperbarui`);
      }
      setEditTarget(null);
      await refreshData();
    } catch {
      toast.error("Gagal memperbarui mapping");
    } finally {
      setEditSaving(false);
    }
  }

  async function confirmHistoryPrompt() {
    if (!historyPrompt || historySaving) return;
    const decision = historyFieldsForSave(
      historyPrompt.mode === "bulk" ? "append" : "replace",
      historyChoice,
      historyFrom,
    );
    if (!decision.ok) { toast.error(decision.error); return; }
    setHistorySaving(true);
    const saved =
      historyPrompt.mode === "bulk"
        ? await commitBulkMapping(decision.fields)
        : await commitEditScalev(historyPrompt.target, historyPrompt.draftItems, decision.fields);
    setHistorySaving(false);
    if (saved) setHistoryPrompt(null);
  }

  async function confirmDeleteMapping() {
    if (!deleteConfirm || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const url =
        deleteConfirm.kind === "scalev"
          ? `/api/scalev-mapping/${deleteConfirm.id}`
          : deleteConfirm.kind === "gudang"
            ? `/api/gudang-mapping/${deleteConfirm.id}`
            : `/api/shopee-mapping/${deleteConfirm.id}`;
      const res = await fetch(url, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast.success("Mapping dihapus");
      setDeleteConfirm(null);
      await refreshData();
    } catch {
      toast.error("Gagal menghapus mapping");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function saveGudangMapping(gudangSku: string, productId: string) {
    setSaving((s) => ({ ...s, [gudangSku]: true }));
    try {
      const res = await fetch("/api/gudang-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gudangSku, productId }),
      });
      if (!res.ok) throw new Error();
      setUnmatchedGudangItems((prev) => prev.filter((n) => n.itemName !== gudangSku));
      setActiveDropdown(null);
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(gudangSku)}&source=gudang`, { method: "DELETE" }).catch(() => {});
      toast.success("Mapping gudang disimpan");
      await refreshData();
    } catch { toast.error("Gagal menyimpan"); }
    setSaving((s) => ({ ...s, [gudangSku]: false }));
  }

  function stageShopeeProduct(skuInduk: string, namaVariasi: string, product: ProductLite) {
    const key = `${skuInduk}|${namaVariasi}`;
    const qtyPerOrder = qtyInputs[key] ?? 1;
    const rawWarehouse = shopeeWarehouseInputs[key] ?? "";
    const warehouseId = rawWarehouse && rawWarehouse !== "__scan__" ? rawWarehouse : null;
    const warehouseName = warehouseId ? (warehousesList.find((w) => w.id === warehouseId)?.name || null) : null;
    setShopeeStaged((prev) => {
      const existing = prev[key] ?? [];
      if (existing.some((s) => s.productId === product.id)) return prev;
      return { ...prev, [key]: [...existing, { productId: product.id, sku: product.sku, name: product.name, qtyPerOrder, warehouseId, warehouseName }] };
    });
    setActiveDropdown(null);
    setProductSearch((s) => { const next = { ...s }; delete next[key]; return next; });
    setQtyInputs((s) => { const next = { ...s }; delete next[key]; return next; });
  }

  function unstageShopeeProduct(key: string, productId: string) {
    setShopeeStaged((prev) => {
      const filtered = (prev[key] ?? []).filter((s) => s.productId !== productId);
      if (filtered.length === 0) { const next = { ...prev }; delete next[key]; return next; }
      return { ...prev, [key]: filtered };
    });
  }

  function updateShopeeStagedQty(key: string, productId: string, qty: number) {
    const safeQty = Math.max(1, qty || 1);
    setShopeeStaged((prev) => ({
      ...prev,
      [key]: (prev[key] ?? []).map((s) =>
        s.productId === productId ? { ...s, qtyPerOrder: safeQty } : s,
      ),
    }));
  }

  async function commitShopeeMapping(skuInduk: string, namaVariasi: string) {
    const key = `${skuInduk}|${namaVariasi}`;
    const items = shopeeStaged[key];
    if (!items || items.length === 0) return;
    setSaving((s) => ({ ...s, [key]: true }));
    try {
      let totalFlushed = 0;
      for (const item of items) {
        const res = await fetch("/api/shopee-mapping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ skuInduk, namaVariasi, productId: item.productId, warehouseId: item.warehouseId, qtyPerOrder: item.qtyPerOrder }),
        });
        if (!res.ok) throw new Error();
        const saveResult = await res.json().catch(() => ({}));
        if (typeof saveResult.flushed === "number") totalFlushed += saveResult.flushed;
      }
      setUnmatchedShopeeItems((prev) => prev.filter((u) => !(u.skuInduk === skuInduk && u.namaVariasi === namaVariasi)));
      setShopeeStaged((prev) => { const next = { ...prev }; delete next[key]; return next; });
      setPendingShopeeCounts((prev) => { const next = { ...prev }; delete next[key.toLowerCase()]; return next; });
      fetch(`/api/unmapped-shopee-items?skuInduk=${encodeURIComponent(skuInduk)}&namaVariasi=${encodeURIComponent(namaVariasi)}`, { method: "DELETE" }).catch(() => {});
      toast.success(
        totalFlushed > 0
          ? `${items.length} produk di-mapping + ${totalFlushed} data lama auto-import`
          : `${items.length} produk di-mapping untuk "${skuInduk}"`,
      );
      await refreshData();
    } catch { toast.error("Gagal menyimpan"); }
    setSaving((s) => ({ ...s, [key]: false }));
  }

  return {
    qtyInputs, setQtyInputs,
    shopeeWarehouseInputs, setShopeeWarehouseInputs,
    saving,
    staged, setStaged,
    shopeeStaged, setShopeeStaged,
    selectedItemNames, setSelectedItemNames,
    bulkDialogOpen, setBulkDialogOpen,
    bulkStaged, setBulkStaged,
    bulkSaving,
    editTarget, setEditTarget, editSaving,
    deleteConfirm, setDeleteConfirm, deleteBusy,
    historyPrompt, setHistoryPrompt,
    historyChoice, setHistoryChoice,
    historyFrom, setHistoryFrom,
    historySaving,
    stageProduct, unstageProduct, updateStagedQty,
    saveItem, openBulkHistoryPrompt, confirmHistoryPrompt,
    saveEditedMapping, confirmDeleteMapping,
    saveGudangMapping,
    stageShopeeProduct, unstageShopeeProduct, updateShopeeStagedQty,
    commitShopeeMapping,
  };
}

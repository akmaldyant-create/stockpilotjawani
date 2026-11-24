"use client";

import { useState, useEffect } from "react";
import { toast } from "sonner";
import {
  historyFieldsForSave,
  shouldAskScalevHistory,
  type ScalevHistoryChoice,
} from "@/lib/scalev-mapping-history";
import {
  ProductLite,
  ShopeeStagedProduct,
  StagedProduct,
} from "./types";
import type { useMappingData } from "./use-mapping-data";

type MappingDataHook = ReturnType<typeof useMappingData>;

export function useMappingActions(
  data: MappingDataHook,
  setActiveDropdown: (key: string | null) => void,
  setProductSearch: React.Dispatch<React.SetStateAction<Record<string, string>>>,
) {
  const {
    mappings, setMappings,
    setUnmatchedItems,
    unmatchedVariantIds, setUnmatchedVariantIds,
    setUploadedUnmatched,
    setUnmatchedMengantarItems,
    setGudangMappings,
    setUnmatchedGudangItems,
    shopeeMappings, setShopeeMappings,
    setUnmatchedShopeeItems,
    warehousesList,
    setPendingCounts,
    setPendingShopeeCounts,
    setSearch, debouncedSearch,
    tab, setTab,
    channel,
    fetchSummary, refreshData,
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
  const [replacedItemNames, setReplacedItemNames] = useState<Set<string>>(new Set());
  const [historyPrompt, setHistoryPrompt] = useState<
    { mode: "item"; itemName: string } | { mode: "bulk" } | null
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

  async function commitMapping(
    itemName: string,
    history?: { applyToHistory: boolean; applyFrom: string | null },
  ): Promise<boolean> {
    const items = staged[itemName];
    if (!items || items.length === 0) return false;
    const scalevVariantUniqueId =
      unmatchedVariantIds[itemName] ??
      mappings.find((m) => m.itemName === itemName)?.scalevVariantUniqueId ??
      null;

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
            ...(history ? { applyToHistory: history.applyToHistory, applyFrom: history.applyFrom } : {}),
          })),
        }),
      });
      if (!res.ok) throw new Error();
      const saveResult = await res.json().catch(() => ({}));
      const flushed: number = typeof saveResult.flushed === "number" ? saveResult.flushed : 0;

      setUnmatchedItems((prev) => prev.filter((n) => n !== itemName));
      setUploadedUnmatched((prev) => prev?.filter((n) => n !== itemName) ?? null);
      setUnmatchedMengantarItems((prev) => prev.filter((n) => n !== itemName));
      setUnmatchedVariantIds((prev) => { const next = { ...prev }; delete next[itemName]; return next; });
      setPendingCounts((prev) => { const next = { ...prev }; delete next[itemName.toLowerCase().trim()]; return next; });
      setStaged((prev) => { const next = { ...prev }; delete next[itemName]; return next; });
      setReplacedItemNames((prev) => {
        if (!prev.has(itemName)) return prev;
        const next = new Set(prev);
        next.delete(itemName);
        return next;
      });
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(itemName)}&source=scalev`, { method: "DELETE" }).catch(() => {});
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(itemName)}&source=mengantar`, { method: "DELETE" }).catch(() => {});

      toast.success(
        flushed > 0
          ? `${items.length} produk di-mapping + ${flushed} data sales lama auto-import`
          : `${items.length} produk di-mapping untuk "${itemName}"`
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

  function openHistoryPrompt(prompt: { mode: "item"; itemName: string } | { mode: "bulk" }) {
    setHistoryChoice("new-only");
    setHistoryFrom("");
    setHistoryPrompt(prompt);
  }

  function saveItem(itemName: string) {
    if (shouldAskScalevHistory({
      channel,
      itemName,
      replacedItemNames,
      existingItemNames: mappings.map((m) => m.itemName),
    })) {
      openHistoryPrompt({ mode: "item", itemName });
      return;
    }
    void commitMapping(itemName);
  }

  async function commitBulkMapping(
    history?: { applyToHistory: boolean; applyFrom: string | null },
  ): Promise<boolean> {
    if (bulkStaged.length === 0) { toast.error("Pilih minimal satu SKU dulu"); return false; }
    const itemNames = Array.from(selectedItemNames);
    if (itemNames.length === 0) return false;

    setBulkSaving(true);
    try {
      const payload = {
        mappings: itemNames.flatMap((itemName) => {
          const scalevVariantUniqueId =
            unmatchedVariantIds[itemName] ??
            mappings.find((m) => m.itemName === itemName)?.scalevVariantUniqueId ??
            null;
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
          : `${total} mapping diproses (${bulkStaged.length} SKU × ${itemNames.length} item)`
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
        : await commitMapping(historyPrompt.itemName, decision.fields);
    setHistorySaving(false);
    if (saved) setHistoryPrompt(null);
  }

  async function deleteMapping(id: string, itemName: string) {
    try {
      const res = await fetch(`/api/scalev-mapping/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      const remaining = mappings.filter((m) => m.id !== id);
      setMappings(remaining);
      if (!remaining.some((m) => m.itemName === itemName)) {
        setUnmatchedItems((p) => (p.includes(itemName) ? p : [...p, itemName]));
      }
      toast.success("Mapping dihapus");
      await refreshData();
    } catch { toast.error("Gagal menghapus"); }
  }

  async function editMapping(itemName: string) {
    const existing = mappings.filter((m) => m.itemName === itemName);
    const existingVariantId = existing.find((m) => m.scalevVariantUniqueId)?.scalevVariantUniqueId ?? null;
    try {
      for (const m of existing) {
        const res = await fetch(`/api/scalev-mapping/${m.id}`, { method: "DELETE" });
        if (!res.ok) throw new Error();
      }
      setReplacedItemNames((prev) => new Set(prev).add(itemName));
      setStaged((prev) => ({
        ...prev,
        [itemName]: existing.map((m) => ({
          productId: m.productId, sku: m.product.sku, name: m.product.name, qtyPerOrder: m.qtyPerOrder,
        })),
      }));
      setMappings((prev) => prev.filter((m) => m.itemName !== itemName));
      setUnmatchedItems((prev) => (prev.includes(itemName) ? prev : [...prev, itemName]));
      if (existingVariantId) setUnmatchedVariantIds((prev) => ({ ...prev, [itemName]: existingVariantId }));
      setSearch(itemName);
      setTab("unmapped");
      toast.success(`"${itemName}" siap di-edit — ubah lalu klik Simpan`);
      await fetchSummary();
    } catch {
      toast.error("Gagal mengedit mapping");
      await refreshData();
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
      const mapping = await res.json();
      setGudangMappings((prev) => [...prev, mapping]);
      setUnmatchedGudangItems((prev) => prev.filter((n) => n !== gudangSku));
      setActiveDropdown(null);
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(gudangSku)}&source=gudang`, { method: "DELETE" }).catch(() => {});
      toast.success("Mapping disimpan");
      await refreshData();
    } catch { toast.error("Gagal menyimpan"); }
    setSaving((s) => ({ ...s, [gudangSku]: false }));
  }

  async function deleteGudangMapping(id: string, gudangSku: string) {
    try {
      const res = await fetch(`/api/gudang-mapping/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setGudangMappings((prev) => prev.filter((m) => m.id !== id));
      setUnmatchedGudangItems((prev) => [...prev, gudangSku]);
      toast.success("Mapping dihapus — dikembalikan ke Belum Mapping");
      await refreshData();
    } catch { toast.error("Gagal menghapus"); }
  }

  async function editGudangMapping(id: string, gudangSku: string) {
    try {
      const res = await fetch(`/api/gudang-mapping/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setGudangMappings((prev) => prev.filter((m) => m.id !== id));
      setUnmatchedGudangItems((prev) => (prev.includes(gudangSku) ? prev : [...prev, gudangSku]));
      setSearch(gudangSku);
      setTab("unmapped");
      toast.success(`"${gudangSku}" siap di-edit — ubah lalu klik Simpan`);
      await fetchSummary();
    } catch { toast.error("Gagal mengedit"); }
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
          : `${items.length} produk di-mapping untuk "${skuInduk}"`
      );
      await refreshData();
    } catch { toast.error("Gagal menyimpan"); }
    setSaving((s) => ({ ...s, [key]: false }));
  }

  async function deleteShopeeMapping(id: string, skuInduk: string, namaVariasi: string) {
    try {
      const res = await fetch(`/api/shopee-mapping/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setShopeeMappings((prev) => prev.filter((m) => m.id !== id));
      setUnmatchedShopeeItems((prev) => [...prev, { skuInduk, namaVariasi }]);
      toast.success("Mapping dihapus — dikembalikan ke Belum Mapping");
      await refreshData();
    } catch { toast.error("Gagal menghapus"); }
  }

  async function editShopeeMapping(_id: string, skuInduk: string, namaVariasi: string) {
    const key = `${skuInduk}|${namaVariasi}`;
    const existing = shopeeMappings.filter((m) => m.skuInduk === skuInduk && m.namaVariasi === namaVariasi);
    try {
      for (const m of existing) {
        const res = await fetch(`/api/shopee-mapping/${m.id}`, { method: "DELETE" });
        if (!res.ok) throw new Error();
      }
      setShopeeStaged((prev) => ({
        ...prev,
        [key]: existing.map((m) => ({
          productId: m.productId, sku: m.product.sku, name: m.product.name,
          qtyPerOrder: m.qtyPerOrder, warehouseId: m.warehouseId, warehouseName: m.warehouse?.name || null,
        })),
      }));
      setShopeeMappings((prev) => prev.filter((m) => !(m.skuInduk === skuInduk && m.namaVariasi === namaVariasi)));
      setUnmatchedShopeeItems((prev) =>
        prev.some((u) => u.skuInduk === skuInduk && u.namaVariasi === namaVariasi) ? prev : [...prev, { skuInduk, namaVariasi }]
      );
      setShopeeWarehouseInputs((prev) => ({ ...prev, [key]: existing[0]?.warehouseId || "__scan__" }));
      setSearch(skuInduk);
      setTab("unmapped");
      toast.success(`"${skuInduk} — ${namaVariasi || "-"}" siap di-edit — ubah lalu klik Simpan`);
      await fetchSummary();
    } catch {
      toast.error("Gagal mengedit mapping");
      await refreshData();
    }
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
    historyPrompt, setHistoryPrompt,
    historyChoice, setHistoryChoice,
    historyFrom, setHistoryFrom,
    historySaving,
    stageProduct, unstageProduct,
    saveItem, openHistoryPrompt, confirmHistoryPrompt,
    deleteMapping, editMapping,
    saveGudangMapping, deleteGudangMapping, editGudangMapping,
    stageShopeeProduct, unstageShopeeProduct,
    commitShopeeMapping, deleteShopeeMapping, editShopeeMapping,
  };
}

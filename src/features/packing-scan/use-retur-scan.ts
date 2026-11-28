"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import type { ReturnItem, ReturnPreview, ProductSearchResult } from "./retur-preview-card";
import type { ScanSuccessData } from "./scan-feedback-card";
import { playScanErrorSound, playScanSuccessSound } from "./scan-sound";

const RTS_SYNC_TIMEOUT_MS = 310_000;

export interface ReturnStats {
  pendingRts: number;
  returnedToday: number;
}

const CONDITION_BADGE: Record<"GOOD" | "DAMAGED" | "DIFFERENT", { label: string; variant: "success" | "danger" | "warning" }> = {
  GOOD: { label: "Baik (+stok)", variant: "success" },
  DAMAGED: { label: "Rusak (log saja)", variant: "danger" },
  DIFFERENT: { label: "Beda (input SKU)", variant: "warning" },
};

export function useReturScan({ accountName, soundOn }: { accountName: string; soundOn: boolean }) {
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [preview, setPreview] = useState<ReturnPreview | null>(null);
  const [condition, setCondition] = useState<"GOOD" | "DAMAGED" | "DIFFERENT">("GOOD");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [stats, setStats] = useState<ReturnStats | null>(null);
  const [lastSuccess, setLastSuccess] = useState<ScanSuccessData | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [differentItems, setDifferentItems] = useState<ReturnItem[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [productResults, setProductResults] = useState<ProductSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  const displayedItems = condition === "DIFFERENT" ? differentItems : (preview?.items ?? []);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch("/api/returns/stats");
      if (res.ok) setStats(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/returns/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (active && d) setStats(d); })
      .catch(() => {});
    fetch("/api/warehouses")
      .then((r) => r.json())
      .then((d) => { if (active && Array.isArray(d)) setWarehouses(d); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
  }, []);

  const lookupResi = useCallback(async (resi: string) => {
    if (loadingRef.current || !resi || preview) return;
    loadingRef.current = true;
    setLoading(true);
    setLastError(null);
    setLastSuccess(null);
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    try {
      const res = await fetch(`/api/returns/lookup?resi=${encodeURIComponent(resi)}`);
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        const source: ReturnPreview["source"] = data.source === "pending_return" ? "pending_return" : "outbound";
        setPreview({
          resi: data.resi,
          channel: data.channel,
          warehouseId: data.warehouseId,
          warehouse: data.warehouse,
          source,
          items: data.items.map((i: { productId: string; sku: string; name: string; quantity: number }) => ({
            ...i,
            originalQty: i.quantity,
          })),
        });
        if (soundOn) playScanSuccessSound();
      } else if (res.status === 409) {
        const msg = data?.error ?? "Resi tidak bisa diproses";
        setLastError(msg);
        if (soundOn) playScanErrorSound();
        toast.error(msg);
      } else if (!res.ok && res.status >= 500) {
        const msg = data?.error ?? `Gagal lookup resi (${res.status})`;
        setLastError(msg);
        if (soundOn) playScanErrorSound();
        toast.error(msg);
      } else {
        const defaultWh = warehouses[0]?.id ?? "";
        setPreview({
          resi,
          channel: "shopee",
          warehouseId: defaultWh,
          warehouse: warehouses[0]?.name ?? "",
          source: "manual",
          items: [],
        });
        if (soundOn) playScanSuccessSound();
        toast.info(data?.error ?? "Resi tidak terdata, isi manual");
      }
    } catch {
      const msg = "Gagal menghubungi server";
      setLastError(msg);
      if (soundOn) playScanErrorSound();
      toast.error(msg);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [preview, warehouses, soundOn]);

  const searchProducts = useCallback(async (q: string) => {
    if (!q.trim()) { setProductResults([]); return; }
    setSearchLoading(true);
    try {
      const res = await fetch(`/api/products/lite?search=${encodeURIComponent(q)}&limit=10`);
      if (!res.ok) {
        setProductResults([]);
        if (res.status === 403) toast.error("Akun ini tidak punya akses cari produk. Hubungi admin.");
        else toast.error(`Gagal cari produk (${res.status})`);
        return;
      }
      const data = await res.json();
      const rows = Array.isArray(data) ? data : (data.data ?? data.products ?? []);
      setProductResults(
        rows.map((p: { id: string; sku: string; name: string }) => ({
          id: p.id, sku: p.sku, name: p.name,
        }))
      );
    } catch {
      setProductResults([]);
      toast.error("Gagal cari produk — cek koneksi");
    }
    setSearchLoading(false);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void searchProducts(productSearch), 300);
    return () => clearTimeout(t);
  }, [productSearch, searchProducts]);

  const addProduct = useCallback((product: ProductSearchResult) => {
    if (!preview) return;
    if (condition === "DIFFERENT") {
      if (differentItems.some((i) => i.productId === product.id)) {
        toast.warning("Produk sudah ditambahkan");
        return;
      }
      setDifferentItems([
        ...differentItems,
        { productId: product.id, sku: product.sku, name: product.name, quantity: 1, originalQty: 999 },
      ]);
      setProductSearch("");
      setProductResults([]);
      return;
    }
    if (preview.items.some((i) => i.productId === product.id)) {
      toast.warning("Produk sudah ditambahkan");
      return;
    }
    setPreview({
      ...preview,
      items: [
        ...preview.items,
        { productId: product.id, sku: product.sku, name: product.name, quantity: 1, originalQty: 999 },
      ],
    });
    setProductSearch("");
    setProductResults([]);
  }, [preview, condition, differentItems]);

  const removeProduct = useCallback((productId: string) => {
    if (!preview) return;
    if (condition === "DIFFERENT") {
      setDifferentItems(differentItems.filter((i) => i.productId !== productId));
      return;
    }
    setPreview({ ...preview, items: preview.items.filter((i) => i.productId !== productId) });
  }, [preview, condition, differentItems]);

  const updateQty = useCallback((productId: string, qty: number) => {
    if (!preview) return;
    if (condition === "DIFFERENT") {
      setDifferentItems(differentItems.map((i) =>
        i.productId === productId ? { ...i, quantity: Math.max(0, qty) } : i
      ));
      return;
    }
    setPreview({
      ...preview,
      items: preview.items.map((i) =>
        i.productId === productId
          ? { ...i, quantity: preview.source !== "manual" ? Math.max(0, Math.min(i.originalQty, qty)) : Math.max(0, qty) }
          : i
      ),
    });
  }, [preview, condition, differentItems]);

  const syncRTS = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RTS_SYNC_TIMEOUT_MS);
    try {
      const res = await fetch("/api/mengantar/returns/sync", {
        method: "POST",
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null) as {
        error?: unknown; fetchComplete?: boolean; upserted?: number; deleted?: number; fetched?: number;
      } | null;
      if (!res.ok) {
        toast.error(typeof data?.error === "string" ? data.error : "Sync RTS gagal");
        return;
      }
      if (data?.fetchComplete === false) {
        toast.warning("Sync RTS belum lengkap. Data yang sudah terambil tetap disimpan.");
        void fetchStats();
        return;
      }
      const detail = `${data?.upserted ?? 0} di-upsert, ${data?.deleted ?? 0} dihapus, ${data?.fetched ?? 0} dari API`;
      toast.success(`Sync RTS Mengantar selesai — ${detail}`);
      void fetchStats();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        toast.error("Sync RTS terlalu lama dan dihentikan. Coba lagi.");
        return;
      }
      toast.error("Gagal menghubungi server");
    } finally {
      clearTimeout(timer);
      setSyncing(false);
    }
  }, [syncing, fetchStats]);

  const cancelPreview = useCallback(() => {
    setPreview(null);
    setNotes("");
    setCondition("GOOD");
    setProductSearch("");
    setProductResults([]);
    setDifferentItems([]);
  }, []);

  const submitReturn = useCallback(async () => {
    if (!preview || submitting) return;
    if (!preview.warehouseId) {
      toast.error("Pilih gudang dulu");
      return;
    }
    const sourceItems = condition === "DIFFERENT" ? differentItems : preview.items;
    const activeItems = sourceItems.filter((i) => i.quantity > 0);
    const items = activeItems.map((i) => ({ productId: i.productId, quantity: i.quantity }));
    if (items.length === 0) {
      toast.error(
        condition === "DIFFERENT"
          ? "Tambah produk yang sebenarnya diterima dulu"
          : "Tidak ada item dengan qty > 0"
      );
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resi: preview.resi,
          condition,
          packedByName: accountName || undefined,
          notes,
          items,
          warehouseId: preview.warehouseId,
          channel: preview.channel,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.error ?? `Gagal menyimpan retur (${res.status})`;
        setLastError(msg);
        if (soundOn) playScanErrorSound();
        toast.error(msg);
        setSubmitting(false);
        return;
      }
      const badge = CONDITION_BADGE[condition];
      const successMsg =
        condition === "GOOD" ? `Retur ${preview.resi} tercatat — stok dikembalikan`
        : condition === "DAMAGED" ? `Retur ${preview.resi} tercatat — barang rusak (stok tidak bertambah)`
        : `Retur ${preview.resi} tercatat — barang beda, stok SKU yang diterima bertambah`;
      toast.success(successMsg);
      setLastError(null);
      setLastSuccess({
        title: "Retur tersimpan",
        resi: preview.resi,
        channel: preview.channel,
        warehouse: preview.warehouse || warehouses.find((w) => w.id === preview.warehouseId)?.name || "—",
        badgeLabel: badge.label,
        badgeVariant: badge.variant,
        items: activeItems.map((i) => ({ sku: i.sku, name: i.name, quantity: i.quantity })),
      });
      if (soundOn) playScanSuccessSound();
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setLastSuccess(null), 8000);
      cancelPreview();
      void fetchStats();
    } catch {
      const msg = "Gagal menghubungi server";
      setLastError(msg);
      if (soundOn) playScanErrorSound();
      toast.error(msg);
    }
    setSubmitting(false);
  }, [preview, submitting, condition, notes, differentItems, accountName, soundOn, warehouses, cancelPreview, fetchStats]);

  return {
    loading,
    preview,
    setPreview,
    condition,
    setCondition,
    notes,
    setNotes,
    submitting,
    syncing,
    stats,
    lastSuccess,
    lastError,
    displayedItems,
    warehouses,
    productSearch,
    setProductSearch,
    productResults,
    searchLoading,
    lookupResi,
    addProduct,
    removeProduct,
    updateQty,
    syncRTS,
    cancelPreview,
    submitReturn,
  };
}

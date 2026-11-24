"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { toast } from "sonner";
import { parseFile } from "@/lib/import-parser";
import { useDebounce } from "@/hooks/use-debounce";
import {
  GudangMapping,
  Mapping,
  MappingChannel,
  MappingSummary,
  MappingTab,
  PageMeta,
  PendingCount,
  ProductLite,
  ShopeeMapping,
  UnmatchedShopeeItem,
  WarehouseOption,
} from "./types";

export function useMappingData(activeDropdown: string | null, productSearch: Record<string, string>) {
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [products, setProducts] = useState<ProductLite[]>([]);
  const [unmatchedItems, setUnmatchedItems] = useState<string[]>([]);
  const [unmatchedVariantIds, setUnmatchedVariantIds] = useState<Record<string, string | null>>({});
  const [uploadedUnmatched, setUploadedUnmatched] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [tab, setTab] = useState<MappingTab>("unmapped");
  const [channel, setChannel] = useState<MappingChannel>("scalev");
  const [page, setPage] = useState(1);
  const [pageMeta, setPageMeta] = useState<PageMeta>({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [summary, setSummary] = useState<MappingSummary | null>(null);

  const [unmatchedMengantarItems, setUnmatchedMengantarItems] = useState<string[]>([]);
  const [gudangMappings, setGudangMappings] = useState<GudangMapping[]>([]);
  const [unmatchedGudangItems, setUnmatchedGudangItems] = useState<string[]>([]);
  const [shopeeMappings, setShopeeMappings] = useState<ShopeeMapping[]>([]);
  const [unmatchedShopeeItems, setUnmatchedShopeeItems] = useState<UnmatchedShopeeItem[]>([]);
  const [warehousesList, setWarehousesList] = useState<WarehouseOption[]>([]);
  const [pendingCounts, setPendingCounts] = useState<Record<string, PendingCount>>({});
  const [pendingShopeeCounts, setPendingShopeeCounts] = useState<Record<string, PendingCount>>({});
  const [pullingToday, setPullingToday] = useState(false);

  const activeProductQuery = useDebounce(activeDropdown ? (productSearch[activeDropdown] ?? "") : "", 250);

  const fetchSummary = useCallback(async () => {
    const response = await fetch("/api/mapping?view=summary", { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error ?? "Gagal mengambil ringkasan mapping");
    setSummary(payload as MappingSummary);
  }, []);

  const fetchSeqRef = useRef(0);

  const fetchData = useCallback(async () => {
    const reqId = ++fetchSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      if (channel === "scalev" && tab === "unmapped" && uploadedUnmatched) {
        const query = debouncedSearch.toLocaleLowerCase("id-ID");
        const filtered = query
          ? uploadedUnmatched.filter((item) => item.toLocaleLowerCase("id-ID").includes(query))
          : uploadedUnmatched;
        const totalPages = Math.max(1, Math.ceil(filtered.length / 50));
        const safePage = Math.min(page, totalPages);
        setUnmatchedItems(filtered.slice((safePage - 1) * 50, safePage * 50));
        setUnmatchedVariantIds({});
        setPageMeta({ page: safePage, limit: 50, total: filtered.length, totalPages });
        if (safePage !== page) setPage(safePage);
        setPendingCounts({});
        setLoading(false);
        return;
      }

      const query = new URLSearchParams({ channel, tab, page: String(page), limit: "50" });
      if (debouncedSearch) query.set("search", debouncedSearch);
      const response = await fetch(`/api/mapping?${query}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (reqId !== fetchSeqRef.current) return;
      if (!response.ok) throw new Error(payload.error ?? "Gagal mengambil data mapping");

      const nextMeta = payload.pagination as PageMeta;
      setPageMeta(nextMeta);
      if (nextMeta.page !== page) setPage(nextMeta.page);
      setPendingCounts(channel === "scalev" || channel === "mengantar" ? (payload.pending ?? {}) : {});
      setPendingShopeeCounts(channel === "shopee" ? (payload.pending ?? {}) : {});
      if (Array.isArray(payload.referenceData?.warehouses)) setWarehousesList(payload.referenceData.warehouses);

      if (tab === "mapped") {
        const flattened = Array.isArray(payload.data)
          ? payload.data.flatMap((group: { mappings?: unknown[] }) => group.mappings ?? [])
          : [];
        if (channel === "shopee") setShopeeMappings(flattened);
        else if (channel === "gudang") setGudangMappings(flattened);
        else setMappings(flattened);
      } else if (channel === "shopee") {
        setUnmatchedShopeeItems(Array.isArray(payload.data) ? payload.data : []);
      } else {
        const rows = Array.isArray(payload.data)
          ? (payload.data as { itemName: string; scalevVariantUniqueId?: string | null }[])
          : [];
        const itemNames = rows.map((item) => item.itemName);
        const variantMap: Record<string, string | null> = {};
        for (const row of rows) {
          variantMap[row.itemName] = row.scalevVariantUniqueId?.trim() || null;
        }
        if (channel === "scalev") {
          setUnmatchedItems(itemNames);
          setUnmatchedVariantIds(variantMap);
        } else if (channel === "mengantar") {
          setUnmatchedMengantarItems(itemNames);
          setUnmatchedVariantIds(variantMap);
        } else {
          setUnmatchedGudangItems(itemNames);
          setUnmatchedVariantIds({});
        }
      }
    } catch (error) {
      if (reqId !== fetchSeqRef.current) return;
      const message = error instanceof Error ? error.message : "Gagal memuat data";
      setLoadError(message);
      toast.error(message);
    }
    if (reqId === fetchSeqRef.current) setLoading(false);
  }, [channel, tab, page, debouncedSearch, uploadedUnmatched]);

  const refreshData = useCallback(async () => {
    await Promise.all([
      fetchData(),
      fetchSummary().catch(() => setLoadError("Data berubah, tetapi ringkasan mapping gagal dimuat ulang")),
    ]);
  }, [fetchData, fetchSummary]);

  useEffect(() => {
    void Promise.resolve().then(fetchData);
  }, [fetchData]);

  useEffect(() => {
    void Promise.resolve().then(() =>
      fetchSummary().catch(() => setLoadError("Gagal mengambil ringkasan mapping"))
    );
  }, [fetchSummary]);

  useEffect(() => {
    if (!activeDropdown) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ limit: "20" });
    if (activeProductQuery.trim()) query.set("search", activeProductQuery.trim());
    fetch(`/api/products/lite?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "Gagal mencari produk");
        setProducts(Array.isArray(payload.data) ? payload.data : []);
      })
      .catch((error) => {
        if (error instanceof Error && error.name !== "AbortError") toast.error(error.message);
      });
    return () => controller.abort();
  }, [activeDropdown, activeProductQuery]);

  async function handlePullToday() {
    if (pullingToday) return;
    setPullingToday(true);
    try {
      const res = await fetch("/api/scalev/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "today" }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        wibDate?: string;
        fetched?: number;
        unmapped?: string[];
      };
      if (!res.ok) throw new Error(payload.error ?? "Gagal menarik closing hari ini");
      const unmappedCount = Array.isArray(payload.unmapped) ? payload.unmapped.length : 0;
      const fetched = typeof payload.fetched === "number" ? payload.fetched : 0;
      const dateLabel = payload.wibDate ? ` ${payload.wibDate}` : "";
      toast.success(
        `Closing hari ini${dateLabel} ditarik — ${fetched} order, ${unmappedCount} item belum mapping`,
      );
      if (uploadedUnmatched) {
        setUploadedUnmatched(null);
        await fetchSummary();
      } else {
        await refreshData();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menarik closing hari ini");
    } finally {
      setPullingToday(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseFile(file);
      const itemNames = parsed.rows.map((r) => (r["item_name"] ?? "").trim()).filter(Boolean);
      const uniqueNames = [...new Set(itemNames)];
      const mappingResponse = await fetch("/api/scalev-mapping", { cache: "no-store" });
      const mappingData = await mappingResponse.json();
      if (!mappingResponse.ok || !Array.isArray(mappingData)) {
        throw new Error("Gagal memeriksa mapping tersimpan");
      }
      const mappedNames = new Set(mappingData.map((m: Mapping) => m.itemName.toLowerCase()));
      const unmatched = uniqueNames.filter((name) => !mappedNames.has(name.toLowerCase()));

      setUploadedUnmatched(unmatched);
      setUnmatchedItems(unmatched.slice(0, 50));
      setPageMeta({ page: 1, limit: 50, total: unmatched.length, totalPages: Math.max(1, Math.ceil(unmatched.length / 50)) });
      setChannel("scalev");
      setPage(1);
      setTab("unmapped");
      toast.success(`${unmatched.length} item belum di-mapping dari ${uniqueNames.length} unique items`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membaca file");
    }
    e.target.value = "";
  }

  const activeUnmatchedItems =
    channel === "mengantar"
      ? unmatchedMengantarItems
      : channel === "gudang"
        ? unmatchedGudangItems
        : unmatchedItems;

  return {
    mappings, setMappings,
    products, setProducts,
    unmatchedItems, setUnmatchedItems,
    unmatchedVariantIds, setUnmatchedVariantIds,
    uploadedUnmatched, setUploadedUnmatched,
    unmatchedMengantarItems, setUnmatchedMengantarItems,
    gudangMappings, setGudangMappings,
    unmatchedGudangItems, setUnmatchedGudangItems,
    shopeeMappings, setShopeeMappings,
    unmatchedShopeeItems, setUnmatchedShopeeItems,
    warehousesList,
    pendingCounts, setPendingCounts,
    pendingShopeeCounts, setPendingShopeeCounts,
    loading, loadError,
    search, setSearch, debouncedSearch,
    tab, setTab,
    channel, setChannel,
    page, setPage, pageMeta,
    summary, pullingToday,
    activeUnmatchedItems,
    fetchSummary, refreshData,
    handlePullToday, handleFileUpload,
  };
}

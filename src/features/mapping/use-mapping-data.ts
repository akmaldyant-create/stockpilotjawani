"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { toast } from "sonner";
import { type SyncJobClient } from "@/features/packing-scan/sync-job-progress";
import { formatScalevClosingToast } from "@/features/sync-job/sync-toasts";
import { useSyncJobController } from "@/features/sync-job/use-sync-job";
import { parseFile } from "@/lib/import-parser";
import { refreshSidebarAlerts } from "@/lib/use-sidebar-alerts";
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
  UnmappedItemRow,
  UnmatchedShopeeItem,
  WarehouseOption,
} from "./types";

export function useMappingData(activeDropdown: string | null, productSearch: Record<string, string>) {
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [products, setProducts] = useState<ProductLite[]>([]);
  const [unmatchedItems, setUnmatchedItems] = useState<UnmappedItemRow[]>([]);
  const [uploadedUnmatched, setUploadedUnmatched] = useState<UnmappedItemRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [tab, setTab] = useState<MappingTab>("unmapped");
  const [channel, setChannel] = useState<MappingChannel>("scalev");
  const [page, setPage] = useState(1);
  const [pageMeta, setPageMeta] = useState<PageMeta>({ page: 1, limit: 50, total: 0, totalPages: 1 });
  const [summary, setSummary] = useState<MappingSummary | null>(null);

  const [unmatchedMengantarItems, setUnmatchedMengantarItems] = useState<UnmappedItemRow[]>([]);
  const [gudangMappings, setGudangMappings] = useState<GudangMapping[]>([]);
  const [unmatchedGudangItems, setUnmatchedGudangItems] = useState<UnmappedItemRow[]>([]);
  const [shopeeMappings, setShopeeMappings] = useState<ShopeeMapping[]>([]);
  const [unmatchedShopeeItems, setUnmatchedShopeeItems] = useState<UnmatchedShopeeItem[]>([]);
  const [ignoredItems, setIgnoredItems] = useState<UnmappedItemRow[]>([]);
  const [ignoredShopeeItems, setIgnoredShopeeItems] = useState<UnmatchedShopeeItem[]>([]);
  const [warehousesList, setWarehousesList] = useState<WarehouseOption[]>([]);
  const [pendingCounts, setPendingCounts] = useState<Record<string, PendingCount>>({});
  const [pendingShopeeCounts, setPendingShopeeCounts] = useState<Record<string, PendingCount>>({});

  const closing = useSyncJobController({
    kind: "SCALEV_SYNC",
    endpoint: "/api/scalev/sync",
    body: JSON.stringify({ date: "today" }),
  });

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
          ? uploadedUnmatched.filter((item) => item.itemName.toLocaleLowerCase("id-ID").includes(query))
          : uploadedUnmatched;
        const totalPages = Math.max(1, Math.ceil(filtered.length / 50));
        const safePage = Math.min(page, totalPages);
        setUnmatchedItems(filtered.slice((safePage - 1) * 50, safePage * 50));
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
      } else if (tab === "ignored") {
        if (channel === "shopee") {
          setIgnoredShopeeItems(Array.isArray(payload.data) ? payload.data : []);
        } else {
          setIgnoredItems(Array.isArray(payload.data) ? payload.data : []);
        }
      } else if (channel === "shopee") {
        setUnmatchedShopeeItems(Array.isArray(payload.data) ? payload.data : []);
      } else {
        const rows = Array.isArray(payload.data) ? (payload.data as UnmappedItemRow[]) : [];
        if (channel === "scalev") setUnmatchedItems(rows);
        else if (channel === "mengantar") setUnmatchedMengantarItems(rows);
        else setUnmatchedGudangItems(rows);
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
      refreshSidebarAlerts().catch(() => {}),
    ]);
  }, [fetchData, fetchSummary]);

  useEffect(() => {
    void Promise.resolve().then(fetchData);
  }, [fetchData]);

  useEffect(() => {
    void Promise.resolve().then(() =>
      fetchSummary().catch(() => setLoadError("Gagal mengambil ringkasan mapping")),
    );
  }, [fetchSummary]);

  useEffect(() => {
    void Promise.resolve().then(() => setProducts([]));
  }, [activeDropdown]);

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
    const result = await closing.start();
    if (result.ok) return;
    if (result.error === "timeout") toast.error("Tarikan terlalu lama dan dihentikan. Coba lagi.");
    else if (result.error === "network") toast.error("Gagal menarik closing hari ini");
    else toast.error(result.error);
  }

  function finishClosing(job: SyncJobClient) {
    closing.finish();
    if (job.status === "FAILED") {
      toast.error(job.error ? `Sync gagal: ${job.error}` : "Gagal menarik closing hari ini");
      return;
    }
    toast.success(formatScalevClosingToast(job.result ?? {}));
    if (uploadedUnmatched) {
      setUploadedUnmatched(null);
      void fetchSummary();
    } else {
      void refreshData();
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
      const unmatched: UnmappedItemRow[] = uniqueNames
        .filter((name) => !mappedNames.has(name.toLowerCase()))
        .map((itemName) => ({ itemName, urgency: "active" }));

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
    uploadedUnmatched, setUploadedUnmatched,
    unmatchedMengantarItems, setUnmatchedMengantarItems,
    gudangMappings, setGudangMappings,
    unmatchedGudangItems, setUnmatchedGudangItems,
    shopeeMappings, setShopeeMappings,
    unmatchedShopeeItems, setUnmatchedShopeeItems,
    ignoredItems, setIgnoredItems,
    ignoredShopeeItems, setIgnoredShopeeItems,
    warehousesList,
    pendingCounts, setPendingCounts,
    pendingShopeeCounts, setPendingShopeeCounts,
    loading, loadError,
    search, setSearch, debouncedSearch,
    tab, setTab,
    channel, setChannel,
    page, setPage, pageMeta,
    summary, pullingToday: closing.syncing,
    pullJobId: closing.jobId,
    pullStarting: closing.starting,
    finishClosing,
    activeUnmatchedItems,
    fetchSummary, refreshData,
    handlePullToday, handleFileUpload,
  };
}

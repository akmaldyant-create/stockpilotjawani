"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { SearchInput } from "@/components/ui/search-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ArrowUpDown, ArrowUp, ArrowDown, RefreshCw, Loader2, AlertTriangle } from "lucide-react";
import { useDebounce } from "@/hooks/use-debounce";
import { toast } from "sonner";
import { errorToastOptions } from "@/components/ui/sonner";
import { effectiveFeatures } from "@/lib/features";
import { FilterEmptyState, NextStepEmptyState } from "@/components/list-empty-state";
import { useLiveStatus } from "@/lib/live-status";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { DEFAULT_PAGE_SIZE, parsePositiveInt } from "@/lib/pagination";
import { parseInventorySortDir, parseInventorySortKey, type InventorySortDir, type InventorySortKey } from "@/lib/inventory-sort";

interface InventoryItem {
  id: string;
  quantity: number;
  product: {
    id: string;
    sku: string;
    name: string;
    category: string | null;
    unit: string;
  };
  warehouse: {
    id: string;
    name: string;
  };
}

const formatId = new Intl.NumberFormat("id-ID");

type SortKey = InventorySortKey;
type SortDir = InventorySortDir;

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="h-3 w-3 ml-1 opacity-30" />;
  return dir === "asc"
    ? <ArrowUp className="h-3 w-3 ml-1 text-primary" />
    : <ArrowDown className="h-3 w-3 ml-1 text-primary" />;
}

function InventoryMessageRow({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <>
      <TableRow className="md:hidden">
        <TableCell colSpan={4} className={className}>{children}</TableCell>
      </TableRow>
      <TableRow className="hidden md:table-row">
        <TableCell colSpan={6} className={className}>{children}</TableCell>
      </TableRow>
    </>
  );
}

export default function InventoryPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const isStockViewer = session?.user?.role === "STOCK_VIEWER";
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [warehouseId, setWarehouseId] = useState(searchParams.get("wh") ?? "all");
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const hasLoadedRef = useRef(false);
  const requestIdRef = useRef(0);
  const [sortKey, setSortKey] = useState<SortKey>(() => parseInventorySortKey(searchParams.get("sk")));
  const [sortDir, setSortDir] = useState<SortDir>(() => parseInventorySortDir(searchParams.get("sd")));
  const [page, setPage] = useState(() => parsePositiveInt(searchParams.get("page"), 1));
  const [total, setTotal] = useState(0);
  const [negativeCount, setNegativeCount] = useState(0);
  const [pageLimit, setPageLimit] = useState(DEFAULT_PAGE_SIZE);
  const [totalPages, setTotalPages] = useState(1);
  const debouncedSearch = useDebounce(search);
  const filterSignature = `${warehouseId}\n${debouncedSearch}\n${sortKey}\n${sortDir}`;
  const [trackedFilters, setTrackedFilters] = useState(filterSignature);
  // Stock gate (hard lock packing saat stok kurang) — toggle runtime, null = belum kebaca.
  const [gateOn, setGateOn] = useState<boolean | null>(null);
  const [gateEnvKill, setGateEnvKill] = useState(false);
  const [gatePending, setGatePending] = useState(false);
  const gatePendingRef = useRef(false);
  const refreshingRef = useRef(false);
  const ignoreQueryRef = useRef<string | null>(null);
  if (trackedFilters !== filterSignature) {
    setTrackedFilters(filterSignature);
    setPage(1);
  }

  useEffect(() => {
    if (!session?.user || isStockViewer) return;
    fetch("/api/inventory/stock-gate")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) { setGateOn(d.on); setGateEnvKill(d.envKill); }
      })
      .catch(() => {});
  }, [isStockViewer, session?.user]);

  const toggleGate = async () => {
    if (gateOn === null || gatePendingRef.current || gateEnvKill) return;
    const next = !gateOn;
    gatePendingRef.current = true;
    setGatePending(true);
    setGateOn(next); // optimistic
    try {
      const res = await fetch("/api/inventory/stock-gate", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      if (!res.ok) {
        setGateOn(!next); // revert
        toast.error(
          res.status === 403
            ? "Hanya pemilik yang bisa mengubah Gate Stok. Minta pemilik akun untuk mengubahnya."
            : "Gate Stok gagal diubah. Periksa koneksi lalu coba lagi.",
          errorToastOptions,
        );
      } else {
        toast.success(next ? "Gate stok dinyalakan" : "Gate stok dimatikan");
      }
    } catch {
      setGateOn(!next);
      toast.error("Server tidak terjangkau. Periksa koneksi lalu coba ubah Gate Stok lagi.", errorToastOptions);
    } finally {
      gatePendingRef.current = false;
      setGatePending(false);
    }
  };

  // Sync filters to URL params
  useEffect(() => {
    const params = new URLSearchParams();
    if (warehouseId !== "all") params.set("wh", warehouseId);
    if (search) params.set("q", search);
    if (sortKey !== "quantity") params.set("sk", sortKey);
    if (sortDir !== "desc") params.set("sd", sortDir);
    if (page > 1) params.set("page", String(page));
    const url = params.toString() ? `?${params}` : "/inventory";
    router.replace(url, { scroll: false });
  }, [warehouseId, search, sortKey, sortDir, page, router]);

  const fetchInventory = useCallback(async (manual = false) => {
    const queryKey = `${warehouseId}|${debouncedSearch}|${sortKey}|${sortDir}|${page}`;
    if (!manual && ignoreQueryRef.current === queryKey) {
      ignoreQueryRef.current = null;
      return;
    }
    if (manual && refreshingRef.current) return;
    const requestId = ++requestIdRef.current;
    if (manual) {
      refreshingRef.current = true;
      setRefreshing(true);
    }
    else if (!hasLoadedRef.current) setLoading(true);
    const params = new URLSearchParams({
      page: String(page),
      limit: String(DEFAULT_PAGE_SIZE),
      sortKey,
      sortDir,
    });
    if (warehouseId) params.set("warehouseId", warehouseId);
    if (debouncedSearch) params.set("search", debouncedSearch);

    try {
      const res = await fetch(`/api/inventory?${params}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Inventory ${res.status}`);
      const payload: unknown = await res.json();
      if (!isInventoryPage(payload)) throw new Error("Format inventory tidak valid");
      if (requestId !== requestIdRef.current) return;
      setItems(payload.data);
      setTotal(payload.total);
      setNegativeCount(payload.negativeCount);
      setPageLimit(payload.limit);
      setTotalPages(payload.totalPages);
      setLastUpdated(new Date());
      setRefreshError(false);
      if (payload.page !== page) {
        ignoreQueryRef.current = `${warehouseId}|${debouncedSearch}|${sortKey}|${sortDir}|${payload.page}`;
        setPage(payload.page);
      }
      if (manual) toast.success("Stok diperbarui");
    } catch {
      if (requestId !== requestIdRef.current) return;
      setRefreshError(true);
      if (manual) toast.error("Stok gagal dimuat ulang. Periksa koneksi lalu coba muat ulang.", errorToastOptions);
    } finally {
      if (manual) refreshingRef.current = false;
      if (requestId !== requestIdRef.current) return;
      hasLoadedRef.current = true;
      setLoading(false);
      setRefreshing(false);
    }
  }, [warehouseId, debouncedSearch, sortKey, sortDir, page]);

  useEffect(() => { fetchInventory(); }, [fetchInventory]);
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void fetchInventory();
    };
    const interval = window.setInterval(refreshWhenVisible, 30_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [fetchInventory]);
  useEffect(() => {
    fetch("/api/warehouses").then((r) => r.json()).then(setWarehouses).catch(() => {});
  }, []);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  const liveStatus = useLiveStatus(
    loading || refreshing
      ? "Memuat data…"
      : refreshError && items.length === 0
        ? ""
        : `${total} produk ditemukan`
  );

  const searchQuery = debouncedSearch.trim();
  const hasActiveFilter = searchQuery.length > 0 || warehouseId !== "all";
  const canUpload = effectiveFeatures(session?.user?.role, session?.user?.allowedFeatures).includes("upload");

  const columns: { key: SortKey; label: string; align: string; hide?: string; width?: string }[] = [
    { key: "sku", label: "SKU", align: "text-left", width: "max-md:w-[22%]" },
    { key: "name", label: "Nama Produk", align: "text-left", width: "max-md:w-[34%]" },
    { key: "warehouse", label: "Gudang", align: "text-left", hide: "hidden md:table-cell" },
    { key: "category", label: "Kategori", align: "text-left", hide: "hidden md:table-cell" },
    { key: "quantity", label: "Stok", align: "text-right", width: "max-md:w-[18%]" },
    { key: "status", label: "Status", align: "text-left", width: "max-md:w-[26%]" },
  ];

  function clearFilters() {
    setSearch("");
    setWarehouseId("all");
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-3 md:h-full md:overflow-hidden">
      <div role="status" className="sr-only">{liveStatus}</div>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Stok</h1>
        </div>
        {session?.user && !isStockViewer && <div className="flex items-center gap-2">
          <span id="gate-stok-label" className="text-[12px] text-muted-foreground">Gate Stok</span>
          {gatePending && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none text-muted-foreground" aria-hidden="true" />}
          {gateEnvKill && (
            <span id="gate-stok-lock" className="max-w-[9rem] text-[11px] leading-tight text-muted-foreground">Dikunci dari pengaturan server</span>
          )}
          <button
            type="button"
            role="switch"
            aria-labelledby="gate-stok-label"
            aria-describedby={gateEnvKill ? "gate-stok-lock" : undefined}
            aria-checked={gateOn ?? false}
            aria-disabled={gateOn === null || gatePending || gateEnvKill || undefined}
            aria-busy={gatePending || undefined}
            onClick={() => { if (gateOn === null || gatePending || gateEnvKill) return; void toggleGate(); }}
            className={`relative inline-flex h-6 w-11 items-center rounded-full motion-safe:transition-colors aria-disabled:opacity-50 ${
              gateOn ? "bg-primary" : "bg-neutral-solid"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-card shadow motion-safe:transition-transform ${
                gateOn ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>}
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <SearchInput
          containerClassName="flex-1 min-w-[140px] max-w-sm"
          aria-label="Cari SKU atau nama produk"
          placeholder="Cari SKU atau nama"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
        />
        <Select value={warehouseId} onValueChange={(v) => setWarehouseId(v ?? "all")}>
          <SelectTrigger size="sm" aria-label="Gudang" className="w-[150px] text-[12.5px]"><SelectValue placeholder="Semua gudang">{(v: string | null) => !v || v === "all" ? "Semua gudang" : warehouses.find((wh) => wh.id === v)?.name ?? "Gudang"}</SelectValue></SelectTrigger>
          <SelectContent><SelectItem value="all">Semua gudang</SelectItem>{warehouses.map((wh) => <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>)}</SelectContent>
        </Select>
        <div className="basis-full h-0 sm:hidden" aria-hidden="true" />
        <Tooltip>
          <TooltipTrigger
            type="button"
            aria-label="Muat ulang stok"
            aria-disabled={refreshing || undefined}
            aria-busy={refreshing || undefined}
            onClick={() => { if (!refreshing) void fetchInventory(true); }}
            className={cn(
              buttonVariants({
                variant: "outline",
                size: "icon",
                className: "size-8 max-md:min-h-8 max-md:min-w-8 aria-disabled:opacity-60",
              }),
              "relative max-md:before:absolute max-md:before:top-1/2 max-md:before:left-1/2 max-md:before:size-11 max-md:before:-translate-x-1/2 max-md:before:-translate-y-1/2 max-md:before:content-['']"
            )}
          >
            {refreshing ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-3.5" aria-hidden="true" />
            )}
          </TooltipTrigger>
          <TooltipContent>Muat ulang</TooltipContent>
        </Tooltip>
        {!(refreshError && items.length === 0) && (
          <span className="text-[11px] text-muted-foreground tabular-nums">{total} produk</span>
        )}
        {lastUpdated && (
          <span className="text-[11px] text-muted-foreground tabular-nums">
            Diperbarui {lastUpdated.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        )}
      </div>

      {refreshError && items.length > 0 && (
        <div role="alert" className="rounded-xl border border-warning-border bg-warning-muted px-3 py-2 text-[11px] text-warning">
          Pembaruan stok gagal. Data sebelumnya tetap ditampilkan. Periksa koneksi lalu coba muat ulang.
        </div>
      )}
      {refreshError && items.length === 0 && !loading && (
        <div role="alert" className="rounded-xl border border-warning-border bg-warning-muted px-3 py-2 text-[12px] text-warning">
          Stok belum bisa dimuat. Periksa koneksi lalu coba muat ulang.
        </div>
      )}

      {negativeCount > 0 && (
        <div className="bg-danger-muted border border-danger-border rounded-2xl px-3 py-2.5 flex flex-col gap-0.5">
          <span className="flex items-center gap-1.5 text-danger text-[12px] font-medium"><AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />{negativeCount} produk memiliki stok minus</span>
          <span className="text-[11px] text-danger">Lakukan SO atau upload stok gudang terbaru untuk koreksi.</span>
        </div>
      )}

      <Card aria-busy={loading || refreshing || undefined} className="rounded-2xl border border-border/60 flex flex-col flex-1 min-h-0 min-w-0 gap-0 overflow-hidden py-0">
        <CardContent className="p-0 flex-1 min-w-0 overflow-auto">
          <Table className="w-full min-w-full max-md:table-fixed [&_th]:h-auto [&_th]:min-h-8 [&_th]:px-2 [&_th]:py-1.5 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="bg-muted hover:bg-muted">
                {columns.map((col) => {
                  const ariaSort = sortKey === col.key
                    ? sortDir === "asc" ? "ascending" : "descending"
                    : "none";
                  return (
                  <TableHead
                    key={col.key}
                    aria-sort={ariaSort}
                    className={`sticky top-0 z-10 bg-muted border-b whitespace-normal hover:bg-muted/50 md:whitespace-nowrap ${col.align} ${col.hide ?? ""} ${col.width ?? ""}`}
                  >
                    <button
                      type="button"
                      className={`inline-flex w-full min-w-0 items-center gap-1 bg-transparent text-xs font-medium leading-tight whitespace-nowrap ${col.align === "text-right" ? "justify-end" : "justify-start"}`}
                      onClick={() => toggleSort(col.key)}
                    >
                      <span>{col.label}</span>
                      <SortIcon active={sortKey === col.key} dir={sortDir} />
                    </button>
                  </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <InventoryMessageRow className="text-center py-8 text-[12px] text-muted-foreground">
                  Memuat data…
                </InventoryMessageRow>
              ) : refreshError && items.length === 0 ? (
                <InventoryMessageRow className="text-center py-8 text-[12px] text-warning">
                  Stok belum bisa dimuat. Periksa koneksi lalu coba muat ulang.
                </InventoryMessageRow>
              ) : items.length === 0 ? (
                <InventoryMessageRow className="py-8 text-center">
                  {hasActiveFilter ? (
                    <FilterEmptyState noun="produk" query={searchQuery} onClear={clearFilters} />
                  ) : (
                    <NextStepEmptyState
                      lead="Belum ada stok."
                      action="Upload stok gudang dulu."
                      href={canUpload ? "/upload" : undefined}
                    />
                  )}
                </InventoryMessageRow>
              ) : (
                items.map((item) => (
                  <TableRow
                    key={item.id}
                    className={`${isStockViewer ? "" : "cursor-pointer hover:bg-muted/30"} ${item.quantity < 0 ? "bg-danger-muted/50" : ""}`}
                    onClick={isStockViewer ? undefined : () => router.push(`/products/${item.product.id}`)}
                  >
                    <TableCell className="whitespace-normal break-words font-mono text-[11px] text-primary md:whitespace-nowrap">
                      {isStockViewer ? (
                        item.product.sku
                      ) : (
                        <Link
                          href={`/products/${item.product.id}`}
                          className="hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {item.product.sku}
                        </Link>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[220px] whitespace-normal font-medium text-[12px]">
                      <span className="line-clamp-2">{item.product.name}</span>
                      <span className="mt-0.5 block text-[10px] font-normal leading-tight text-muted-foreground md:hidden">
                        {item.warehouse.name}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-[12px] md:table-cell">{item.warehouse.name}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {item.product.category && (
                        <Badge variant="secondary" className="font-normal text-[10px] px-1.5 py-0 h-4">{item.product.category}</Badge>
                      )}
                    </TableCell>
                    <TableCell className={`text-right text-[12px] font-semibold tabular-nums ${item.quantity < 0 ? "text-danger" : ""}`}>
                      {formatId.format(item.quantity)}
                    </TableCell>
                    <TableCell>
                      {item.quantity < 0 ? (
                        <Badge className="bg-danger-solid text-white hover:bg-danger-solid text-[10px] px-1.5 py-0 h-4">Minus</Badge>
                      ) : item.quantity === 0 ? (
                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-4">Habis</Badge>
                      ) : item.quantity < 10 ? (
                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-4">Rendah</Badge>
                      ) : (
                        <Badge className="bg-primary/10 text-primary hover:bg-primary/10 border-primary/20 text-[10px] px-1.5 py-0 h-4">Tersedia</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
        <PaginationControls
          page={page}
          totalPages={totalPages}
          total={total}
          limit={pageLimit}
          itemLabel="produk"
          disabled={loading || refreshing}
          onPageChange={setPage}
        />
      </Card>
    </div>
  );
}

function isInventoryPage(payload: unknown): payload is {
  data: InventoryItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  negativeCount: number;
} {
  if (!payload || typeof payload !== "object") return false;
  const row = payload as Record<string, unknown>;
  return Array.isArray(row.data)
    && typeof row.total === "number"
    && typeof row.page === "number"
    && typeof row.limit === "number"
    && row.limit > 0
    && typeof row.totalPages === "number"
    && typeof row.negativeCount === "number";
}

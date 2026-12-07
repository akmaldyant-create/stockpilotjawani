"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { RefreshCw, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { errorToastOptions } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/info-tip";
import { effectiveFeatures } from "@/lib/features";
import { canViewCost, dashboardCanBuildPo, dashboardLoadsAlerts, dashboardShowsCost } from "@/lib/roles";
import { useLiveStatus } from "@/lib/live-status";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";
import {
  computeDashboardSummary,
  filterAndSortDashboardItems,
  type DashboardSortKey,
  type SortDir,
  type StageFilter,
} from "@/domains/rop/dashboard-metrics";
import { OperationalNoticeBar } from "@/features/dashboard/operational-notice-bar";
import { DashboardKpiStrip } from "@/features/dashboard/dashboard-kpi-strip";
import { DashboardToolbar } from "@/features/dashboard/dashboard-toolbar";
import { DashboardStockTable } from "@/features/dashboard/dashboard-stock-table";
import { SkuDetailDrawer } from "@/features/dashboard/sku-detail-drawer";
import type {
  DashboardFilterTab,
  DashboardRopMeta,
  RopResult,
} from "@/features/dashboard/types";

const PAGE_SIZE = 50;
const PRIMARY_TABS = new Set<DashboardFilterTab>([
  "alert",
  "healthy",
  "slow",
  "deadstock",
  "inactive",
]);

function formatWibTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function defaultSortForTab(
  tab: DashboardFilterTab,
  showCost: boolean,
): { key: DashboardSortKey; dir: SortDir } {
  if (tab === "slow" || tab === "deadstock" || tab === "adoff" || tab === "healthy") {
    return { key: showCost ? "stockValue" : "totalStock", dir: "desc" };
  }
  if (tab === "alert" || tab === "spike" || tab === "resume") {
    return { key: "orderQty", dir: "desc" };
  }
  if (tab === "inactive") {
    return { key: "sku", dir: "asc" };
  }
  return { key: "status", dir: "asc" };
}

export default function DashboardPage() {
  const { data: session } = useSession();
  const subject = session?.user;
  const userFeatures = useMemo(
    () => effectiveFeatures(subject, subject?.allowedFeatures),
    [subject],
  );
  const showCost = dashboardShowsCost(subject);
  const canViewHealth = canViewCost(subject);
  const canBuildPo = dashboardCanBuildPo(subject, userFeatures);
  const canViewProducts = userFeatures.includes("products");
  const canViewMapping = userFeatures.includes("mapping");
  const sidebarAlerts = useSidebarAlerts(
    Boolean(subject) && dashboardLoadsAlerts(subject),
  );

  const [ropData, setRopData] = useState<RopResult[]>([]);
  const [hppMap, setHppMap] = useState<Record<string, number>>({});
  const [meta, setMeta] = useState<DashboardRopMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [filterTab, setFilterTab] = useState<DashboardFilterTab>("alert");
  const [previousTab, setPreviousTab] = useState<DashboardFilterTab>("alert");
  const [stageFilter, setStageFilter] = useState<StageFilter>("ALL");
  const [sortKey, setSortKey] = useState<DashboardSortKey>("orderQty");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [unmappedCount, setUnmappedCount] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function fetchData(retries = 3) {
      for (let i = 0; i < retries; i++) {
        try {
          const r = await fetch("/api/rop");
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = await r.json();
          if (!active) return;
          if (data && Array.isArray(data.items)) {
            setRopData(data.items);
            setHppMap(data.hppMap ?? {});
            setMeta(data.meta ?? null);
            setLoading(false);
            return;
          }
          throw new Error("Invalid response");
        } catch {
          if (!active) return;
          if (i === retries - 1) {
            setError(true);
            setLoading(false);
          }
          await new Promise((res) => setTimeout(res, 1000));
        }
      }
    }
    fetchData();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!canViewMapping) return;
    fetch("/api/unmapped-items?source=scalev&storeOn=true&countOnly=true")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (typeof data?.count === "number") setUnmappedCount(data.count);
        else if (Array.isArray(data)) setUnmappedCount(data.length);
      })
      .catch(() => {});
  }, [canViewMapping]);

  const selectTab = useCallback(
    (nextTab: DashboardFilterTab, options?: { resetStage?: boolean }) => {
      const def = defaultSortForTab(nextTab, showCost);
      if (PRIMARY_TABS.has(filterTab) && !PRIMARY_TABS.has(nextTab)) {
        setPreviousTab(filterTab);
      }
      setFilterTab(nextTab);
      if (options?.resetStage) {
        setStageFilter("ALL");
      }
      setSortKey(def.key);
      setSortDir(def.dir);
      setSearch("");
      setSelectedIds(new Set());
      setPage(1);
    },
    [filterTab, showCost],
  );

  const toggleSort = useCallback((key: DashboardSortKey) => {
    setSortKey((prev) => {
      if (prev === key) {
        setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        return key;
      }
      setSortDir("desc");
      return key;
    });
  }, []);

  const handleRefreshData = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const ropRes = await fetch(`/api/rop?refresh=${Date.now()}`, { cache: "no-store" });
      if (!ropRes.ok) throw new Error(`HTTP ${ropRes.status}`);
      const rop = await ropRes.json();
      if (rop && Array.isArray(rop.items)) {
        setRopData(rop.items);
        setHppMap(rop.hppMap ?? {});
        setMeta(rop.meta ?? null);
        setSelectedIds(new Set());
        toast.success("Data dashboard diperbarui.");
      } else {
        throw new Error("Invalid response");
      }
    } catch {
      toast.error("Gagal memperbarui data terbaru.", errorToastOptions);
    } finally {
      setRefreshing(false);
    }
  }, [refreshing]);

  const summary = useMemo(() => computeDashboardSummary(ropData, hppMap), [ropData, hppMap]);

  const filteredAndSorted = useMemo(
    () =>
      filterAndSortDashboardItems(ropData, hppMap, {
        tab: filterTab,
        stage: stageFilter,
        search,
        sortKey,
        sortDir,
      }),
    [ropData, hppMap, filterTab, stageFilter, search, sortKey, sortDir],
  );

  const drawerItem = useMemo(
    () => (drawerItemId ? ropData.find((r) => r.productId === drawerItemId) ?? null : null),
    [ropData, drawerItemId],
  );

  const liveStatus = useLiveStatus(
    loading ? "Memuat data…" : error ? "" : `${filteredAndSorted.length} produk ditemukan`,
  );

  function clearFilters() {
    setSearch("");
    setStageFilter("ALL");
    setSelectedIds(new Set());
    setPage(1);
    const counts: Record<DashboardFilterTab, number> = {
      alert: summary.alertCount,
      healthy: summary.healthyCount,
      slow: summary.slowMovingCount,
      deadstock: summary.deadstockCount,
      inactive: summary.inactiveCount,
      spike: summary.velocitySpikeCount,
      adoff: summary.adOffCount,
      resume: summary.resumeHintCount,
    };
    if (counts[filterTab] > 0) return;
    const fallback: DashboardFilterTab[] = ["alert", "healthy", "slow", "deadstock", "inactive"];
    selectTab(fallback.find((t) => counts[t] > 0) ?? "alert");
  }

  function toggleSelect(productId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }

  function toggleSelectPage(pageItems: RopResult[]) {
    const ids = pageItems.map((i) => i.productId);
    const allOn = ids.length > 0 && ids.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOn) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return next;
    });
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-3">
      <div role="status" className="sr-only">{liveStatus}</div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Dashboard</h1>
          {meta && (
            <div className="inline-flex items-center gap-1.5">
              <InfoTip
                side="bottom"
                tip={
                  meta.gacorConnected
                    ? `Sinyal iklan Gacor tersambung — diperbarui ${
                        meta.generatedAt
                          ? `${formatWibTime(meta.generatedAt)} WIB`
                          : (meta.gacorAsOfDate ?? "aktif")
                      }`
                    : "Sinyal iklan Gacor belum tersambung — sementara memakai mode Non-Ads"
                }
              >
                <span className="inline-flex cursor-help items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] text-muted-foreground">
                  <span
                    className={`size-1.5 rounded-full ${meta.gacorConnected ? "bg-success-solid" : "bg-neutral-solid"}`}
                  />
                  {meta.gacorConnected
                    ? `Gacor · ${
                        meta.generatedAt
                          ? formatWibTime(meta.generatedAt)
                          : (meta.gacorAsOfDate ?? "aktif")
                      }`
                    : "Non-Ads"}
                </span>
              </InfoTip>
              <button
                type="button"
                onClick={handleRefreshData}
                disabled={refreshing || loading}
                aria-label="Perbarui data dashboard"
                title="Tarik data stok & sinyal iklan terbaru"
                className="inline-flex size-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw className={cn("size-3", refreshing && "animate-spin")} />
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canBuildPo && (
            <Link
              href="/pembelian"
              className={cn(
                buttonVariants({ variant: "outline", className: "h-9 px-3.5 text-[13px] font-medium" }),
              )}
            >
              <ShoppingBag className="mr-1.5 size-4" />
              Kelola Pembelian
            </Link>
          )}
        </div>
      </div>

      <div className="flex min-w-0 max-w-full flex-col gap-3" aria-busy={loading || undefined}>
        {loading ? (
          <div className="py-10 text-center text-[13px] text-muted-foreground">
            Memuat analisis stok dan forecast…
          </div>
        ) : error ? (
          <Card className="border-danger-border bg-danger-muted/50" role="alert">
            <CardContent className="py-6 text-center">
              <p className="mb-1 text-[14px] font-medium text-danger">Data dashboard gagal dimuat</p>
              <p className="mb-3 text-[12px] text-muted-foreground">
                Periksa koneksi lalu tekan Muat ulang.
              </p>
              <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
                Muat ulang
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <OperationalNoticeBar
              features={userFeatures}
              alerts={sidebarAlerts}
              unmappedScalevCount={unmappedCount}
              missingSalesDates={meta?.missingSalesDates ?? []}
              gacorDisconnected={meta ? !meta.gacorConnected : false}
              autoSyncFailed={meta?.autoRestockSync?.status === "FAILED"}
            />
            <DashboardKpiStrip
              summary={summary}
              activeTab={filterTab}
              showCost={showCost}
              canViewHealth={canViewHealth}
              onSelectTab={(tab) => selectTab(tab, { resetStage: true })}
            />
            <DashboardToolbar
              summary={summary}
              filterTab={filterTab}
              stageFilter={stageFilter}
              search={search}
              canBuildPo={canBuildPo}
              selectedIds={selectedIds}
              onSelectTab={(tab) => selectTab(tab)}
              onCloseAnomaly={() => selectTab(previousTab)}
              onStageChange={(s) => { setStageFilter(s); setSelectedIds(new Set()); setPage(1); }}
              onSearchChange={(v) => { setSearch(v); setPage(1); }}
            />
            <DashboardStockTable
              items={filteredAndSorted}
              totalCatalogCount={ropData.length}
              hppMap={hppMap}
              activeTab={filterTab}
              search={search}
              page={page}
              pageSize={PAGE_SIZE}
              sortKey={sortKey}
              sortDir={sortDir}
              showCost={showCost}
              canBuildPo={canBuildPo}
              selectedIds={selectedIds}
              onToggleSort={toggleSort}
              onPageChange={setPage}
              onClearFilters={clearFilters}
              onToggleSelect={toggleSelect}
              onToggleSelectPage={toggleSelectPage}
              onSelectItem={(item) => setDrawerItemId(item.productId)}
            />
          </>
        )}
      </div>

      <SkuDetailDrawer
        item={drawerItem}
        hppMap={hppMap}
        showCost={showCost}
        canBuildPo={canBuildPo}
        canViewProducts={canViewProducts}
        onClose={() => setDrawerItemId(null)}
      />
    </div>
  );
}

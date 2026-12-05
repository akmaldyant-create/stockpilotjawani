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
import { effectiveFeatures } from "@/lib/features";
import { canManageReorder, canViewCost, dashboardCanBuildPo, dashboardLoadsAlerts, dashboardShowsCost } from "@/lib/roles";
import { useLiveStatus } from "@/lib/live-status";
import { useSidebarAlerts } from "@/lib/use-sidebar-alerts";
import {
  computeDashboardSummary,
  filterAndSortDashboardItems,
  type DashboardSortKey,
  type RestockFilter,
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

function formatWibDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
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
  const canToggleReorder = canManageReorder(subject);
  const canViewProducts = userFeatures.includes("products");
  const canViewMapping = userFeatures.includes("mapping");
  const canUpload = userFeatures.includes("upload");
  const sidebarAlerts = useSidebarAlerts(
    Boolean(subject) && dashboardLoadsAlerts(subject),
  );

  const [ropData, setRopData] = useState<RopResult[]>([]);
  const [hppMap, setHppMap] = useState<Record<string, number>>({});
  const [meta, setMeta] = useState<DashboardRopMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [filterTab, setFilterTab] = useState<DashboardFilterTab>("alert");
  const [stageFilter, setStageFilter] = useState<StageFilter>("ALL");
  const [restockFilter, setRestockFilter] = useState<RestockFilter>("ALL");
  const [sortKey, setSortKey] = useState<DashboardSortKey>("orderQty");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [unmappedCount, setUnmappedCount] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [syncingRestock, setSyncingRestock] = useState(false);
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null);

  useEffect(() => {
    async function fetchData(retries = 3) {
      for (let i = 0; i < retries; i++) {
        try {
          const r = await fetch("/api/rop");
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = await r.json();
          if (data && Array.isArray(data.items)) {
            setRopData(data.items);
            setHppMap(data.hppMap ?? {});
            setMeta(data.meta ?? null);
            setLoading(false);
            return;
          }
          throw new Error("Invalid response");
        } catch {
          if (i === retries - 1) {
            setError(true);
            setLoading(false);
          }
          await new Promise((res) => setTimeout(res, 1000));
        }
      }
    }
    fetchData();

    if (canViewMapping) {
      fetch("/api/unmapped-items?source=scalev&storeOn=true")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => { if (Array.isArray(data)) setUnmappedCount(data.length); })
        .catch(() => {});
    }
  }, [canViewMapping]);

  const selectTab = useCallback(
    (nextTab: DashboardFilterTab) => {
      const def = defaultSortForTab(nextTab, showCost);
      setFilterTab(nextTab);
      setSortKey(def.key);
      setSortDir(def.dir);
      setSearch("");
      setPage(1);
    },
    [showCost],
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

  const handleSyncRestock = useCallback(async () => {
    if (syncingRestock) return;
    setSyncingRestock(true);
    try {
      const res = await fetch("/api/rop/sync-restock", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || "Gagal");

      const ropRes = await fetch(`/api/rop?refresh=${Date.now()}`, { cache: "no-store" });
      if (ropRes.ok) {
        const rop = await ropRes.json();
        if (rop && Array.isArray(rop.items)) {
          setRopData(rop.items);
          setHppMap(rop.hppMap ?? {});
          setMeta(rop.meta ?? null);
        }
      }

      if (data.status === "SKIPPED") {
        toast.warning(
          data.reason === "NO_TODAY_SPEND_YET"
            ? "Spending hari ini belum masuk di Gacor — status restock dipertahankan agar tidak salah stop."
            : "Gacor sedang tidak terhubung — status restock dipertahankan.",
        );
      } else {
        toast.success(
          `Status restock diperbarui (${data.stoppedCount} distop, ${data.resumedCount} diaktifkan lagi).`,
        );
      }
    } catch {
      toast.error("Gagal mengecek status restock dari Gacor.", errorToastOptions);
    } finally {
      setSyncingRestock(false);
    }
  }, [syncingRestock]);

  const summary = useMemo(() => computeDashboardSummary(ropData, hppMap), [ropData, hppMap]);

  const filteredAndSorted = useMemo(
    () =>
      filterAndSortDashboardItems(ropData, hppMap, {
        tab: filterTab,
        stage: stageFilter,
        restockFilter,
        search,
        sortKey,
        sortDir,
      }),
    [ropData, hppMap, filterTab, stageFilter, restockFilter, search, sortKey, sortDir],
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
    setRestockFilter("ALL");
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
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] text-muted-foreground">
              <span
                className={`size-1.5 rounded-full ${meta.gacorConnected ? "bg-success-solid" : "bg-neutral-solid"}`}
              />
              {meta.gacorConnected
                ? `Gacor tersambung${meta.gacorAsOfDate ? ` · ${meta.gacorAsOfDate}` : ""}`
                : "Mode non-ads"}
            </span>
          )}
          {meta && (
            <span
              title={
                meta.autoRestockSync
                  ? meta.autoRestockSync.status === "SKIPPED"
                    ? meta.autoRestockSync.reason === "NO_TODAY_SPEND_YET"
                      ? "Spending hari ini belum masuk — status lama dipertahankan"
                      : "Koneksi Gacor belum tersedia — status lama dipertahankan"
                    : meta.autoRestockSync.status === "FAILED"
                      ? `Gagal: ${meta.autoRestockSync.reason ?? "Error"}`
                      : `${meta.autoRestockSync.stoppedCount} distop, ${meta.autoRestockSync.resumedCount} diaktifkan dari ${meta.autoRestockSync.checkedCount} SKU iklan`
                  : "Cek otomatis Stop Restock berjalan tiap hari pukul 10:00 & 13:00 WIB"
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] text-muted-foreground"
            >
              <span
                className={`size-1.5 rounded-full ${
                  !meta.autoRestockSync
                    ? "bg-neutral-solid"
                    : meta.autoRestockSync.status === "SUCCEEDED"
                      ? "bg-success-solid"
                      : meta.autoRestockSync.status === "SKIPPED"
                        ? "bg-warning-solid"
                        : "bg-danger-solid"
                }`}
              />
              {!meta.autoRestockSync
                ? "Auto restock · 10:00 & 13:00 WIB"
                : meta.autoRestockSync.status === "SUCCEEDED"
                  ? `Auto restock · ${formatWibDateTime(meta.autoRestockSync.lastRunAt)} WIB`
                  : meta.autoRestockSync.status === "SKIPPED"
                    ? `Auto restock ditahan · ${formatWibDateTime(meta.autoRestockSync.lastRunAt)} WIB`
                    : `Auto restock gagal · ${formatWibDateTime(meta.autoRestockSync.lastRunAt)} WIB`}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canToggleReorder && (
            <Button
              variant="outline"
              size="sm"
              disabled={syncingRestock || loading}
              onClick={handleSyncRestock}
              className="h-9 px-3 text-[13px] font-medium"
            >
              <RefreshCw className={cn("mr-1.5 size-3.5", syncingRestock && "animate-spin")} />
              {syncingRestock ? "Mengecek…" : "Cek Status Restock"}
            </Button>
          )}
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
            />
            <DashboardKpiStrip
              summary={summary}
              activeTab={filterTab}
              showCost={showCost}
              canViewHealth={canViewHealth}
              onSelectTab={selectTab}
            />
            <DashboardToolbar
              summary={summary}
              filterTab={filterTab}
              stageFilter={stageFilter}
              restockFilter={restockFilter}
              search={search}
              canBuildPo={canBuildPo}
              selectedIds={selectedIds}
              onSelectTab={selectTab}
              onStageChange={(s) => { setStageFilter(s); setPage(1); }}
              onRestockFilterChange={(r) => { setRestockFilter(r); setPage(1); }}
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
              canUpload={canUpload}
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

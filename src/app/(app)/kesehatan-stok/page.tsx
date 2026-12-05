"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  HealthRangeDays,
  InventoryHealthResponse,
} from "@/domains/inventory-health/types";
import { AgingBucketPanel } from "@/features/inventory-health/aging-bucket-panel";
import { CapitalCompositionChart } from "@/features/inventory-health/capital-composition-chart";
import { FillRateChart } from "@/features/inventory-health/fill-rate-chart";
import { HealthKpiStrip } from "@/features/inventory-health/health-kpi-strip";
import { LiquidationPanel } from "@/features/inventory-health/liquidation-panel";
import { PoStuckOverrideChart } from "@/features/inventory-health/po-stuck-override-chart";
import { SupplierPoTabs } from "@/features/inventory-health/supplier-po-tabs";
import { canViewCost } from "@/lib/roles";

const RANGE_OPTIONS: HealthRangeDays[] = [14, 30, 60, 90];

export default function KesehatanStokPage() {
  const { data: session, status: sessionStatus } = useSession();
  const canSeeHealth = canViewCost(session?.user);

  const [rangeDays, setRangeDays] = useState<HealthRangeDays>(30);
  const [warehouseId, setWarehouseId] = useState<string>("all");
  const [data, setData] = useState<InventoryHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchHealth = useCallback(
    async (opts?: { forceRefresh?: boolean }) => {
      if (!canSeeHealth) return;
      const isForce = Boolean(opts?.forceRefresh);
      if (isForce) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          range: String(rangeDays),
          warehouseId,
        });
        if (isForce) params.set("refresh", String(Date.now()));
        const res = await fetch(`/api/inventory-health?${params}`, {
          cache: "no-store",
        });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body) {
          throw new Error(body?.error || "Gagal memuat data Kesehatan Stok");
        }
        setData(body as InventoryHealthResponse);
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : "Gagal memuat data Kesehatan Stok",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [canSeeHealth, rangeDays, warehouseId],
  );

  useEffect(() => {
    if (sessionStatus === "loading" || !canSeeHealth) return;
    void Promise.resolve().then(() => fetchHealth());
  }, [sessionStatus, canSeeHealth, fetchHealth]);

  const effectiveLoading = sessionStatus === "loading" || (canSeeHealth && loading);

  if (sessionStatus !== "loading" && !canSeeHealth) {
    return (
      <Card className="py-0">
        <CardContent className="py-12 text-center">
          <p className="text-[14px] font-semibold text-foreground">
            Akses Terbatas
          </p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            Halaman Kesehatan Stok memerlukan izin melihat HPP &amp; valuasi modal.
          </p>
          <Link
            href="/dashboard"
            className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-border bg-card px-3.5 text-[12.5px] font-medium text-foreground hover:bg-secondary"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Kembali ke Dashboard
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
          Kesehatan Stok
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Rentang hari analisis"
            className="inline-flex items-center rounded-[10px] border border-border bg-card p-0.5"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = rangeDays === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRangeDays(opt)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-[11.5px] font-medium transition-colors ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt}H
                </button>
              );
            })}
          </div>

          <Select
            value={warehouseId}
            onValueChange={(v) => setWarehouseId(v || "all")}
          >
            <SelectTrigger
              size="sm"
              aria-label="Filter gudang"
              className="h-9 w-[165px] bg-card text-[12.5px]"
            >
              <SelectValue>
                {(val: string | null) =>
                  !val || val === "all"
                    ? "Semua Gudang"
                    : (data?.warehouses.find((w) => w.id === val)?.name ?? "Semua Gudang")
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Semua Gudang</SelectItem>
              {(data?.warehouses ?? []).map((wh) => (
                <SelectItem key={wh.id} value={wh.id}>
                  {wh.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={effectiveLoading || refreshing}
            onClick={() => void fetchHealth({ forceRefresh: true })}
            className="h-9 px-3 text-[12.5px] font-medium"
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
            />
            {refreshing ? "Menyegarkan…" : "Muat Ulang"}
          </Button>
        </div>
      </div>

      {effectiveLoading ? (
        <Card className="py-0">
          <CardContent className="py-16 text-center text-[13px] text-muted-foreground">
            Menyusun tren harian kesehatan stok…
          </CardContent>
        </Card>
      ) : error || !data ? (
        <Card className="border-danger-border bg-danger-muted/40 py-0" role="alert">
          <CardContent className="py-10 text-center">
            <p className="text-[14px] font-medium text-danger">
              {error ?? "Data Kesehatan Stok belum tersedia"}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fetchHealth()}
              className="mt-3"
            >
              Coba Lagi
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          <HealthKpiStrip kpis={data.kpis} rangeDays={data.rangeDays} />

          <CapitalCompositionChart data={data.dailyCapital} />

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <FillRateChart data={data.dailyFillRate} />
            <PoStuckOverrideChart data={data.dailyPoQuality} />
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <AgingBucketPanel
              buckets={data.agingBuckets}
              rtsToSlowDead={data.rtsToSlowDead}
            />
            <LiquidationPanel months={data.monthlyLiquidation} />
          </div>

          <SupplierPoTabs
            suppliers={data.supplierRanking}
            topStuckPos={data.topStuckPos}
            recentOverrides={data.recentOverrides}
          />
        </div>
      )}
    </div>
  );
}

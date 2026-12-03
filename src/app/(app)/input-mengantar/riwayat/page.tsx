"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { History } from "lucide-react";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/input-mengantar/bucket-cells";
import { BucketTable, type Bucket, type ListResp } from "@/components/input-mengantar/bucket-table";
import { StageFunnelStrip } from "@/components/input-mengantar/stage-funnel-strip";
import { Card, CardContent } from "@/components/ui/card";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { SearchInput } from "@/components/ui/search-input";

const BASE_HISTORY_TABS: Bucket[] = ["sent", "failed", "excluded"];
const ALL_HISTORY_TABS: Bucket[] = ["sent", "send_uncertain", "failed", "excluded"];
const HISTORY_LIMIT = 100;

interface HistoryListResp extends ListResp {
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function RiwayatContent() {
  const searchParams = useSearchParams();
  const requestedBucket = searchParams.get("bucket");
  const initialTab: Bucket =
    requestedBucket && ALL_HISTORY_TABS.includes(requestedBucket as Bucket)
      ? (requestedBucket as Bucket)
      : "sent";

  const [data, setData] = useState<HistoryListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Bucket>(initialTab);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const lastDebouncedRef = useRef("");

  useEffect(() => {
    const next = searchInput.trim();
    if (next === lastDebouncedRef.current) return;
    const timer = setTimeout(() => {
      lastDebouncedRef.current = next;
      setDebouncedSearch(next);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function fetchHistory() {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          scope: "history",
          bucket: tab,
          page: String(page),
          limit: String(HISTORY_LIMIT),
        });
        if (debouncedSearch) params.set("search", debouncedSearch);

        const res = await fetch(`/api/input-mengantar/list?${params.toString()}`, {
          signal: controller.signal,
        });
        const json = (await res.json()) as HistoryListResp & { error?: string };
        if (!res.ok) throw new Error(json.error ?? "Gagal memuat");
        if (active) setData(json);
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return;
        if (active) toast.error(e instanceof Error ? e.message : "Gagal memuat data");
      } finally {
        if (active) setLoading(false);
      }
    }

    void fetchHistory();
    return () => {
      active = false;
      controller.abort();
    };
  }, [tab, page, debouncedSearch, reloadNonce]);

  const reload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const handleSelectTab = (nextTab: Bucket) => {
    if (nextTab === tab) return;
    setTab(nextTab);
    setPage(1);
  };

  const counts = data?.counts;
  const rows = data?.buckets[tab] ?? [];
  const pagination = data?.pagination ?? { page, limit: HISTORY_LIMIT, total: rows.length, totalPages: 1 };
  const startIdx = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const endIdx = Math.min(pagination.total, pagination.page * pagination.limit);

  const visibleTabs = useMemo(
    () => ((counts?.send_uncertain ?? 0) > 0 || tab === "send_uncertain" ? ALL_HISTORY_TABS : BASE_HISTORY_TABS),
    [counts?.send_uncertain, tab],
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Riwayat Input Mengantar</h1>
      </div>

      <StageFunnelStrip
        stages={visibleTabs}
        activeStage={tab}
        counts={counts}
        onSelect={handleSelectTab}
        showArrows={false}
      />

      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/25 px-4 py-2.5">
            <SearchInput
              size="sm"
              containerClassName="min-w-[220px] max-w-md flex-1"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onClear={() => setSearchInput("")}
              placeholder="Cari semua riwayat (Order ID, penerima, resi, tujuan)"
              aria-label="Cari riwayat Input Mengantar"
            />
            <span className="ml-auto font-mono text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums">
              {pagination.total > 0 ? `${startIdx}–${endIdx} dari ${pagination.total} order` : "0 order"}
            </span>
          </div>

          {loading ? (
            <TableSkeleton withToolbar={false} />
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <History className="mx-auto mb-2.5 h-8 w-8 opacity-40" />
              <p className="text-[13px] font-medium text-foreground">
                {debouncedSearch ? "Tidak ada order yang cocok dengan pencarian" : "Belum ada order di keranjang ini"}
              </p>
            </div>
          ) : (
            <BucketTable key={`${tab}-${pagination.page}`} bucket={tab} rows={rows} onFixed={reload} hideSearch />
          )}

          {pagination.totalPages > 1 && (
            <PaginationControls
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              limit={pagination.limit}
              itemLabel="order"
              disabled={loading}
              onPageChange={setPage}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function InputMengantarRiwayatPage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <RiwayatContent />
    </Suspense>
  );
}

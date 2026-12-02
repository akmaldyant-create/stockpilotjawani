"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/input-mengantar/bucket-cells";
import { BucketTable, type Bucket, type ListResp } from "@/components/input-mengantar/bucket-table";
import { StageFunnelStrip } from "@/components/input-mengantar/stage-funnel-strip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/search-input";

const HISTORY_TABS: Bucket[] = ["sent", "failed", "excluded"];
const HISTORY_LIMIT = 100;

interface HistoryListResp extends ListResp {
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export default function InputMengantarRiwayatPage() {
  const [data, setData] = useState<HistoryListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Bucket>("sent");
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

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Riwayat Input Mengantar</h1>
      </div>

      <StageFunnelStrip
        stages={HISTORY_TABS}
        activeStage={tab}
        counts={counts}
        onSelect={handleSelectTab}
        showArrows={false}
      />

      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/30 px-3.5 py-2.5">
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
            <TableSkeleton />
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
            <div className="flex items-center justify-between border-t border-border px-3.5 py-2.5 text-[12px] text-muted-foreground">
              <span className="tabular-nums">
                Menampilkan {startIdx}–{endIdx} dari {pagination.total} order
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-[12px]"
                  disabled={loading || pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Sebelumnya
                </Button>
                <span className="px-1 font-medium tabular-nums text-foreground">
                  Hal {pagination.page} / {pagination.totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-[12px]"
                  disabled={loading || pagination.page >= pagination.totalPages}
                  onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                >
                  Berikutnya
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { History } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { TableSkeleton } from "@/components/input-mengantar/bucket-cells";
import { BucketTable, type Bucket, type ListResp } from "@/components/input-mengantar/bucket-table";
import { StageFunnelStrip } from "@/components/input-mengantar/stage-funnel-strip";

const HISTORY_TABS: Bucket[] = ["sent", "failed", "excluded"];

export default function InputMengantarRiwayatPage() {
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Bucket>("sent");

  const load = useCallback(async (withSpinner = true) => {
    if (withSpinner) setLoading(true);
    try {
      const res = await fetch("/api/input-mengantar/list");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal memuat");
      setData(json);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memuat data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/input-mengantar/list")
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Gagal memuat");
        if (active) setData(json);
      })
      .catch((e) => {
        if (active) toast.error(e instanceof Error ? e.message : "Gagal memuat data");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const counts = data?.counts;
  const rows = data?.buckets[tab] ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Riwayat Input Mengantar</h1>
      </div>

      <StageFunnelStrip
        stages={HISTORY_TABS}
        activeStage={tab}
        counts={counts}
        onSelect={setTab}
        showArrows={false}
      />

      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-0">
          {loading ? (
            <TableSkeleton />
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <History className="mx-auto mb-2.5 h-8 w-8 opacity-40" />
              <p className="text-[13px] font-medium text-foreground">Belum ada order di keranjang ini</p>
            </div>
          ) : (
            <BucketTable key={tab} bucket={tab} rows={rows} onFixed={load} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

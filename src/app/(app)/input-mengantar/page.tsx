"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDownUp, RefreshCw, Send, Truck, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import { TableSkeleton } from "@/components/input-mengantar/bucket-cells";
import { BucketTable, fmtDate, type Bucket, type ListResp } from "@/components/input-mengantar/bucket-table";
import { SendReviewSheet } from "@/components/input-mengantar/send-review-sheet";
import { StageFunnelStrip } from "@/components/input-mengantar/stage-funnel-strip";
import {
  INPUT_MENGANTAR_PULL_PROFILE,
  SyncJobProgressSlot,
  type SyncJobClient,
} from "@/features/packing-scan/sync-job-progress";
import { formatInputMengantarPullToast } from "@/features/sync-job/sync-toasts";
import { useSyncJobController } from "@/features/sync-job/use-sync-job";

// Urutan tahap kerja yang sebenarnya (lihat pull/route.ts): stok/gudang dicek dulu, baru
// kodepos, notes, lalu mapping CS — order berhenti di tahap pertama yang gagal.
const ACTIVE_STAGES: Bucket[] = ["stok_kurang", "bad_kodepos", "needs_review", "ready"];

export default function InputMengantarPage() {
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const pull = useSyncJobController({ kind: "INPUT_MENGANTAR_PULL", endpoint: "/api/input-mengantar/pull" });
  const [sending, setSending] = useState(false);
  const [reprioritizing, setReprioritizing] = useState(false);
  const [sendReviewOpen, setSendReviewOpen] = useState(false);
  const [tab, setTab] = useState<Bucket>("ready");

  const load = useCallback(async (): Promise<ListResp | null> => {
    try {
      const res = await fetch("/api/input-mengantar/list?scope=active");
      const json = (await res.json()) as ListResp & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Gagal memuat");
      setData(json);
      return json;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memuat data");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const reprioritizeThenLoad = useCallback(
    async (announce = false) => {
      setReprioritizing(true);
      let changed = 0;
      try {
        const res = await fetch("/api/input-mengantar/reprioritize", { method: "POST" });
        const json = await res.json().catch(() => ({}));
        changed = typeof json.changed === "number" ? json.changed : 0;
        if (announce && res.ok) {
          toast.success(`Prioritas diperbarui — ${changed} order berpindah keranjang`);
        }
      } catch {
        // best-effort: kalau gagal, tetap tampilkan data apa adanya
      } finally {
        setReprioritizing(false);
      }
      if (changed > 0 || announce) {
        await load();
      }
    },
    [load],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const initial = await load();
      if (cancelled || !initial) return;
      if ((initial.counts?.stok_kurang ?? 0) > 0) {
        await reprioritizeThenLoad(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, reprioritizeThenLoad]);

  const beginPull = useCallback(async () => {
    const result = await pull.start();
    if (result.ok) return;
    if (result.error === "timeout") toast.error("Tarik order terlalu lama dan dihentikan. Coba lagi.");
    else if (result.error === "network") toast.error("Gagal menarik order");
    else toast.error(result.error);
  }, [pull]);

  const finishPull = useCallback(
    (job: SyncJobClient) => {
      pull.finish();
      if (job.status === "FAILED") {
        toast.error(job.error ? `Tarik order gagal: ${job.error}` : "Gagal menarik order");
        return;
      }
      toast.success(formatInputMengantarPullToast(job.result ?? {}));
      void load();
    },
    [load, pull],
  );

  async function handleSendAll(dryRun = false) {
    const ready = data?.buckets.ready ?? [];
    if (ready.length === 0) {
      toast.info("Tidak ada order siap kirim");
      setSendReviewOpen(false);
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/input-mengantar/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderIds: ready.map((r) => r.scalevOrderId), dryRun }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal mengirim");
      const nBatch = json.batches?.length ?? 0;
      const okBatch = (json.batches ?? []).filter((b: { ok: boolean }) => b.ok).length;
      const pickupSuffix = json.pickupSchedule?.label ? ` — pickup ${json.pickupSchedule.label}` : "";
      const batchErrors = [
        ...new Set(
          (json.batches ?? [])
            .filter((batch: { ok: boolean; error?: string }) => !batch.ok && batch.error)
            .map((batch: { error: string }) => batch.error),
        ),
      ];
      const batchErrorSuffix = batchErrors.length > 0 ? ` — ${batchErrors.slice(0, 2).join("; ")}` : "";
      const divertedSuffix =
        (json.diverted?.needsReview ?? 0) > 0 || (json.diverted?.badKodepos ?? 0) > 0 || (json.diverted?.stokKurang ?? 0) > 0
          ? ` — tertahan: Masalah Stok ${json.diverted?.stokKurang ?? 0}, Kodepos ${json.diverted?.badKodepos ?? 0}, Perlu Dicek ${json.diverted?.needsReview ?? 0}`
          : "";
      if (json.dryRun) {
        toast.warning(`${json.note ?? "Mode uji: order tidak dibuat."} (${nBatch} batch gudang+kurir tersusun)${pickupSuffix}${divertedSuffix}`);
      } else if ((json.failed ?? 0) > 0) {
        toast.error(`Terkirim ${json.sent ?? 0}, gagal ${json.failed ?? 0} — ${okBatch}/${nBatch} batch berhasil${pickupSuffix}${divertedSuffix}${batchErrorSuffix}`);
      } else {
        toast.success(`Terkirim ${json.sent ?? 0}, gagal ${json.failed ?? 0} — ${okBatch}/${nBatch} batch berhasil${pickupSuffix}${divertedSuffix}`);
      }
      setSendReviewOpen(false);
      if (json.dryRun) {
        await load();
      } else if (json.cycleClosed) {
        await load();
        await beginPull();
      } else {
        await load();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal mengirim ke Mengantar");
    } finally {
      setSending(false);
    }
  }

  const counts = data?.counts;
  const rows = data?.buckets[tab] ?? [];
  const unmappedCount = (data?.buckets.stok_kurang ?? []).filter((r) => r.needsReviewReason === "unmapped_item").length;
  const unmappedAssigneeCount = (data?.buckets.needs_review ?? []).filter((r) => r.needsReviewReason === "assignee_unmapped").length;
  const uncertainCount = counts?.send_uncertain ?? 0;

  const readySummary = useMemo(() => {
    const ready = data?.buckets.ready ?? [];
    const warehouses = new Map<string, number>();
    const handlers = new Map<string, number>();
    for (const row of ready) {
      const name = row.origin?.trim() || "Gudang belum diketahui";
      warehouses.set(name, (warehouses.get(name) ?? 0) + 1);
      const handler = row.scalevHandlerName?.trim() || row.scalevHandlerEmail?.trim() || "CS belum diketahui";
      handlers.set(handler, (handlers.get(handler) ?? 0) + 1);
    }
    return {
      orders: ready.length,
      quantity: ready.reduce((total, row) => total + (row.quantity ?? 0), 0),
      cod: ready.filter((row) => row.paymentMethod === "cod").length,
      nonCod: ready.filter((row) => row.paymentMethod !== "cod").length,
      warehouses: [...warehouses.entries()].sort((a, b) => b[1] - a[1]),
      handlers: [...handlers.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [data]);

  const hasReadyToolbarCta = tab === "ready" && rows.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <InfoTip
            tip="Order diperiksa berurutan: stok → kodepos → notes → CS Mengantar → siap dikirim."
            className="cursor-help"
          >
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Input Mengantar</h1>
          </InfoTip>
          {data?.lastPulledAt ? (
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Terakhir tarik: <span className="font-mono tabular-nums">{fmtDate(data.lastPulledAt)}</span>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => reprioritizeThenLoad(true)}
            disabled={reprioritizing || pull.syncing}
            variant="outline"
          >
            <ArrowDownUp className="h-4 w-4" />
            {reprioritizing ? "Mengisi slot..." : "Isi Slot Stok Kosong"}
          </Button>
          <Button
            onClick={() => { void beginPull(); }}
            disabled={pull.syncing}
            variant={hasReadyToolbarCta ? "outline" : "default"}
          >
            <RefreshCw className={`h-4 w-4 ${pull.syncing ? "animate-spin" : ""}`} />
            {pull.syncing ? "Menarik..." : "Tarik Order dari Scalev"}
          </Button>
        </div>
      </div>

      <SyncJobProgressSlot
        starting={pull.starting}
        jobId={pull.jobId}
        profile={INPUT_MENGANTAR_PULL_PROFILE}
        onDone={finishPull}
      />

      {uncertainCount > 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-danger-border bg-danger-muted px-4 py-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
          <p className="flex-1 text-[12.5px] text-danger">
            <span className="font-mono font-semibold tabular-nums">{uncertainCount} order</span> berstatus hasil kirim belum pasti (timeout/gagal sync) dan masih menahan alokasi stok. Periksa di Mengantar sebelum tarik ulang.
          </p>
          <Link
            href="/input-mengantar/riwayat?bucket=send_uncertain"
            className={buttonVariants({ size: "sm", variant: "outline", className: "h-8 shrink-0 bg-card" })}
          >
            Cek di Riwayat
          </Link>
        </div>
      )}

      {unmappedCount > 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-warning-border bg-warning-muted px-4 py-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
          <p className="flex-1 text-[12.5px] text-warning">
            <span className="font-mono font-semibold tabular-nums">{unmappedCount} order</span> berisi produk yang belum dipetakan ke Mengantar — order ini belum bisa dikirim sampai dipetakan.
          </p>
          <Link href="/mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "h-8 shrink-0 bg-card" })}>
            Buka Pemetaan
          </Link>
        </div>
      )}

      {unmappedAssigneeCount > 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-danger-border bg-danger-muted px-4 py-2.5">
          <UserRound className="h-4 w-4 shrink-0 text-danger" />
          <p className="flex-1 text-[12.5px] text-danger">
            <span className="font-mono font-semibold tabular-nums">{unmappedAssigneeCount} order</span> belum memiliki mapping handler Scalev ke user Mengantar. Order ditahan agar resi tidak dibuat tanpa penugasan CS.
          </p>
          <Link href="/input-mengantar/handler-mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "h-8 shrink-0 bg-card" })}>
            Buka Mapping Handler
          </Link>
        </div>
      )}

      <StageFunnelStrip
        stages={ACTIVE_STAGES}
        activeStage={tab}
        counts={counts}
        onSelect={setTab}
        showArrows
      />

      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-0">
          {loading ? (
            <TableSkeleton />
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <Truck className="mx-auto mb-2.5 h-8 w-8 opacity-40" />
              <p className="text-[13px] font-medium text-foreground">Belum ada order di keranjang ini</p>
              <p className="mt-0.5 text-[12px]">Klik &quot;Tarik Order dari Scalev&quot; untuk mulai.</p>
            </div>
          ) : (
            <BucketTable
              key={tab}
              bucket={tab}
              rows={rows}
              onFixed={load}
              toolbarAction={
                tab === "ready" ? (
                  <Button
                    size="sm"
                    className="h-8 px-3 text-[12px]"
                    onClick={() => setSendReviewOpen(true)}
                    disabled={sending || pull.syncing || rows.length === 0}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sending ? "Mengirim..." : `Tinjau & Kirim ${rows.length} Order`}
                  </Button>
                ) : undefined
              }
            />
          )}
        </CardContent>
      </Card>

      <SendReviewSheet
        open={sendReviewOpen}
        onOpenChange={setSendReviewOpen}
        summary={readySummary}
        sending={sending}
        pullSyncing={pull.syncing}
        onSend={handleSendAll}
      />
    </div>
  );
}

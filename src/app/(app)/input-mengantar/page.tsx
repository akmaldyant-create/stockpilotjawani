"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Truck,
  RefreshCw,
  Send,
  AlertTriangle,
  ChevronRight,
  ArrowDownUp,
  PackageCheck,
  Warehouse,
  Banknote,
  Clock3,
  UserRound,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "sonner";
import Link from "next/link";
import { InfoTip } from "@/components/info-tip";
import { BucketTable, TAB_META, fmtDate, type Bucket, type ListResp } from "@/components/input-mengantar/bucket-table";
import {
  INPUT_MENGANTAR_PULL_PROFILE,
  SyncJobProgressSlot,
  type SyncJobClient,
} from "@/features/packing-scan/sync-job-progress";
import { formatInputMengantarPullToast } from "@/features/sync-job/sync-toasts";
import { useSyncJobController } from "@/features/sync-job/use-sync-job";

// Urutan tahap kerja yang sebenarnya (lihat pull/route.ts): stok/gudang dicek dulu, baru
// kodepos, notes, lalu mapping CS — order berhenti di tahap pertama yang gagal. Ditampilkan sebagai
// funnel biar kelihatan jelas order harus lolos tahap sebelah kiri dulu baru lanjut.
const ACTIVE_STAGES: Bucket[] = ["stok_kurang", "bad_kodepos", "needs_review", "ready"];

export default function InputMengantarPage() {
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const pull = useSyncJobController({ kind: "INPUT_MENGANTAR_PULL", endpoint: "/api/input-mengantar/pull" });
  const [sending, setSending] = useState(false);
  const [reprioritizing, setReprioritizing] = useState(false);
  const [sendReviewOpen, setSendReviewOpen] = useState(false);
  const [tab, setTab] = useState<Bucket>("ready");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/input-mengantar/list");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal memuat");
      setData(json);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memuat data");
    } finally {
      // Loading penuh hanya dipakai saat halaman pertama kali dibuka. Refresh setelah aksi
      // harus mempertahankan BucketTable supaya filter, grup expand, dan posisi scroll tidak
      // kembali ke awal setiap kali satu order selesai diperbaiki.
      setLoading(false);
    }
  }, []);

  // Isi slot alokasi yang kosong (tanpa narik Scalev), lalu muat. Pemenang yang sudah masuk
  // kodepos/notes/ready tidak diacak atau diturunkan kembali ke gerbang stok.
  const reprioritizeThenLoad = useCallback(
    async (announce = false) => {
      setReprioritizing(true);
      try {
        const res = await fetch("/api/input-mengantar/reprioritize", { method: "POST" });
        const json = await res.json().catch(() => ({}));
        if (announce && res.ok) {
          toast.success(`Prioritas diperbarui — ${json.changed ?? 0} order berpindah keranjang`);
        }
      } catch {
        // best-effort: kalau gagal, tetap tampilkan data apa adanya
      } finally {
        setReprioritizing(false);
      }
      await load();
    },
    [load],
  );

  useEffect(() => {
      // Tampilkan data yang ada dulu, lalu isi slot kosong memakai skor cache hasil Tarik Order.
      // Tidak ada panggilan API skor dan tidak ada pengacakan pemenang dari proses ini.
    (async () => {
      await load();
      await reprioritizeThenLoad();
    })();
  }, [load, reprioritizeThenLoad]);

  const beginPull = useCallback(async () => {
    const result = await pull.start();
    if (result.ok) return;
    if (result.error === "timeout") toast.error("Tarik order terlalu lama dan dihentikan. Coba lagi.");
    else if (result.error === "network") toast.error("Gagal menarik order");
    else toast.error(result.error);
  }, [pull]);

  const finishPull = useCallback((job: SyncJobClient) => {
    pull.finish();
    if (job.status === "FAILED") {
      toast.error(job.error ? `Tarik order gagal: ${job.error}` : "Gagal menarik order");
      return;
    }
    toast.success(formatInputMengantarPullToast(job.result ?? {}));
    void load();
  }, [load, pull]);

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
        // Kirim sukses menutup run aktif. Muat ulang dulu supaya daftar siap tidak
        // tertinggal, lalu tarik siklus baru di belakang.
        await load();
        await beginPull();
      } else {
        // Gagal sebagian/timeout: jangan reset atau tarik ulang secara buta.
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

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="flex min-w-0 items-center gap-1.5">
            <InfoTip
              tip="Order diperiksa berurutan: stok → kodepos → notes → CS Mengantar → siap dikirim."
              className="cursor-help"
            >
              <h1 className="min-w-0 text-[22px] font-semibold tracking-tight flex items-center gap-2">
                <Truck className="h-5 w-5 shrink-0 text-primary" /> Input Mengantar
              </h1>
            </InfoTip>
          </div>
          {data?.lastPulledAt ? (
            <p className="mt-0.5 text-[12px] text-muted-foreground">Terakhir tarik: {fmtDate(data.lastPulledAt)}.</p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => reprioritizeThenLoad(true)} disabled={reprioritizing || pull.syncing} variant="outline">
            <ArrowDownUp className="h-4 w-4" />
            {reprioritizing ? "Mengisi slot..." : "Isi Slot Stok Kosong"}
          </Button>
          <Button onClick={() => { void beginPull(); }} disabled={pull.syncing}>
            <RefreshCw className={`h-4 w-4 ${pull.syncing ? "animate-spin" : ""}`} />
            {pull.syncing ? "Menarik..." : "Tarik Order dari Scalev"}
          </Button>
        </div>
      </div>

      <SyncJobProgressSlot starting={pull.starting} jobId={pull.jobId} profile={INPUT_MENGANTAR_PULL_PROFILE} onDone={finishPull} />

      {/* Banner: produk belum dipetakan — tampil di tab manapun, gak cuma pas buka "Perlu Dicek" */}
      {unmappedCount > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-warning-border bg-warning-muted px-4 py-3">
          <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
          <p className="flex-1 text-[13px] text-warning">
            <span className="font-semibold">{unmappedCount} order</span> berisi produk yang belum dipetakan ke Mengantar — order ini gak bisa dikirim sampai dipetakan.
          </p>
          <Link href="/mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "shrink-0 bg-background" })}>
            Buka Pemetaan
          </Link>
        </div>
      )}

      {unmappedAssigneeCount > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-danger-border bg-danger-muted px-4 py-3">
          <UserRound className="h-4 w-4 shrink-0 text-danger" />
          <p className="flex-1 text-[13px] text-danger">
            <span className="font-semibold">{unmappedAssigneeCount} order</span> belum memiliki mapping handler Scalev ke user Mengantar. Order ditahan agar resi tidak dibuat tanpa penugasan CS.
          </p>
          <Link href="/input-mengantar/handler-mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "shrink-0 bg-background" })}>
            Buka Mapping Handler
          </Link>
        </div>
      )}

      {/* Funnel 4 tahap: order harus lolos tahap kiri dulu baru lanjut ke kanan */}
      <div className="flex flex-col sm:flex-row items-stretch gap-1.5">
        {ACTIVE_STAGES.map((key, i) => {
          const meta = TAB_META[key];
          const Icon = meta.icon;
          const active = tab === key;
          return (
            <Fragment key={key}>
              <button
                onClick={() => setTab(key)}
                className="flex-1 text-left"
                aria-pressed={active}
                aria-label={`${meta.label}, ${counts?.[key] ?? 0} order`}
              >
                <Card className={`h-full rounded-xl transition-colors ${active ? "ring-2 ring-primary" : "ring-1 ring-border"}`}>
                  <CardContent className="py-3 px-3.5">
                    <Icon className={`h-4 w-4 ${meta.tone} mb-0.5`} />
                    <p className="text-[22px] font-semibold tabular-nums leading-tight">{counts?.[key] ?? 0}</p>
                    <p className="text-xs font-medium text-muted-foreground">{meta.label}</p>
                  </CardContent>
                </Card>
              </button>
              {i < ACTIVE_STAGES.length - 1 && (
                <div className="hidden sm:flex items-center justify-center text-muted-foreground">
                  <ChevronRight className="h-5 w-5" />
                </div>
              )}
            </Fragment>
          );
        })}
      </div>

      {/* Action bar for ready bucket */}
      {tab === "ready" && (
        <div className="flex justify-end gap-2">
          <Button onClick={() => setSendReviewOpen(true)} disabled={sending || pull.syncing || rows.length === 0} variant="default">
            <Send className="h-4 w-4" />
            {sending ? "Mengirim..." : `Tinjau & Kirim ${rows.length} Order`}
          </Button>
        </div>
      )}

      {/* Table */}
      <Card className="ring-1 ring-border">
        <CardContent className="p-0">
          {loading ? (
            <div className="py-12 text-center text-muted-foreground">Memuat data...</div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <Truck className="h-10 w-10 mx-auto mb-3 opacity-40" />
              <p className="font-medium">Belum ada order di keranjang ini</p>
              <p className="text-[12px]">Klik &quot;Tarik Order dari Scalev&quot; untuk mulai.</p>
            </div>
          ) : (
            <BucketTable key={tab} bucket={tab} rows={rows} onFixed={load} />
          )}
        </CardContent>
      </Card>

      <Sheet open={sendReviewOpen} onOpenChange={setSendReviewOpen}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader className="border-b border-border">
            <SheetTitle>Tinjau pengiriman ke Mengantar</SheetTitle>
            <SheetDescription>
              Sistem akan memeriksa ulang stok, kodepos, notes, dan mapping CS sebelum membuat order. Order yang tidak lagi lolos akan dikembalikan ke tahap masalahnya.
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-4 overflow-y-auto px-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <PackageCheck className="mb-2 h-4 w-4 text-success" />
                <p className="text-[11px] text-muted-foreground">Order siap</p>
                <p className="text-xl font-semibold tabular-nums">{readySummary.orders}</p>
              </div>
              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <Send className="mb-2 h-4 w-4 text-primary" />
                <p className="text-[11px] text-muted-foreground">Total barang</p>
                <p className="text-xl font-semibold tabular-nums">{readySummary.quantity}</p>
              </div>
              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <Banknote className="mb-2 h-4 w-4 text-warning" />
                <p className="text-[11px] text-muted-foreground">COD</p>
                <p className="text-xl font-semibold tabular-nums">{readySummary.cod}</p>
              </div>
              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <Banknote className="mb-2 h-4 w-4 text-info" />
                <p className="text-[11px] text-muted-foreground">Non-COD</p>
                <p className="text-xl font-semibold tabular-nums">{readySummary.nonCod}</p>
              </div>
            </div>

            <div className="rounded-xl border border-info/30 bg-info/5 p-3">
              <div className="flex items-center gap-2">
                <Clock3 className="h-4 w-4 text-info" />
                <p className="text-[12px] font-semibold">Jadwal pickup otomatis</p>
              </div>
              <p className="mt-1.5 text-[12px] text-muted-foreground">
                Input sebelum 16.00 WIB dijadwalkan pickup hari ini. Mulai 16.00 WIB dijadwalkan besok pukul 16.00 WIB.
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Jika pukul 16.00 kurang dari 90 menit lagi, pickup hari ini otomatis digeser ke 17.00 atau 18.00 agar diterima Mengantar.
              </p>
            </div>

            <div className="rounded-xl border border-border">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
                <Warehouse className="h-4 w-4 text-muted-foreground" />
                <p className="text-[12px] font-semibold">Pembagian gudang</p>
              </div>
              <div className="divide-y divide-border">
                {readySummary.warehouses.map(([warehouse, total]) => (
                  <div key={warehouse} className="flex items-center justify-between px-3 py-2 text-[12px]">
                    <span>{warehouse}</span>
                    <span className="font-semibold tabular-nums">{total} order</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-border">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
                <UserRound className="h-4 w-4 text-muted-foreground" />
                <p className="text-[12px] font-semibold">Pembagian CS</p>
              </div>
              <div className="divide-y divide-border">
                {readySummary.handlers.map(([handler, total]) => (
                  <div key={handler} className="flex items-center justify-between px-3 py-2 text-[12px]">
                    <span>{handler}</span>
                    <span className="font-semibold tabular-nums">{total} order</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <SheetFooter className="border-t border-border sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setSendReviewOpen(false)} disabled={sending || pull.syncing}>
              Batal
            </Button>
            <Button variant="secondary" onClick={() => handleSendAll(true)} disabled={sending || pull.syncing || readySummary.orders === 0}>
              <Send className="h-4 w-4" />
              {sending ? "Menguji..." : `Uji ${readySummary.orders} tanpa kirim`}
            </Button>
            <Button onClick={() => handleSendAll(false)} disabled={sending || pull.syncing || readySummary.orders === 0}>
              <Send className="h-4 w-4" />
              {sending ? "Mengirim..." : `Kirim ${readySummary.orders} Order`}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}

"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Truck, RefreshCw, Send, ShieldAlert, AlertTriangle, ChevronRight, History, ArrowDownUp } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { BucketTable, TAB_META, fmtDate, type Bucket, type ListResp } from "@/components/input-mengantar/bucket-table";

// Urutan tahap kerja yang sebenarnya (lihat pull/route.ts): stok/gudang dicek dulu, baru
// kodepos, baru notes — order berhenti di tahap pertama yang gagal. Ditampilkan sebagai
// funnel biar kelihatan jelas order harus lolos tahap sebelah kiri dulu baru lanjut.
const ACTIVE_STAGES: Bucket[] = ["stok_kurang", "bad_kodepos", "needs_review", "ready"];

export default function InputMengantarPage() {
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [pulling, setPulling] = useState(false);
  const [sending, setSending] = useState(false);
  const [checkingScore, setCheckingScore] = useState(false);
  const [reprioritizing, setReprioritizing] = useState(false);
  const [tab, setTab] = useState<Bucket>("ready");

  const load = useCallback(async () => {
    setLoading(true);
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

  // Hitung ulang prioritas terhadap stok terkini (tanpa narik Scalev), lalu muat. Dipanggil
  // otomatis saat halaman dibuka — jadi antrian selalu segar, mis. setelah stok direstock,
  // order backlog otomatis "naik" ke Siap Input tanpa perlu klik apa pun.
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
    // Tampilkan data yang ada dulu (cepat), baru prioritaskan ulang di belakang (kali pertama
    // bisa agak lama karena auto-cek skor backlog — datanya tetap kelihatan selama proses).
    (async () => {
      await load();
      await reprioritizeThenLoad();
    })();
  }, [load, reprioritizeThenLoad]);

  async function handlePull() {
    setPulling(true);
    try {
      const res = await fetch("/api/input-mengantar/pull", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal menarik order");
      const c = json.counts ?? {};
      toast.success(
        `Ditarik ${json.pulled} order — Stok kurang ${c.stok_kurang ?? 0}, Kodepos bermasalah ${c.bad_kodepos ?? 0}, Perlu dicek ${c.needs_review ?? 0}, Siap ${c.ready ?? 0}`,
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menarik order");
    } finally {
      setPulling(false);
    }
  }

  async function handleSendAll() {
    const ready = data?.buckets.ready ?? [];
    if (ready.length === 0) {
      toast.info("Tidak ada order siap kirim");
      return;
    }
    if (!confirm(`Kirim ${ready.length} order ke Mengantar sekarang?`)) return;
    setSending(true);
    try {
      const res = await fetch("/api/input-mengantar/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderIds: ready.map((r) => r.scalevOrderId) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal mengirim");
      const nBatch = json.batches?.length ?? 0;
      const okBatch = (json.batches ?? []).filter((b: { ok: boolean }) => b.ok).length;
      const divertedSuffix =
        (json.diverted?.needsReview ?? 0) > 0 || (json.diverted?.stokKurang ?? 0) > 0
          ? ` — dipindah ke Perlu Dicek ${json.diverted?.needsReview ?? 0}, Stok Kurang ${json.diverted?.stokKurang ?? 0}`
          : "";
      if (json.dryRun) {
        toast.warning(`${json.note ?? "Mode uji: order tidak dibuat."} (${nBatch} batch gudang+kurir tersusun)${divertedSuffix}`);
      } else {
        toast.success(`Terkirim ${json.sent ?? 0}, gagal ${json.failed ?? 0} — ${okBatch}/${nBatch} batch berhasil${divertedSuffix}`);
      }
      // Setelah kirim, stok berkurang → prioritaskan ulang biar order 'ready' lain yang jadi
      // kurang otomatis turun ke Stok Kurang (dan sebaliknya).
      await reprioritizeThenLoad();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal mengirim ke Mengantar");
    } finally {
      setSending(false);
    }
  }

  async function handleCheckScore() {
    setCheckingScore(true);
    try {
      const res = await fetch("/api/input-mengantar/receiver-score", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal cek skor");
      toast.success(
        `Skor dicek untuk ${json.checked} order (${json.uniquePhones} nomor unik)${json.failed ? `, ${json.failed} gagal` : ""}`,
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal cek skor penerima");
    } finally {
      setCheckingScore(false);
    }
  }

  const counts = data?.counts;
  const rows = data?.buckets[tab] ?? [];
  const unmappedCount = (data?.buckets.needs_review ?? []).filter((r) => r.needsReviewReason === "unmapped_item").length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight flex items-center gap-2">
            <Truck className="h-5 w-5 text-primary" /> Input Mengantar
          </h1>
          <p className="text-[12px] text-muted-foreground">
            Tarik order Scalev (status in process) → cek stok → cek kodepos → cek notes → kirim ke Mengantar.
            {data?.lastPulledAt ? ` Terakhir ditarik: ${fmtDate(data.lastPulledAt)}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/input-mengantar/riwayat" className={buttonVariants({ variant: "outline" })}>
            <History className="h-4 w-4" /> Riwayat
          </Link>
          <Button onClick={() => reprioritizeThenLoad(true)} disabled={reprioritizing || pulling} variant="outline">
            <ArrowDownUp className={`h-4 w-4 ${reprioritizing ? "animate-pulse" : ""}`} />
            {reprioritizing ? "Memprioritaskan..." : "Prioritaskan Ulang"}
          </Button>
          <Button onClick={handlePull} disabled={pulling}>
            <RefreshCw className={`h-4 w-4 ${pulling ? "animate-spin" : ""}`} />
            {pulling ? "Menarik..." : "Tarik Order Hari Ini"}
          </Button>
        </div>
      </div>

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

      {/* Funnel 4 tahap: order harus lolos tahap kiri dulu baru lanjut ke kanan */}
      <div className="flex flex-col sm:flex-row items-stretch gap-1.5">
        {ACTIVE_STAGES.map((key, i) => {
          const meta = TAB_META[key];
          const Icon = meta.icon;
          const active = tab === key;
          return (
            <Fragment key={key}>
              <button onClick={() => setTab(key)} className="flex-1 text-left">
                <Card className={`h-full rounded-xl transition-colors ${active ? "ring-2 ring-primary" : "ring-1 ring-border"}`}>
                  <CardContent className="py-3 px-3.5">
                    <Icon className={`h-4 w-4 ${meta.tone} mb-0.5`} />
                    <p className="text-[22px] font-semibold tabular-nums leading-tight">{counts?.[key] ?? 0}</p>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{meta.label}</p>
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
          <Button onClick={handleCheckScore} disabled={checkingScore || rows.length === 0} variant="outline">
            <ShieldAlert className={`h-4 w-4 ${checkingScore ? "animate-pulse" : ""}`} />
            {checkingScore ? "Mengecek..." : "Cek Skor Penerima"}
          </Button>
          <Button onClick={handleSendAll} disabled={sending || rows.length === 0} variant="default">
            <Send className="h-4 w-4" />
            {sending ? "Mengirim..." : `Kirim ${rows.length} ke Mengantar`}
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
              <p className="text-[12px]">Klik &quot;Tarik Order Hari Ini&quot; untuk mulai.</p>
            </div>
          ) : (
            <BucketTable bucket={tab} rows={rows} onFixed={load} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

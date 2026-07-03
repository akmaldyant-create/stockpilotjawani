"use client";

import { useState, useEffect, useCallback } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Truck, RefreshCw, Send, CheckCircle2, AlertTriangle, MapPinOff, PackageCheck, PackageX, XCircle, ShieldAlert, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { isJavaBaliProvince } from "@/lib/region";
import Link from "next/link";

type Row = {
  id: string;
  scalevOrderId: string;
  orderId: string;
  bucket: string;
  receiverName: string | null;
  receiverPhone: string | null;
  province: string | null;
  city: string | null;
  kecamatan: string | null;
  postalCode: string | null;
  notes: string | null;
  courier: string | null;
  courierService: string | null;
  origin: string | null;
  weight: number | null;
  quantity: number | null;
  goodsDesc: string | null;
  codAmount: number;
  suggestedKodepos: string | null;
  validationNote: string | null;
  suggestedWarehouse: string | null;
  needsReviewReason: string | null;
  resi: string | null;
  sentAt: string | null;
  sendError: string | null;
  receiverScoreRate: number | null;
  receiverScoreTotal: number | null;
  receiverScoreRts: number | null;
  receiverScoreUndelivered: number | null;
  receiverScoreCheckedAt: string | null;
};

function scoreTier(rate: number | null): "success" | "warning" | "danger" {
  if (rate === null || rate >= 8) return "success";
  if (rate >= 6) return "warning";
  return "danger";
}

/** Buruk DAN luar Jawa-Bali (ongkir/RTS lebih mahal) → order yang wajib dicek manual. */
function isRiskyReceiver(r: Row): boolean {
  if (!r.receiverScoreCheckedAt || !r.receiverScoreTotal) return false;
  return scoreTier(r.receiverScoreRate) === "danger" && !isJavaBaliProvince(r.province);
}

type Bucket = "ready" | "needs_review" | "bad_kodepos" | "stok_kurang" | "sent" | "failed" | "excluded";
type ListResp = {
  buckets: Record<Bucket, Row[]>;
  counts: Record<Bucket, number>;
  lastPulledAt: string | null;
};

const TABS: { key: Bucket; label: string; icon: typeof Truck; tone: string }[] = [
  { key: "ready", label: "Siap Input", icon: CheckCircle2, tone: "text-success" },
  { key: "needs_review", label: "Perlu Dicek", icon: AlertTriangle, tone: "text-warning" },
  { key: "bad_kodepos", label: "Kodepos Bermasalah", icon: MapPinOff, tone: "text-danger" },
  { key: "stok_kurang", label: "Stok Kurang", icon: PackageX, tone: "text-danger" },
  { key: "sent", label: "Terkirim", icon: PackageCheck, tone: "text-info" },
  { key: "failed", label: "Gagal", icon: XCircle, tone: "text-danger" },
  { key: "excluded", label: "Dihapus", icon: Trash2, tone: "text-neutral" },
];

function fmtDate(s: string | null): string {
  if (!s) return "-";
  try {
    return new Date(s).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "-";
  }
}

export default function InputMengantarPage() {
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [pulling, setPulling] = useState(false);
  const [sending, setSending] = useState(false);
  const [checkingScore, setCheckingScore] = useState(false);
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

  useEffect(() => {
    load();
  }, [load]);

  async function handlePull() {
    setPulling(true);
    try {
      const res = await fetch("/api/input-mengantar/pull", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal menarik order");
      const c = json.counts ?? {};
      toast.success(
        `Ditarik ${json.pulled} order — Siap ${c.ready ?? 0}, Perlu dicek ${c.needs_review ?? 0}, Kodepos bermasalah ${c.bad_kodepos ?? 0}, Stok kurang ${c.stok_kurang ?? 0}`,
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
      await load();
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

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight flex items-center gap-2">
            <Truck className="h-5 w-5 text-primary" /> Input Mengantar
          </h1>
          <p className="text-[12px] text-muted-foreground">
            Tarik order Scalev (status in process), validasi kodepos, lalu kirim ke Mengantar.
            {data?.lastPulledAt ? ` Terakhir ditarik: ${fmtDate(data.lastPulledAt)}` : ""}
          </p>
        </div>
        <Button onClick={handlePull} disabled={pulling}>
          <RefreshCw className={`h-4 w-4 ${pulling ? "animate-spin" : ""}`} />
          {pulling ? "Menarik..." : "Tarik Order Hari Ini"}
        </Button>
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button key={t.key} onClick={() => setTab(t.key)} className="text-left">
              <Card className={`rounded-xl transition-colors ${active ? "ring-2 ring-primary" : "ring-1 ring-border"}`}>
                <CardContent className="py-3 px-3.5">
                  <Icon className={`h-4 w-4 ${t.tone} mb-0.5`} />
                  <p className="text-[22px] font-semibold tabular-nums leading-tight">{counts?.[t.key] ?? 0}</p>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{t.label}</p>
                </CardContent>
              </Card>
            </button>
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

function BucketTable({ bucket, rows, onFixed }: { bucket: Bucket; rows: Row[]; onFixed: () => void }) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [fixingId, setFixingId] = useState<string | null>(null);

  async function submitExclude(scalevOrderId: string, orderId: string) {
    if (!confirm(`Hapus order ${orderId}? Order ini gak akan diinput ke Mengantar.`)) return;
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/exclude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`Order ${orderId} dihapus`);
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus order");
    } finally {
      setFixingId(null);
    }
  }

  async function submitRestore(scalevOrderId: string, orderId: string) {
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`Order ${orderId} dikembalikan ke Siap Input`);
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal mengembalikan order");
    } finally {
      setFixingId(null);
    }
  }

  async function submitFixGudang(scalevOrderId: string, warehouseName?: string) {
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/fix-gudang", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId, warehouseName }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`Gudang diubah ke ${json.origin} → dipindah ke Siap Input`);
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memindahkan gudang");
    } finally {
      setFixingId(null);
    }
  }

  async function submitReleaseStokKurang(scalevOrderId: string, orderId: string) {
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/release-stok-kurang", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      toast.success(`Order ${orderId} dipindah ke Siap Input`);
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memindahkan order");
    } finally {
      setFixingId(null);
    }
  }

  async function submitMove(scalevOrderId: string) {
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      if (json.bucket === "ready") {
        toast.success("Dipindah ke Siap Input");
      } else {
        toast.warning(`Kodepos bermasalah (${json.note ?? "cek"}) → masuk keranjang Kodepos Bermasalah`);
      }
      onFixed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memindahkan");
    } finally {
      setFixingId(null);
    }
  }

  async function submitFix(scalevOrderId: string, postalCode: string, force = false) {
    if (!/^\d{5}$/.test(postalCode)) {
      toast.error("Kodepos harus 5 digit");
      return;
    }
    setFixingId(scalevOrderId);
    try {
      const res = await fetch("/api/input-mengantar/fix-kodepos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scalevOrderId, postalCode, force }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal");
      if (json.ok) {
        toast.success(`Kodepos ${postalCode} valid → dipindah ke Siap Input`);
        onFixed();
      } else {
        // tidak cocok: tawarkan paksa
        const valid = (json.validCodes ?? []).slice(0, 5).join(", ") || "-";
        if (confirm(`Kodepos ${postalCode} tidak cocok dengan kecamatan (valid: ${valid}).\nTetap pindahkan ke Siap Input?`)) {
          await submitFix(scalevOrderId, postalCode, true);
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memperbaiki kodepos");
    } finally {
      setFixingId(null);
    }
  }

  return (
    <Table className="[&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2 [&_th]:text-[10px] [&_th]:uppercase [&_th]:tracking-wider">
      <TableHeader>
        <TableRow className="bg-muted/50 hover:bg-muted/50">
          <TableHead>Order ID</TableHead>
          <TableHead>Penerima</TableHead>
          <TableHead>Tujuan</TableHead>
          <TableHead>Kodepos</TableHead>
          {bucket === "bad_kodepos" && <TableHead>Perbaiki Kodepos</TableHead>}
          {bucket === "needs_review" && <TableHead>Kenapa Perlu Dicek</TableHead>}
          {bucket === "stok_kurang" && <TableHead>Catatan Stok</TableHead>}
          {(bucket === "ready" || bucket === "sent") && <TableHead>Kurir</TableHead>}
          {bucket === "ready" && <TableHead>Skor Penerima</TableHead>}
          {bucket === "sent" && <TableHead>Resi</TableHead>}
          {bucket === "failed" && <TableHead>Error</TableHead>}
          <TableHead className="text-right">Qty</TableHead>
          {(bucket === "ready" || bucket === "excluded" || bucket === "stok_kurang") && <TableHead className="text-right">Aksi</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const risky = bucket === "ready" && isRiskyReceiver(r);
          return (
          <TableRow key={r.id} className={risky ? "bg-danger-muted/60 hover:bg-danger-muted" : undefined}>
            <TableCell className="font-mono text-[12px]">{r.orderId}</TableCell>
            <TableCell className="max-w-[160px] truncate">
              <span className="inline-flex items-center gap-1">
                {risky && <AlertTriangle className="h-3 w-3 text-danger shrink-0" />}
                {r.receiverName ?? "-"}
              </span>
            </TableCell>
            <TableCell className="text-[12px]">
              {r.kecamatan ?? "-"}
              <span className="text-muted-foreground">, {r.city ?? "-"}</span>
            </TableCell>
            <TableCell className="font-mono text-[12px]">
              {bucket === "bad_kodepos" ? (
                <span className="text-danger">{r.postalCode ?? "kosong"}</span>
              ) : (
                r.postalCode ?? "-"
              )}
            </TableCell>
            {bucket === "bad_kodepos" && (
              <TableCell>
                <div className="flex items-center gap-1.5">
                  <Input
                    value={edits[r.scalevOrderId] ?? r.suggestedKodepos ?? ""}
                    onChange={(e) => setEdits((s) => ({ ...s, [r.scalevOrderId]: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
                    placeholder="kodepos"
                    inputMode="numeric"
                    className="h-8 w-24 font-mono text-[12px]"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={fixingId === r.scalevOrderId}
                    onClick={() => submitFix(r.scalevOrderId, (edits[r.scalevOrderId] ?? r.suggestedKodepos ?? "").trim())}
                  >
                    {fixingId === r.scalevOrderId ? "..." : "→ Siap"}
                  </Button>
                </div>
                {r.suggestedKodepos ? (
                  <span className="text-[10px] text-muted-foreground">saran: {r.suggestedKodepos}</span>
                ) : (
                  <span className="text-[10px] text-muted-foreground">{r.validationNote ?? "cek manual"}</span>
                )}
              </TableCell>
            )}
            {bucket === "needs_review" && (
              <TableCell className="max-w-[320px]">
                {!r.needsReviewReason && (
                  <div className="flex items-start gap-2">
                    <span className="text-[12px] text-warning line-clamp-2 flex-1">{r.notes}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      disabled={fixingId === r.scalevOrderId}
                      onClick={() => submitMove(r.scalevOrderId)}
                    >
                      {fixingId === r.scalevOrderId ? "..." : "→ Siap"}
                    </Button>
                  </div>
                )}
                {r.needsReviewReason === "gudang_mismatch" && (
                  <div className="flex items-start gap-2">
                    <span className="text-[12px] text-warning line-clamp-2 flex-1">{r.validationNote}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      disabled={fixingId === r.scalevOrderId || !r.suggestedWarehouse}
                      onClick={() => submitFixGudang(r.scalevOrderId)}
                    >
                      {fixingId === r.scalevOrderId ? "..." : `Pindah ke ${r.suggestedWarehouse}`}
                    </Button>
                  </div>
                )}
                {r.needsReviewReason === "origin_unrecognized" && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] text-warning line-clamp-2">{r.validationNote}</span>
                    <div className="flex gap-1">
                      {["Kediri", "Bogor", "Depok"].map((wh) => (
                        <Button
                          key={wh}
                          size="sm"
                          variant="outline"
                          disabled={fixingId === r.scalevOrderId}
                          onClick={() => submitFixGudang(r.scalevOrderId, wh)}
                        >
                          {wh}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                {r.needsReviewReason === "unmapped_item" && (
                  <div className="flex items-start gap-2">
                    <span className="text-[12px] text-warning line-clamp-2 flex-1">{r.validationNote}</span>
                    <Link href="/mapping" className={buttonVariants({ size: "sm", variant: "outline", className: "shrink-0" })}>
                      Buka Pemetaan
                    </Link>
                  </div>
                )}
                {r.needsReviewReason === "legacy_unresolvable" && (
                  <span className="text-[12px] text-warning line-clamp-2">{r.validationNote}</span>
                )}
              </TableCell>
            )}
            {bucket === "stok_kurang" && (
              <TableCell className="max-w-[360px]">
                <span className="text-[12px] text-danger line-clamp-3">{r.validationNote}</span>
              </TableCell>
            )}
            {(bucket === "ready" || bucket === "sent") && (
              <TableCell className="text-[12px]">
                {r.courier ?? "-"}
                {r.courierService ? <span className="text-muted-foreground"> {r.courierService}</span> : null}
              </TableCell>
            )}
            {bucket === "ready" && (
              <TableCell>
                {isJavaBaliProvince(r.province) ? (
                  <span className="text-[11px] text-muted-foreground">Jawa/Bali</span>
                ) : !r.receiverScoreCheckedAt ? (
                  <span className="text-[11px] text-muted-foreground">belum dicek</span>
                ) : !r.receiverScoreTotal ? (
                  <Badge variant="neutral">Belum ada histori</Badge>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    <Badge variant={scoreTier(r.receiverScoreRate)}>{r.receiverScoreRate?.toFixed(1)}/10</Badge>
                    <span className="text-[10px] text-muted-foreground">
                      {r.receiverScoreTotal} order
                      {r.receiverScoreRts ? ` · ${r.receiverScoreRts} RTS` : ""}
                      {r.receiverScoreUndelivered ? ` · ${r.receiverScoreUndelivered} gagal` : ""}
                    </span>
                  </div>
                )}
              </TableCell>
            )}
            {bucket === "sent" && <TableCell className="font-mono text-[12px]">{r.resi ?? "-"}</TableCell>}
            {bucket === "failed" && (
              <TableCell className="max-w-[240px]">
                <span className="text-[11px] text-danger line-clamp-2">{r.sendError ?? "-"}</span>
              </TableCell>
            )}
            <TableCell className="text-right tabular-nums">{r.quantity ?? "-"}</TableCell>
            {bucket === "ready" && (
              <TableCell className="text-right">
                <Button
                  size="icon-sm"
                  variant="destructive"
                  title="Hapus dari Siap Input"
                  disabled={fixingId === r.scalevOrderId}
                  onClick={() => submitExclude(r.scalevOrderId, r.orderId)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TableCell>
            )}
            {bucket === "excluded" && (
              <TableCell className="text-right">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={fixingId === r.scalevOrderId}
                  onClick={() => submitRestore(r.scalevOrderId, r.orderId)}
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  {fixingId === r.scalevOrderId ? "..." : "Kembalikan"}
                </Button>
              </TableCell>
            )}
            {bucket === "stok_kurang" && (
              <TableCell className="text-right">
                <div className="flex justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={fixingId === r.scalevOrderId}
                    onClick={() => submitReleaseStokKurang(r.scalevOrderId, r.orderId)}
                  >
                    {fixingId === r.scalevOrderId ? "..." : "→ Siap"}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="destructive"
                    title="Hapus order ini"
                    disabled={fixingId === r.scalevOrderId}
                    onClick={() => submitExclude(r.scalevOrderId, r.orderId)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </TableCell>
            )}
          </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

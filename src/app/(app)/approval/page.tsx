"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { ShieldCheck, Check, X, PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { useSession } from "next-auth/react";
import { formatRp } from "@/lib/format";
import { InfoTip } from "@/components/info-tip";
import { PageTabs } from "@/components/layout/page-tabs";
import { effectiveFeatures } from "@/lib/features";

interface POItem {
  id: string;
  quantity: number;
  buyPrice: number;
  adjustedPrice: number | null;
  warehouseStock: number | null; // stok saat ini di gudang tujuan PO (null kalau gudang belum diset)
  product: { id: string; sku: string; name: string; category: string | null };
}

interface PO {
  id: string;
  poNumber: string;
  source: string;
  note: string | null;
  shopeeOrderNo: string | null;
  totalInvoice: number | null;
  supplier: { name: string } | null;
  warehouse: { id: string; name: string } | null;
  items: POItem[];
}

type Decision = { mode: "approve" | "reject"; reason: string };

export default function ApprovalPage() {
  const { data: session } = useSession();
  const canApprove = session?.user?.role === "HEAD_ADVERTISER";

  const [orders, setOrders] = useState<PO[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/purchase-orders?statuses=PENDING_APPROVAL&limit=200&includeStock=true");
      const data = await res.json();
      const list: PO[] = Array.isArray(data?.data) ? data.data : [];
      setOrders(list);
      setDecisions((prev) => {
        const next = { ...prev };
        for (const po of list) {
          for (const it of po.items) {
            if (!next[it.id]) next[it.id] = { mode: "approve", reason: "" };
          }
        }
        return next;
      });
    } catch {
      toast.error("Gagal memuat data approval");
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchOrders(); }, [fetchOrders]);

  function setItem(itemId: string, patch: Partial<Decision>) {
    setDecisions((p) => ({ ...p, [itemId]: { ...p[itemId], ...patch } }));
  }

  async function finalize(po: PO) {
    // Qty terkunci (pesanan sudah di-CO di Shopee) — head advertiser cuma approve/reject.
    const payload = po.items.map((it) => {
      const d = decisions[it.id];
      return d?.mode === "approve"
        ? { itemId: it.id, approved: true, approvedQty: it.quantity }
        : { itemId: it.id, approved: false, rejectNote: d?.reason || null };
    });

    setSubmitting(po.id);
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decisions: payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error);
      toast.success(data.message ?? "Approval selesai");
      setOrders((prev) => prev.filter((p) => p.id !== po.id));
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal memproses approval");
      fetchOrders(); // resync — mungkin PO sudah di-cancel/diproses
    }
    setSubmitting(null);
  }

  const hasPembelian = effectiveFeatures(
    session?.user?.role,
    session?.user?.allowedFeatures
  ).includes("pembelian");

  return (
    <div className="space-y-4">
      {hasPembelian && (
        <PageTabs
          ariaLabel="Navigasi Pembelian"
          items={[
            { key: "perlu-beli", label: "Perlu Beli", href: "/pembelian?tab=perlu-beli", active: false },
            {
              key: "approval",
              label: "Perlu Approval",
              href: "/approval",
              active: true,
              count: orders.length > 0 ? orders.length : null,
              badgeTone: "danger",
            },
            { key: "sudah-beli", label: "PO Aktif", href: "/pembelian?tab=sudah-beli", active: false },
            { key: "diterima", label: "Diterima", href: "/pembelian?tab=diterima", active: false },
            { key: "supplier", label: "Supplier", href: "/pembelian?tab=supplier", active: false },
          ]}
        />
      )}
      <div className="space-y-4 max-w-4xl">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-muted shrink-0">
          <ShieldCheck className="h-5 w-5 text-violet" />
        </div>
        <div>
          <div className="flex items-center gap-1.5">
            <InfoTip
              tip="Setujui / tolak tiap SKU. Pesanan sudah di-CO di Shopee — yang disetujui langsung masuk Belum Bayar."
              className="cursor-help"
            >
              <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Approval Pembelian</h1>
            </InfoTip>
          </div>
        </div>
      </div>

      {!canApprove && (
        <div className="rounded-lg border border-warning-border bg-warning-muted px-3 py-2 text-[12px] text-warning">
          Mode lihat saja — hanya <b>head advertiser</b> yang bisa approve / reject.
        </div>
      )}

      {loading ? (
        <div className="text-[13px] text-muted-foreground py-6 text-center">Memuat data...</div>
      ) : orders.length === 0 ? (
        <Card className="rounded-2xl border border-border/60">
          <CardContent className="py-12 text-center text-muted-foreground text-[13px]">
            <PackageCheck className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
            Tidak ada PO menunggu approval.
          </CardContent>
        </Card>
      ) : (
        orders.map((po) => {
          const approvedCount = po.items.filter((it) => decisions[it.id]?.mode === "approve").length;
          const estTotal = po.items.reduce((s, it) => {
            const d = decisions[it.id];
            if (d?.mode !== "approve") return s;
            return s + (it.adjustedPrice ?? it.buyPrice) * it.quantity;
          }, 0);
          return (
            <Card key={po.id} className="rounded-2xl border border-border/60 overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b bg-muted/30 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-semibold text-primary">{po.poNumber}</span>
                  <Badge variant="secondary" className="text-[10px]">{po.source === "shopee" ? "Shopee" : "WA Langganan"}</Badge>
                  <span className="text-xs text-muted-foreground">{po.supplier?.name ?? "Tanpa supplier"}</span>
                  <span className="text-xs text-muted-foreground">· {po.warehouse?.name ?? "-"}</span>
                  <span className="text-xs text-muted-foreground">· {po.items.length} SKU</span>
                  {po.shopeeOrderNo && (
                    <span className="text-xs text-muted-foreground">· No. Pesanan <span className="font-mono text-foreground">{po.shopeeOrderNo}</span></span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  Total <span className="font-semibold text-foreground">Rp {formatRp(estTotal)}</span> · {approvedCount}/{po.items.length} disetujui
                </div>
              </div>
              <CardContent className="p-0">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>SKU</TableHead>
                      <TableHead>Nama Produk</TableHead>
                      <TableHead className="text-right">Diminta</TableHead>
                      <TableHead className="text-right whitespace-nowrap">Stok Gudang</TableHead>
                      <TableHead className="text-right">Harga Beli</TableHead>
                      <TableHead className="text-center w-[300px]">Keputusan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {po.items.map((it) => {
                      const d = decisions[it.id] ?? { mode: "approve", reason: "" };
                      const isApprove = d.mode === "approve";
                      return (
                        <TableRow key={it.id} className="hover:bg-transparent">
                          <TableCell className="font-mono text-xs text-primary">{it.product.sku}</TableCell>
                          <TableCell className="font-medium">{it.product.name}</TableCell>
                          <TableCell className="text-right">{it.quantity.toLocaleString()}</TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {it.warehouseStock === null ? "—" : it.warehouseStock.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right">Rp {formatRp(it.buyPrice)}</TableCell>
                          <TableCell>
                            <div className="flex items-center justify-center gap-1.5">
                              <Button
                                size="sm"
                                variant={isApprove ? "default" : "outline"}
                                disabled={!canApprove}
                                className={isApprove ? "h-7 px-2 bg-success hover:bg-success/85" : "h-7 px-2 text-success border-success-border hover:bg-success-muted"}
                                onClick={() => setItem(it.id, { mode: "approve" })}
                                title="Setujui SKU ini"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant={!isApprove ? "default" : "outline"}
                                disabled={!canApprove}
                                className={!isApprove ? "h-7 px-2 bg-danger hover:bg-danger/85" : "h-7 px-2 text-danger border-danger-border hover:bg-danger-muted"}
                                onClick={() => setItem(it.id, { mode: "reject" })}
                                title="Tolak SKU ini"
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                              {!isApprove && (
                                <Input
                                  placeholder="alasan (opsional)"
                                  value={d.reason}
                                  disabled={!canApprove}
                                  onChange={(e) => setItem(it.id, { reason: e.target.value })}
                                  className="h-7 w-28 text-xs"
                                />
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                {po.note && <p className="px-4 py-2 text-xs text-muted-foreground border-t">Catatan: {po.note}</p>}
                <div className="flex items-center justify-end gap-3 px-4 py-2.5 border-t">
                  <span className="text-xs text-muted-foreground mr-auto">
                    {approvedCount === 0
                      ? "Semua SKU ditolak → PO akan dibatalkan"
                      : `${approvedCount} disetujui, ${po.items.length - approvedCount} ditolak (dibuang)`}
                  </span>
                  <Button
                    size="sm"
                    disabled={!canApprove || submitting === po.id}
                    onClick={() => finalize(po)}
                  >
                    {submitting === po.id ? "Memproses..." : "Selesaikan Approval"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })
      )}
      </div>
    </div>
  );
}

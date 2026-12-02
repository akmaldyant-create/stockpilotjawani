"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PackageCheck, RefreshCw } from "lucide-react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { PageTabs, type PageTabItem } from "@/components/layout/page-tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/search-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApprovalPoCard } from "@/features/pembelian/approval-po-card";
import { ApprovalSummaryStrip } from "@/features/pembelian/approval-summary-strip";
import {
  buildApprovalPayload,
  computeGlobalApprovalSummary,
  extractApprovalWarehouses,
  fetchPendingApprovalOrders,
  filterApprovalOrders,
  initDecisionsForOrders,
  setAllDecisionsForPo,
  type ApprovalDecisionMap,
  type ApprovalMode,
  type ApprovalPO,
} from "@/features/pembelian/approval-helpers";
import { effectiveFeatures } from "@/lib/features";
import { canApprovePo, canManagePo, canViewCost } from "@/lib/roles";

export default function ApprovalPage() {
  const { data: session } = useSession();
  const subject = session?.user;
  const canApprove = canApprovePo(subject);
  const canManage = canManagePo(subject);
  const showCost = canViewCost(subject);
  const hasPembelian = effectiveFeatures(
    subject,
    subject?.allowedFeatures,
  ).includes("pembelian");

  const [orders, setOrders] = useState<ApprovalPO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<ApprovalDecisionMap>({});
  const [search, setSearch] = useState("");
  const [warehouseFilter, setWarehouseFilter] = useState("all");
  const [confirmCancelPo, setConfirmCancelPo] = useState<ApprovalPO | null>(
    null,
  );

  const refreshOrders = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchPendingApprovalOrders();
      setOrders(list);
      setDecisions((prev) => initDecisionsForOrders(list, prev));
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : "Gagal memuat data persetujuan";
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchPendingApprovalOrders()
      .then((list) => {
        if (cancelled) return;
        setOrders(list);
        setDecisions((prev) => initDecisionsForOrders(list, prev));
        setLoadError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        const msg = e instanceof Error && e.message ? e.message : "Gagal memuat data persetujuan";
        setLoadError(msg);
        toast.error(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const warehouses = useMemo(
    () => extractApprovalWarehouses(orders),
    [orders],
  );
  const effectiveWarehouseFilter =
    warehouseFilter !== "all" &&
    !warehouses.some((w) => w.id === warehouseFilter)
      ? "all"
      : warehouseFilter;

  const filteredOrders = useMemo(
    () => filterApprovalOrders(orders, search, effectiveWarehouseFilter),
    [orders, search, effectiveWarehouseFilter],
  );
  const globalSummary = useMemo(
    () => computeGlobalApprovalSummary(orders, decisions),
    [orders, decisions],
  );
  const hasActiveFilter =
    search.trim().length > 0 || effectiveWarehouseFilter !== "all";

  function resetFilters() {
    setSearch("");
    setWarehouseFilter("all");
  }

  function handleSetItemDecision(itemId: string, mode: ApprovalMode) {
    setDecisions((prev) => ({ ...prev, [itemId]: mode }));
  }

  function handleSetAllDecisions(po: ApprovalPO, mode: ApprovalMode) {
    setDecisions((prev) => setAllDecisionsForPo(po, mode, prev));
  }

  async function finalize(po: ApprovalPO) {
    const body = buildApprovalPayload(po, decisions);
    setSubmittingId(po.id);
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error);
      toast.success(data.message ?? "Persetujuan selesai");
      setConfirmCancelPo(null);
      setOrders((prev) => prev.filter((p) => p.id !== po.id));
    } catch (e) {
      toast.error(
        e instanceof Error && e.message
          ? e.message
          : "Gagal memproses persetujuan",
      );
      void refreshOrders();
    } finally {
      setSubmittingId(null);
    }
  }

  const tabs: PageTabItem[] = [
    ...(canManage
      ? [{ key: "perlu-beli", label: "Perlu Beli", href: "/pembelian?tab=perlu-beli", active: false }]
      : []),
    {
      key: "approval",
      label: "Perlu Persetujuan",
      href: "/approval",
      active: true,
      count: orders.length > 0 ? orders.length : null,
      badgeTone: "danger",
    },
    { key: "sudah-beli", label: "PO Aktif", href: "/pembelian?tab=sudah-beli", active: false },
    { key: "diterima", label: "Diterima", href: "/pembelian?tab=diterima", active: false },
    ...(canManage
      ? [{ key: "supplier", label: "Supplier", href: "/pembelian?tab=supplier", active: false }]
      : []),
  ];

  const filterToolbar = (
    <div className={`flex flex-wrap items-center gap-2 ${hasPembelian ? "py-3" : ""}`}>
      <SearchInput
        containerClassName="flex-1 min-w-[180px] max-w-sm"
        aria-label="Cari No. PO, SKU, produk, atau supplier"
        placeholder="Cari No. PO, SKU, produk, atau supplier"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onClear={() => setSearch("")}
      />
      {warehouses.length > 1 && (
        <Select
          value={effectiveWarehouseFilter}
          onValueChange={(v) => setWarehouseFilter(v || "all")}
        >
          <SelectTrigger size="sm" aria-label="Filter gudang" className="w-[170px] text-[12.5px]">
            <SelectValue placeholder="Semua gudang">
              {(v: string | null) =>
                !v || v === "all"
                  ? "Semua gudang"
                  : (warehouses.find((w) => w.id === v)?.name ?? "Semua gudang")
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua gudang</SelectItem>
            {warehouses.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {hasActiveFilter && (
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[12px] text-muted-foreground">
            {filteredOrders.length} dari {orders.length} PO
          </span>
          <Button type="button" size="sm" variant="ghost" onClick={resetFilters}>
            Reset Filter
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
          Perlu Persetujuan
        </h1>
        <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void refreshOrders()}>
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} />
          Muat Ulang
        </Button>
      </div>

      {!loading && !loadError && (
        <ApprovalSummaryStrip
          summary={globalSummary}
          visiblePos={filteredOrders.length}
          hasActiveFilter={hasActiveFilter}
          showCost={showCost}
        />
      )}

      {hasPembelian ? (
        <div className="sticky -top-4 z-20 -mx-4 -mb-3 bg-background px-4 md:-top-7 md:-mx-8 md:px-8">
          <PageTabs items={tabs} ariaLabel="Navigasi Pembelian" />
          {filterToolbar}
        </div>
      ) : (
        orders.length > 0 && filterToolbar
      )}

      {!canApprove && (
        <div className="rounded-xl border border-warning-border bg-warning-muted px-3.5 py-2.5 text-[12.5px] text-warning">
          Mode lihat saja — hanya <b>Head Advertiser</b> atau <b>Super Admin</b>{" "}
          yang dapat menyetujui atau menolak PO.
        </div>
      )}

      {loading ? (
        <Card className="py-0">
          <CardContent className="py-12 text-center text-[13px] text-muted-foreground">
            Memuat data persetujuan...
          </CardContent>
        </Card>
      ) : loadError ? (
        <Card className="py-0">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-[13px] text-danger">{loadError}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void refreshOrders()}>
              Coba Lagi
            </Button>
          </CardContent>
        </Card>
      ) : orders.length === 0 ? (
        <Card className="py-0">
          <CardContent className="py-12 text-center text-[13px] text-muted-foreground">
            <PackageCheck className="mx-auto mb-2 size-8 text-muted-foreground/50" />
            Tidak ada PO menunggu persetujuan.
          </CardContent>
        </Card>
      ) : filteredOrders.length === 0 ? (
        <Card className="py-0">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center text-[13px] text-muted-foreground">
            <p>Tidak ada PO yang cocok dengan filter saat ini.</p>
            <Button type="button" size="sm" variant="outline" onClick={resetFilters}>
              Reset Filter
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {filteredOrders.map((po) => (
            <ApprovalPoCard
              key={po.id}
              po={po}
              decisions={decisions}
              canApprove={canApprove}
              showCost={showCost}
              submitting={submittingId === po.id}
              onSetItemDecision={handleSetItemDecision}
              onSetAllDecisions={handleSetAllDecisions}
              onSubmit={finalize}
              onRequestCancelPo={setConfirmCancelPo}
            />
          ))}
        </div>
      )}

      <AlertDialog
        open={confirmCancelPo !== null}
        onOpenChange={(open) => {
          if (!open && !submittingId) setConfirmCancelPo(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Batalkan PO {confirmCancelPo?.poNumber}?</AlertDialogTitle>
            <AlertDialogDescription>
              Semua SKU pada PO ini ditandai ditolak. Jika dilanjutkan, seluruh
              PO akan dibatalkan dan tidak masuk ke daftar Belum Bayar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(submittingId)}>Kembali</AlertDialogCancel>
            <AlertDialogAction
              disabled={!confirmCancelPo || Boolean(submittingId)}
              className="bg-danger text-white hover:bg-danger/90"
              onClick={() => {
                if (confirmCancelPo) void finalize(confirmCancelPo);
              }}
            >
              {submittingId ? "Memproses..." : "Ya, Batalkan PO"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

"use client";

import React, { useState, useCallback, useEffect } from "react";
import { useSession } from "next-auth/react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { PageTabs, type PageTabItem } from "@/components/layout/page-tabs";
import { effectiveFeatures } from "@/lib/features";
import { canManagePo, canPayPo, canViewCost } from "@/lib/roles";
import { can } from "@/lib/permissions";
import { SupplierPanel } from "./supplier-panel";
import { PurchaseOrder, RopItem, SupplierDetail, Tab, todayStr } from "@/features/pembelian/types";
import { usePembelianData } from "@/features/pembelian/use-pembelian-data";
import { usePreselectFromQuery } from "@/features/pembelian/use-preselect-from-query";
import { PembelianSummaryStrip } from "@/features/pembelian/pembelian-summary-strip";
import { PoRangePicker } from "@/features/pembelian/po-range-picker";
import { NeedToBuyTab } from "@/features/pembelian/need-to-buy-tab";
import { PoListTab } from "@/features/pembelian/po-list-tab";
import { ManualPoPickerDialog } from "@/features/pembelian/manual-po-picker-dialog";
import { BulkBuyDialog } from "@/features/pembelian/bulk-buy-dialog";
import { OrderDetailsDialog, PayPoDialog, ReceivePoDialog } from "@/features/pembelian/po-action-dialogs";
import { BuyLinksDialog, CancelPoDialog, EditSupplierDialog, ImagePreviewModal, ResiDialog } from "@/features/pembelian/misc-dialogs";

export default function PembelianPage() {
  const { data: session } = useSession();
  const subject = session?.user;
  const canManage = canManagePo(subject);
  const canPay = canPayPo(subject);
  const canReceive = can(subject, "po.receive");
  const showCost = canViewCost(subject);
  const canViewApproval = effectiveFeatures(subject, subject?.allowedFeatures).includes("approval");

  const {
    tab, setTab,
    ropData, hppMap, needToBuy, needToBuyAll, groupedNeedToBuy,
    orders, ordersPage, setOrdersPage, ordersTotalPages, ordersTotal, ordersLoading,
    poStats, poStatsFiltered,
    activeStatusFilter, setActiveStatusFilter,
    warehouseFilter, setWarehouseFilter,
    poFrom, setPoFrom, poTo, setPoTo,
    recvFrom, setRecvFrom, recvTo, setRecvTo,
    loading, search, setSearch,
    suppliers, setSuppliers,
    warehouses, lastSuppliers,
    fetchOrders, fetchPoStats, refreshRop,
  } = usePembelianData(subject);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  usePreselectFromQuery({ canManage, loading, needToBuy, setTab, setSelected });
  const [expandedPO, setExpandedPO] = useState<string | null>(null);
  const [actionMenu, setActionMenu] = useState<string | null>(null);

  const [manualPicker, setManualPicker] = useState(false);
  const [bulkDialog, setBulkDialog] = useState<{ items: RopItem[]; presetSupplierId?: string | null } | null>(null);
  const [orderDialog, setOrderDialog] = useState<PurchaseOrder | null>(null);
  const [payDialog, setPayDialog] = useState<PurchaseOrder | null>(null);
  const [receiveDialog, setReceiveDialog] = useState<PurchaseOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PurchaseOrder | null>(null);
  const [resiTarget, setResiTarget] = useState<PurchaseOrder | null>(null);
  const [imagePreview, setImagePreview] = useState<{ url: string; title: string } | null>(null);
  const [buyLinksProduct, setBuyLinksProduct] = useState<{ id: string; name: string } | null>(null);
  const [buyLinksCount, setBuyLinksCount] = useState<Record<string, number>>({});
  const [supplierRefresh, setSupplierRefresh] = useState(0);
  const [editSupplier, setEditSupplier] = useState<SupplierDetail | null>(null);

  function toggleSelect(productId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }

  function toggleSelectGroup(items: RopItem[]) {
    const ids = items.map((i) => i.productId);
    const allOn = ids.every((id) => selected.has(id));
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOn) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return next;
    });
  }

  function openBulkDialog(items?: RopItem[], presetSupplierId?: string | null) {
    const targets = items ?? needToBuy.filter((r) => selected.has(r.productId));
    if (targets.length === 0) { toast.error("Pilih produk"); return; }
    setBulkDialog({ items: targets, presetSupplierId });
  }

  async function openAttachment(poId: string, kind: "invoice" | "proof", title: string) {
    try {
      const res = await fetch(`/api/purchase-orders/${poId}/attachment?kind=${kind}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.url !== "string") {
        throw new Error(data?.error || "Gagal membuka lampiran");
      }
      setImagePreview({ url: data.url, title });
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal membuka lampiran");
    }
  }

  async function handleCancel(po: PurchaseOrder) {
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "CANCELLED" }),
      });
      if (!res.ok) throw new Error();
      toast.success("PO dibatalkan");
      refreshRop();
      fetchOrders();
      fetchPoStats();
    } catch {
      toast.error("Gagal batalkan PO");
    }
  }

  const handleBuyLinksCountLoaded = useCallback((counts: Record<string, number>) => {
    setBuyLinksCount((prev) => ({ ...prev, ...counts }));
  }, []);

  const handleSingleLinkCountChange = useCallback((productId: string, count: number) => {
    setBuyLinksCount((prev) => ({ ...prev, [productId]: count }));
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const requested = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (requested && ["perlu-beli", "sudah-beli", "diterima", "supplier"].includes(requested)) {
      if (canManage || requested === "sudah-beli" || requested === "diterima") setTab(requested);
    }
  }, [canManage, setTab]);

  const pembelianTabs: PageTabItem[] = [
    ...(canManage
      ? [{
          key: "perlu-beli",
          label: "Perlu Beli",
          active: tab === "perlu-beli",
          count: ropData.filter((r) => r.orderQty > 0).length,
          onClick: () => setTab("perlu-beli"),
        }]
      : []),
    ...(canViewApproval
      ? [{
          key: "approval",
          label: "Perlu Persetujuan",
          href: "/approval",
          active: false,
          count: poStats.pendingApproval > 0 ? poStats.pendingApproval : null,
          badgeTone: "danger" as const,
        }]
      : []),
    {
      key: "sudah-beli",
      label: "PO Aktif",
      active: tab === "sudah-beli",
      count: poStats.pendingApproval + poStats.approved + poStats.active,
      onClick: () => setTab("sudah-beli"),
    },
    {
      key: "diterima",
      label: "Diterima",
      active: tab === "diterima",
      onClick: () => setTab("diterima"),
    },
    ...(canManage
      ? [{
          key: "supplier",
          label: "Supplier",
          active: tab === "supplier",
          count: suppliers.length,
          onClick: () => setTab("supplier"),
        }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Pembelian</h1>
        </div>
        {canManage && (
          <Button onClick={() => setManualPicker(true)} className="ml-auto h-9 px-4 text-[13px] font-semibold">
            <Plus className="h-4 w-4 mr-1" />
            Buat PO Manual
          </Button>
        )}
      </div>

      <PembelianSummaryStrip
        canManage={canManage} canViewApproval={canViewApproval} showCost={showCost}
        activeTab={tab} activeStatusFilter={activeStatusFilter} needToBuy={needToBuyAll}
        hppMap={hppMap} poStats={poStats}
        onSelectNeedToBuy={() => setTab("perlu-beli")}
        onSelectPoStatus={(st) => { setTab("sudah-beli"); setActiveStatusFilter(st); }}
      />

      <div className="sticky -top-4 z-20 -mx-4 -mb-3 bg-background px-4 md:-top-6 md:-mx-6 md:px-6">
        <PageTabs items={pembelianTabs} ariaLabel="Navigasi Pembelian" />

        <div className="flex gap-2 items-center flex-wrap py-3">
          <SearchInput
            containerClassName="flex-1 min-w-[140px] max-w-xs"
            aria-label={tab === "supplier" ? "Cari nama supplier, kontak, atau SKU" : "Cari SKU, nama produk, atau nomor PO"}
            placeholder={tab === "supplier" ? "Cari nama supplier, kontak, atau SKU" : "Cari SKU, nama, atau PO"}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch("")}
          />
          {tab === "perlu-beli" && (
            <div className="ml-auto flex items-center gap-2.5">
              <span className="font-mono text-[11.5px] text-muted-foreground">{selected.size} dipilih</span>
              <Button onClick={() => openBulkDialog()} disabled={selected.size === 0} size="sm" className="h-8 px-3.5 text-[12px] font-semibold">
                Buat PO{selected.size > 0 ? ` (${selected.size} SKU)` : ""}
              </Button>
            </div>
          )}
          {tab === "supplier" && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-3 text-[12px] font-semibold"
              onClick={() => setEditSupplier({ id: "", name: "", contact: null, shopeeUrl: null, note: null, _count: { purchaseOrders: 0 } })}
            >
              + Tambah Supplier
            </Button>
          )}
          {tab === "sudah-beli" && (
            <PoRangePicker
              from={poFrom}
              to={poTo}
              emptyLabel="Semua tanggal"
              onChange={(from, to) => { setPoFrom(from); setPoTo(to); }}
              onClear={() => { setPoFrom(""); setPoTo(""); }}
            />
          )}
          {tab === "diterima" && (
            <PoRangePicker
              from={recvFrom}
              to={recvTo}
              emptyLabel="Hari ini"
              onChange={(from, to) => { setRecvFrom(from); setRecvTo(to); }}
              onClear={() => { const t = todayStr(); setRecvFrom(t); setRecvTo(t); }}
            />
          )}
        </div>
      </div>

      {loading ? (
        <div className="text-[13px] text-muted-foreground py-6 text-center">Memuat data...</div>
      ) : (
        <>
          {tab === "perlu-beli" && (
            <NeedToBuyTab
              hasItems={needToBuy.length > 0} groups={groupedNeedToBuy} selected={selected}
              hppMap={hppMap} showCost={showCost} onToggleSelect={toggleSelect}
              onToggleSelectGroup={toggleSelectGroup} onBuyGroup={(items, supId) => openBulkDialog(items, supId)}
            />
          )}

          {tab === "sudah-beli" && (
            <PoListTab
              mode="active"
              orders={orders}
              ordersLoading={ordersLoading}
              ordersPage={ordersPage}
              ordersTotalPages={ordersTotalPages}
              ordersTotal={ordersTotal}
              onPageChange={setOrdersPage}
              poStatsFiltered={poStatsFiltered}
              activeStatusFilter={activeStatusFilter}
              onStatusFilterChange={setActiveStatusFilter}
              warehouseFilter={warehouseFilter}
              onWarehouseFilterChange={setWarehouseFilter}
              warehouses={warehouses}
              expandedPO={expandedPO}
              onToggleExpand={(id) => setExpandedPO(expandedPO === id ? null : id)}
              actionMenu={actionMenu}
              onToggleActionMenu={(id) => setActionMenu(actionMenu === id ? null : id)}
              onCloseActionMenu={() => setActionMenu(null)}
              canManagePo={canManage}
              canPayPo={canPay}
              canReceivePo={canReceive}
              showCost={showCost}
              onOpenAttachment={openAttachment}
              onOpenOrderDialog={setOrderDialog}
              onOpenPayDialog={setPayDialog}
              onOpenReceiveDialog={setReceiveDialog}
              onOpenResiDialog={setResiTarget}
              onOpenCancelDialog={setCancelTarget}
            />
          )}

          {tab === "diterima" && (
            <PoListTab
              mode="received"
              orders={orders}
              ordersLoading={ordersLoading}
              ordersPage={ordersPage}
              ordersTotalPages={ordersTotalPages}
              ordersTotal={ordersTotal}
              onPageChange={setOrdersPage}
              expandedPO={expandedPO}
              onToggleExpand={(id) => setExpandedPO(expandedPO === id ? null : id)}
              actionMenu={actionMenu}
              onToggleActionMenu={(id) => setActionMenu(actionMenu === id ? null : id)}
              onCloseActionMenu={() => setActionMenu(null)}
              canManagePo={canManage}
              canPayPo={canPay}
              canReceivePo={canReceive}
              showCost={showCost}
              onOpenAttachment={openAttachment}
              onOpenOrderDialog={setOrderDialog}
              onOpenPayDialog={setPayDialog}
              onOpenReceiveDialog={setReceiveDialog}
              onOpenResiDialog={setResiTarget}
              onOpenCancelDialog={setCancelTarget}
            />
          )}

          {tab === "supplier" && (
            <SupplierPanel
              search={search}
              refreshKey={supplierRefresh}
              onEdit={(s) => setEditSupplier({ ...s, _count: { purchaseOrders: 0 } })}
            />
          )}
        </>
      )}

      {cancelTarget && (
        <CancelPoDialog
          po={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onConfirm={(po) => { setCancelTarget(null); handleCancel(po); }}
        />
      )}

      {resiTarget && (
        <ResiDialog
          po={resiTarget}
          onClose={() => setResiTarget(null)}
          onSaved={() => { setResiTarget(null); fetchOrders(); }}
        />
      )}

      {editSupplier && (
        <EditSupplierDialog
          supplier={editSupplier}
          onClose={() => setEditSupplier(null)}
          onSaved={(saved, isNew) => {
            if (isNew) {
              setSuppliers((prev) => [...prev, saved].sort((a, b) => a.name.localeCompare(b.name)));
            } else {
              setSuppliers((prev) => prev.map((s) => (s.id === saved.id ? { ...s, ...saved } : s)));
            }
            setEditSupplier(null);
            setSupplierRefresh((n) => n + 1);
          }}
        />
      )}

      {buyLinksProduct && (
        <BuyLinksDialog
          product={buyLinksProduct}
          onClose={() => setBuyLinksProduct(null)}
          onCountChange={handleSingleLinkCountChange}
        />
      )}

      {manualPicker && (
        <ManualPoPickerDialog
          ropData={ropData}
          onClose={() => setManualPicker(false)}
          onConfirm={(items) => { setManualPicker(false); openBulkDialog(items); }}
        />
      )}

      {bulkDialog && (
        <BulkBuyDialog
          items={bulkDialog.items}
          presetSupplierId={bulkDialog.presetSupplierId}
          lastSuppliers={lastSuppliers}
          suppliers={suppliers}
          warehouses={warehouses}
          buyLinksCount={buyLinksCount}
          onBuyLinksCountLoaded={handleBuyLinksCountLoaded}
          onSupplierCreated={(sup) => setSuppliers((prev) => [...prev, sup].sort((a, b) => a.name.localeCompare(b.name)))}
          onOpenBuyLinks={(id, name) => setBuyLinksProduct({ id, name })}
          onClose={() => setBulkDialog(null)}
          onSuccess={(poNumber, itemCount) => {
            setSelected(new Set());
            setBulkDialog(null);
            setTab("sudah-beli");
            setActiveStatusFilter("PENDING_APPROVAL");
            setOrdersPage(1);
            toast.success(`PO ${poNumber} dibuat — menunggu approval (${itemCount} SKU)`);
            refreshRop();
            fetchPoStats();
          }}
        />
      )}

      {receiveDialog && (
        <ReceivePoDialog
          po={receiveDialog}
          warehouses={warehouses}
          onClose={() => setReceiveDialog(null)}
          onSuccess={() => { setReceiveDialog(null); refreshRop(); fetchOrders(); fetchPoStats(); }}
        />
      )}

      {orderDialog && (
        <OrderDetailsDialog
          po={orderDialog}
          onClose={() => setOrderDialog(null)}
          onSuccess={() => { setOrderDialog(null); fetchOrders(); fetchPoStats(); }}
        />
      )}

      {payDialog && (
        <PayPoDialog
          po={payDialog}
          onClose={() => setPayDialog(null)}
          onSuccess={() => { setPayDialog(null); fetchOrders(); fetchPoStats(); }}
        />
      )}

      {imagePreview && (
        <ImagePreviewModal
          url={imagePreview.url}
          title={imagePreview.title}
          onClose={() => setImagePreview(null)}
        />
      )}
    </div>
  );
}

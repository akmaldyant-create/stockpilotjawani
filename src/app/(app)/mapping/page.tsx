"use client";

import { useState } from "react";
import { toast } from "sonner";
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
import { PaginationControls } from "@/components/ui/pagination-controls";
import { ScalevHistoryScopeDialog } from "@/components/scalev-history-scope-dialog";
import { useMappingData } from "@/features/mapping/use-mapping-data";
import { useMappingActions } from "@/features/mapping/use-mapping-actions";
import { useUnmappedIgnore } from "@/features/mapping/use-unmapped-ignore";
import { MappingHeader } from "@/features/mapping/mapping-header";
import { SCALEV_SYNC_PROFILE, SyncJobProgressSlot } from "@/features/packing-scan/sync-job-progress";
import { ShopeeUnmappedTable } from "@/features/mapping/shopee-unmapped-table";
import { ShopeeMappedTable } from "@/features/mapping/shopee-mapped-table";
import { UnmappedItemsTable } from "@/features/mapping/unmapped-items-table";
import { MappedItemsTable } from "@/features/mapping/mapped-items-table";
import { IgnoredItemsTable } from "@/features/mapping/ignored-items-table";
import { EditMappingDialog } from "@/features/mapping/edit-mapping-dialog";
import { QuickAddProductDialog } from "@/features/mapping/quick-add-product-dialog";
import { BulkAddSkuDialog } from "@/features/mapping/bulk-add-sku-dialog";

type AddDialogTarget =
  | { kind: "standard"; itemName: string }
  | { kind: "shopee"; skuInduk: string; namaVariasi: string; label: string };

export default function MappingPage() {
  const [productSearch, setProductSearch] = useState<Record<string, string>>({});
  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const [addDialog, setAddDialog] = useState<AddDialogTarget | null>(null);

  const data = useMappingData(activeDropdown, productSearch);
  const actions = useMappingActions(data, setActiveDropdown, setProductSearch);
  const ignore = useUnmappedIgnore(data);

  const totalPendingOnIgnore = (ignore.pendingConfirm ?? []).reduce((s, i) => s + i.pendingRows, 0);

  return (
    <div className="space-y-3">
      <MappingHeader
        channel={data.channel}
        tab={data.tab}
        search={data.search}
        summary={data.summary}
        pullingToday={data.pullingToday}
        uploadedMode={Boolean(data.uploadedUnmatched)}
        onChannelChange={(next) => { data.setChannel(next); data.setPage(1); actions.setSelectedItemNames(new Set()); }}
        onTabChange={(next) => { data.setTab(next); data.setPage(1); actions.setSelectedItemNames(new Set()); }}
        onSearchChange={(val) => { data.setSearch(val); data.setPage(1); actions.setSelectedItemNames(new Set()); }}
        onPullToday={() => void data.handlePullToday()}
        onFileUpload={data.handleFileUpload}
        onExitUploadMode={() => { data.setUploadedUnmatched(null); data.setPage(1); }}
      />

      <SyncJobProgressSlot starting={data.pullStarting} jobId={data.pullJobId} profile={SCALEV_SYNC_PROFILE} onDone={data.finishClosing} />

      {data.loadError ? (
        <Card className="border-danger/40">
          <CardContent className="py-10 text-center">
            <p className="font-medium text-danger">{data.loadError}</p>
            <Button variant="outline" className="mt-3" onClick={() => void data.refreshData()}>Coba lagi</Button>
          </CardContent>
        </Card>
      ) : data.loading ? (
        <div className="py-8 text-center text-muted-foreground">Memuat data...</div>
      ) : data.tab === "ignored" ? (
        <IgnoredItemsTable
          channel={data.channel}
          items={data.ignoredItems}
          shopeeItems={data.ignoredShopeeItems}
          selectedKeys={ignore.selectedKeys}
          busy={ignore.busy}
          onToggleSelect={ignore.toggleKey}
          onToggleAllVisible={ignore.toggleAllVisible}
          onClearSelection={() => ignore.setSelectedKeys(new Set())}
          onRestoreItems={(items) => void ignore.restoreItems(items)}
        />
      ) : data.channel === "shopee" ? (
        data.tab === "unmapped" ? (
          <ShopeeUnmappedTable
            items={data.unmatchedShopeeItems}
            products={data.products}
            warehouses={data.warehousesList}
            pendingCounts={data.pendingShopeeCounts}
            staged={actions.shopeeStaged}
            productSearch={productSearch}
            warehouseInputs={actions.shopeeWarehouseInputs}
            qtyInputs={actions.qtyInputs}
            activeDropdown={activeDropdown}
            saving={actions.saving}
            selectedKeys={ignore.selectedKeys}
            ignoreBusy={ignore.busy}
            onToggleSelect={ignore.toggleKey}
            onToggleAllVisible={ignore.toggleAllVisible}
            onClearSelection={() => ignore.setSelectedKeys(new Set())}
            onIgnoreItems={ignore.requestIgnore}
            onOpenAddDialog={(label) => {
              const match = data.unmatchedShopeeItems.find(
                (i) => (i.namaVariasi ? `${i.skuInduk} - ${i.namaVariasi}` : i.skuInduk) === label,
              );
              if (match) setAddDialog({ kind: "shopee", skuInduk: match.skuInduk, namaVariasi: match.namaVariasi, label });
            }}
            onSearchChange={(k, v) => setProductSearch((s) => ({ ...s, [k]: v }))}
            onActiveDropdownChange={setActiveDropdown}
            onWarehouseChange={(k, v) => actions.setShopeeWarehouseInputs((s) => ({ ...s, [k]: v }))}
            onQtyChange={(k, q) => actions.setQtyInputs((s) => ({ ...s, [k]: q }))}
            onUpdateStagedQty={actions.updateShopeeStagedQty}
            onStageProduct={actions.stageShopeeProduct}
            onUnstageProduct={actions.unstageShopeeProduct}
            onCommit={actions.commitShopeeMapping}
          />
        ) : (
          <ShopeeMappedTable
            mappings={data.shopeeMappings}
            onEdit={(skuInduk, namaVariasi, items) =>
              actions.setEditTarget({
                channel: "shopee",
                skuInduk,
                namaVariasi,
                items: items.map((m) => ({
                  productId: m.productId,
                  sku: m.product.sku,
                  name: m.product.name,
                  qtyPerOrder: m.qtyPerOrder,
                  warehouseId: m.warehouseId,
                  warehouseName: m.warehouse?.name ?? null,
                })),
              })
            }
            onRequestDelete={(id, skuInduk, namaVariasi) =>
              actions.setDeleteConfirm({ kind: "shopee", id, skuInduk, namaVariasi })
            }
          />
        )
      ) : data.tab === "unmapped" ? (
        <UnmappedItemsTable
          channel={data.channel}
          items={data.activeUnmatchedItems}
          products={data.products}
          pendingCounts={data.pendingCounts}
          staged={actions.staged}
          productSearch={productSearch}
          qtyInputs={actions.qtyInputs}
          activeDropdown={activeDropdown}
          saving={actions.saving}
          selectedKeys={ignore.selectedKeys}
          ignoreBusy={ignore.busy}
          onToggleSelect={ignore.toggleKey}
          onToggleAllVisible={ignore.toggleAllVisible}
          onClearSelection={() => ignore.setSelectedKeys(new Set())}
          onIgnoreItems={ignore.requestIgnore}
          onOpenAddDialog={(itemName) => setAddDialog({ kind: "standard", itemName })}
          onSearchChange={(k, v) => setProductSearch((s) => ({ ...s, [k]: v }))}
          onActiveDropdownChange={setActiveDropdown}
          onQtyChange={(k, q) => actions.setQtyInputs((s) => ({ ...s, [k]: q }))}
          onUpdateStagedQty={actions.updateStagedQty}
          onSelectProduct={(itemName, p) => {
            if (data.channel === "gudang") void actions.saveGudangMapping(itemName, p.id);
            else actions.stageProduct(itemName, p);
          }}
          onUnstageProduct={actions.unstageProduct}
          onSaveItem={actions.saveItem}
        />
      ) : (
        <MappedItemsTable
          channel={data.channel}
          gudangMappings={data.gudangMappings}
          mappings={data.mappings}
          selectedItemNames={actions.selectedItemNames}
          onToggleItemSelection={(itemName) => {
            actions.setSelectedItemNames((prev) => {
              const next = new Set(prev);
              if (next.has(itemName)) next.delete(itemName);
              else next.add(itemName);
              return next;
            });
          }}
          onToggleAllVisible={(visible, allSelected) => {
            actions.setSelectedItemNames((prev) => {
              const next = new Set(prev);
              for (const n of visible) {
                if (allSelected) next.delete(n);
                else next.add(n);
              }
              return next;
            });
          }}
          onClearSelection={() => actions.setSelectedItemNames(new Set())}
          onOpenBulkDialog={() => {
            if (actions.selectedItemNames.size === 0) { toast.error("Centang minimal satu item dulu"); return; }
            actions.setBulkStaged([]);
            actions.setBulkDialogOpen(true);
          }}
          onEditGudang={(m) =>
            actions.setEditTarget({
              channel: "gudang",
              gudangSku: m.gudangSku,
              items: [{ productId: m.productId, sku: m.product.sku, name: m.product.name, qtyPerOrder: 1, warehouseId: null, warehouseName: null }],
            })
          }
          onRequestDeleteGudang={(id, gudangSku) => actions.setDeleteConfirm({ kind: "gudang", id, gudangSku })}
          onEditMapping={(itemName, items) =>
            actions.setEditTarget({
              channel: data.channel,
              itemName,
              scalevVariantUniqueId: items.find((m) => m.scalevVariantUniqueId)?.scalevVariantUniqueId ?? null,
              items: items.map((m) => ({
                productId: m.productId,
                sku: m.product.sku,
                name: m.product.name,
                qtyPerOrder: m.qtyPerOrder,
                warehouseId: null,
                warehouseName: null,
              })),
            })
          }
          onRequestDeleteMapping={(id, itemName) => actions.setDeleteConfirm({ kind: "scalev", id, itemName })}
        />
      )}

      {!data.loading && !data.loadError && (
        <PaginationControls
          page={data.pageMeta.page}
          totalPages={data.pageMeta.totalPages}
          total={data.pageMeta.total}
          limit={data.pageMeta.limit}
          itemLabel="grup item"
          onPageChange={data.setPage}
        />
      )}

      {addDialog && (
        <QuickAddProductDialog
          itemName={addDialog.kind === "shopee" ? addDialog.label : addDialog.itemName}
          instantSave={addDialog.kind === "standard" && data.channel === "gudang"}
          onClose={() => setAddDialog(null)}
          onCreated={(_label, newProduct) => {
            data.setProducts((prev) => [...prev, newProduct]);
            if (addDialog.kind === "shopee") {
              actions.stageShopeeProduct(addDialog.skuInduk, addDialog.namaVariasi, newProduct);
            } else if (data.channel === "gudang") {
              void actions.saveGudangMapping(addDialog.itemName, newProduct.id);
            } else {
              actions.stageProduct(addDialog.itemName, newProduct);
            }
            setAddDialog(null);
          }}
        />
      )}

      {actions.editTarget && (
        <EditMappingDialog
          key={`${actions.editTarget.channel}:${actions.editTarget.itemName ?? actions.editTarget.gudangSku ?? actions.editTarget.skuInduk}`}
          target={actions.editTarget}
          warehouses={data.warehousesList}
          saving={actions.editSaving}
          onClose={() => { if (!actions.editSaving) actions.setEditTarget(null); }}
          onSave={(target, draft) => void actions.saveEditedMapping(target, draft)}
        />
      )}

      {actions.bulkDialogOpen && (
        <BulkAddSkuDialog
          itemNames={Array.from(actions.selectedItemNames)}
          staged={actions.bulkStaged}
          saving={actions.bulkSaving}
          onStageProduct={(p) =>
            actions.setBulkStaged((prev) =>
              prev.some((s) => s.productId === p.id) ? prev : [...prev, { productId: p.id, sku: p.sku, name: p.name, qtyPerOrder: 1 }],
            )
          }
          onUnstageProduct={(id) => actions.setBulkStaged((prev) => prev.filter((s) => s.productId !== id))}
          onUpdateQty={(id, qty) =>
            actions.setBulkStaged((prev) => prev.map((s) => (s.productId === id ? { ...s, qtyPerOrder: Math.max(1, qty) } : s)))
          }
          onClose={() => { actions.setBulkDialogOpen(false); actions.setBulkStaged([]); }}
          onRequestSave={actions.openBulkHistoryPrompt}
        />
      )}

      {actions.historyPrompt && (
        <ScalevHistoryScopeDialog
          itemLabel={
            actions.historyPrompt.mode === "bulk"
              ? `${actions.selectedItemNames.size} item yang sudah punya mapping`
              : (actions.historyPrompt.target.itemName ?? "")
          }
          choice={actions.historyChoice}
          fromDate={actions.historyFrom}
          saving={actions.historySaving}
          notice={
            actions.historyPrompt.mode === "bulk"
              ? "Pilihan default tidak mengubah tanda koreksi yang sudah tersimpan."
              : undefined
          }
          onChoiceChange={actions.setHistoryChoice}
          onFromDateChange={actions.setHistoryFrom}
          onCancel={() => { if (!actions.historySaving) actions.setHistoryPrompt(null); }}
          onConfirm={() => { void actions.confirmHistoryPrompt(); }}
        />
      )}

      <AlertDialog open={Boolean(ignore.pendingConfirm)} onOpenChange={(open) => { if (!open) ignore.setPendingConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Item ini masih punya order tertahan</AlertDialogTitle>
            <AlertDialogDescription>
              Masih ada {totalPendingOnIgnore} order tertahan yang memakai item ini. Mengabaikan tidak membatalkan order atau mengimpornya, hanya memindahkan item ke tab Diabaikan. Tetap abaikan?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void ignore.confirmPendingIgnore()}>
              Tetap abaikan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(actions.deleteConfirm)} onOpenChange={(open) => { if (!open && !actions.deleteBusy) actions.setDeleteConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus mapping tersimpan?</AlertDialogTitle>
            <AlertDialogDescription>
              {actions.deleteConfirm?.kind === "scalev"
                ? `Baris mapping untuk "${actions.deleteConfirm.itemName}" akan dihapus.`
                : actions.deleteConfirm?.kind === "gudang"
                  ? `Mapping untuk SKU gudang "${actions.deleteConfirm.gudangSku}" akan dihapus.`
                  : actions.deleteConfirm?.kind === "shopee"
                    ? `Baris mapping Shopee "${actions.deleteConfirm.skuInduk}" akan dihapus.`
                    : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={actions.deleteBusy}>Batal</AlertDialogCancel>
            <AlertDialogAction disabled={actions.deleteBusy} onClick={() => void actions.confirmDeleteMapping()}>
              {actions.deleteBusy ? "Menghapus..." : "Hapus"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

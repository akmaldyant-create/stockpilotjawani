"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { ScalevHistoryScopeDialog } from "@/components/scalev-history-scope-dialog";
import { useMappingData } from "@/features/mapping/use-mapping-data";
import { useMappingActions } from "@/features/mapping/use-mapping-actions";
import { MappingHeader } from "@/features/mapping/mapping-header";
import { SCALEV_SYNC_PROFILE, SyncJobProgressSlot } from "@/features/packing-scan/sync-job-progress";
import { ShopeeUnmappedTable } from "@/features/mapping/shopee-unmapped-table";
import { ShopeeMappedTable } from "@/features/mapping/shopee-mapped-table";
import { UnmappedItemsTable } from "@/features/mapping/unmapped-items-table";
import { MappedItemsTable } from "@/features/mapping/mapped-items-table";
import { QuickAddProductDialog } from "@/features/mapping/quick-add-product-dialog";
import { BulkAddSkuDialog } from "@/features/mapping/bulk-add-sku-dialog";

export default function MappingPage() {
  const [productSearch, setProductSearch] = useState<Record<string, string>>({});
  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const [addDialog, setAddDialog] = useState<string | null>(null);

  const data = useMappingData(activeDropdown, productSearch);
  const actions = useMappingActions(data, setActiveDropdown, setProductSearch);

  return (
    <div className="space-y-3">
      <MappingHeader
        channel={data.channel}
        tab={data.tab}
        search={data.search}
        summary={data.summary}
        pullingToday={data.pullingToday}
        onChannelChange={(next) => { data.setChannel(next); data.setPage(1); actions.setSelectedItemNames(new Set()); }}
        onTabChange={(next) => { data.setTab(next); data.setPage(1); actions.setSelectedItemNames(new Set()); }}
        onSearchChange={(val) => { data.setSearch(val); data.setPage(1); actions.setSelectedItemNames(new Set()); }}
        onPullToday={() => void data.handlePullToday()}
        onFileUpload={data.handleFileUpload}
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
        <div className="text-muted-foreground py-8 text-center">Memuat data...</div>
      ) : data.channel === "shopee" ? (
        data.tab === "unmapped" ? (
          <ShopeeUnmappedTable
            items={data.unmatchedShopeeItems}
            total={data.pageMeta.total}
            products={data.products}
            warehouses={data.warehousesList}
            pendingCounts={data.pendingShopeeCounts}
            staged={actions.shopeeStaged}
            productSearch={productSearch}
            warehouseInputs={actions.shopeeWarehouseInputs}
            qtyInputs={actions.qtyInputs}
            activeDropdown={activeDropdown}
            saving={actions.saving}
            onSearchChange={(k, v) => setProductSearch((s) => ({ ...s, [k]: v }))}
            onActiveDropdownChange={setActiveDropdown}
            onWarehouseChange={(k, v) => actions.setShopeeWarehouseInputs((s) => ({ ...s, [k]: v }))}
            onQtyChange={(k, q) => actions.setQtyInputs((s) => ({ ...s, [k]: q }))}
            onStageProduct={actions.stageShopeeProduct}
            onUnstageProduct={actions.unstageShopeeProduct}
            onCommit={actions.commitShopeeMapping}
            onDismiss={(skuInduk, namaVariasi) => {
              const key = `${skuInduk}|${namaVariasi}`;
              data.setUnmatchedShopeeItems((prev) => prev.filter((u) => !(u.skuInduk === skuInduk && u.namaVariasi === namaVariasi)));
              actions.setShopeeStaged((prev) => { const next = { ...prev }; delete next[key]; return next; });
            }}
          />
        ) : (
          <ShopeeMappedTable
            mappings={data.shopeeMappings}
            total={data.pageMeta.total}
            onEdit={actions.editShopeeMapping}
            onDelete={actions.deleteShopeeMapping}
          />
        )
      ) : data.tab === "unmapped" ? (
        <UnmappedItemsTable
          channel={data.channel}
          items={data.activeUnmatchedItems}
          total={data.pageMeta.total}
          products={data.products}
          variantIds={data.unmatchedVariantIds}
          pendingCounts={data.pendingCounts}
          staged={actions.staged}
          productSearch={productSearch}
          qtyInputs={actions.qtyInputs}
          activeDropdown={activeDropdown}
          saving={actions.saving}
          onOpenAddDialog={setAddDialog}
          onSearchChange={(k, v) => setProductSearch((s) => ({ ...s, [k]: v }))}
          onActiveDropdownChange={setActiveDropdown}
          onQtyChange={(k, q) => actions.setQtyInputs((s) => ({ ...s, [k]: q }))}
          onSelectProduct={(itemName, p) => {
            if (data.channel === "gudang") void actions.saveGudangMapping(itemName, p.id);
            else actions.stageProduct(itemName, p);
          }}
          onUnstageProduct={actions.unstageProduct}
          onSaveItem={actions.saveItem}
          onDismissItem={(itemName) => {
            if (data.channel === "gudang") data.setUnmatchedGudangItems((prev) => prev.filter((n) => n !== itemName));
            else if (data.channel === "mengantar") data.setUnmatchedMengantarItems((prev) => prev.filter((n) => n !== itemName));
            else {
              data.setUnmatchedItems((prev) => prev.filter((n) => n !== itemName));
              data.setUploadedUnmatched((prev) => prev?.filter((n) => n !== itemName) ?? null);
            }
            actions.setStaged((prev) => { const next = { ...prev }; delete next[itemName]; return next; });
          }}
        />
      ) : (
        <MappedItemsTable
          channel={data.channel}
          total={data.pageMeta.total}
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
          onEditGudang={actions.editGudangMapping}
          onDeleteGudang={actions.deleteGudangMapping}
          onEditMapping={actions.editMapping}
          onDeleteMapping={actions.deleteMapping}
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
          itemName={addDialog}
          onClose={() => setAddDialog(null)}
          onCreated={(itemName, newProduct) => {
            data.setProducts((prev) => [...prev, newProduct]);
            setAddDialog(null);
            if (data.channel === "gudang") {
              void actions.saveGudangMapping(itemName, newProduct.id);
            } else {
              actions.stageProduct(itemName, newProduct);
            }
          }}
        />
      )}

      {actions.bulkDialogOpen && (
        <BulkAddSkuDialog
          itemNames={Array.from(actions.selectedItemNames)}
          staged={actions.bulkStaged}
          saving={actions.bulkSaving}
          onStageProduct={(p) =>
            actions.setBulkStaged((prev) =>
              prev.some((s) => s.productId === p.id) ? prev : [...prev, { productId: p.id, sku: p.sku, name: p.name, qtyPerOrder: 1 }]
            )
          }
          onUnstageProduct={(id) => actions.setBulkStaged((prev) => prev.filter((s) => s.productId !== id))}
          onUpdateQty={(id, qty) =>
            actions.setBulkStaged((prev) => prev.map((s) => (s.productId === id ? { ...s, qtyPerOrder: Math.max(1, qty) } : s)))
          }
          onClose={() => { actions.setBulkDialogOpen(false); actions.setBulkStaged([]); }}
          onRequestSave={() => actions.openHistoryPrompt({ mode: "bulk" })}
        />
      )}

      {actions.historyPrompt && (
        <ScalevHistoryScopeDialog
          itemLabel={
            actions.historyPrompt.mode === "bulk"
              ? `${actions.selectedItemNames.size} item yang sudah punya mapping`
              : actions.historyPrompt.itemName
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
    </div>
  );
}

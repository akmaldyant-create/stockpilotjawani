"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FilterEmptyState, NextStepEmptyState } from "@/components/list-empty-state";
import { InfoTip } from "@/components/info-tip";
import { PaginationControls } from "@/components/ui/pagination-controls";
import { DashboardStockRow } from "./dashboard-stock-row";
import type {
  DashboardFilterTab,
  DashboardSortKey,
  RopResult,
  SortDir,
} from "./types";

interface DashboardStockTableProps {
  items: RopResult[];
  totalCatalogCount: number;
  hppMap: Record<string, number>;
  activeTab: DashboardFilterTab;
  search: string;
  page: number;
  pageSize: number;
  sortKey: DashboardSortKey;
  sortDir: SortDir;
  showCost: boolean;
  canBuildPo: boolean;
  canUpload: boolean;
  selectedIds: Set<string>;
  onToggleSort: (key: DashboardSortKey) => void;
  onPageChange: (page: number) => void;
  onClearFilters: () => void;
  onToggleSelect: (productId: string) => void;
  onToggleSelectPage: (items: RopResult[]) => void;
  onSelectItem: (item: RopResult) => void;
}

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="ml-1 h-3 w-3 opacity-35" />;
  return dir === "asc" ? (
    <ArrowUp className="ml-1 h-3 w-3 text-[var(--bos-accent)]" />
  ) : (
    <ArrowDown className="ml-1 h-3 w-3 text-[var(--bos-accent)]" />
  );
}

export function DashboardStockTable({
  items,
  totalCatalogCount,
  hppMap,
  activeTab,
  search,
  page,
  pageSize,
  sortKey,
  sortDir,
  showCost,
  canBuildPo,
  canUpload,
  selectedIds,
  onToggleSort,
  onPageChange,
  onClearFilters,
  onToggleSelect,
  onToggleSelectPage,
  onSelectItem,
}: DashboardStockTableProps) {
  const isBuyMode = activeTab === "alert" || activeTab === "spike" || activeTab === "resume";
  const isSlowMode = activeTab === "slow" || activeTab === "adoff";
  const isDeadMode = activeTab === "deadstock";
  const isInactiveMode = activeTab === "inactive";
  const showCheckboxes = canBuildPo && activeTab === "alert";
  const showActionCol = canBuildPo && isBuyMode;

  const pageItems = items.slice((page - 1) * pageSize, page * pageSize);
  const normalSelectable = pageItems.filter(
    (i) => i.orderQty > 0 && !i.pendingOnly && i.reorderEnabled && i.stage !== "IKLAN_MATI",
  );
  const selectableOnPage =
    normalSelectable.length > 0 ? normalSelectable : pageItems.filter((i) => i.orderQty > 0);
  const allPageSelected =
    selectableOnPage.length > 0 && selectableOnPage.every((i) => selectedIds.has(i.productId));

  const valueColLabel = isDeadMode
    ? "Modal Mati"
    : isSlowMode
      ? "Modal Tertahan"
      : "Nilai Stok";

  const colCount =
    4 +
    (showActionCol ? 1 : 0) +
    (showCheckboxes ? 1 : 0) +
    (isBuyMode ? 3 : 0) +
    (isSlowMode ? 2 : 0) +
    (isDeadMode || isInactiveMode ? 1 : 0) +
    (!isBuyMode && !isSlowMode && !isDeadMode && !isInactiveMode ? 2 : 0) +
    (showCost && !isBuyMode && !isInactiveMode ? 1 : 0);

  const renderSortHead = (
    key: DashboardSortKey,
    label: string,
    align = "text-left",
    tip?: string,
  ) => (
    <TableHead
      aria-sort={sortKey === key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
      className={`sticky top-0 z-10 border-b bg-muted hover:bg-secondary ${align}`}
    >
      {tip ? (
        <InfoTip tip={tip}>
          <button
            type="button"
            className="inline-flex items-center bg-transparent"
            onClick={() => onToggleSort(key)}
          >
            {label}
            <SortIcon active={sortKey === key} dir={sortDir} />
          </button>
        </InfoTip>
      ) : (
        <button
          type="button"
          className="inline-flex items-center bg-transparent"
          onClick={() => onToggleSort(key)}
        >
          {label}
          <SortIcon active={sortKey === key} dir={sortDir} />
        </button>
      )}
    </TableHead>
  );

  return (
    <Card className="min-w-0 overflow-hidden py-0">
      <CardContent className="min-w-0 overflow-x-auto p-0">
        <Table className="[&_th]:h-9 [&_th]:px-2.5 [&_td]:px-2.5 [&_td]:py-2.5">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {showCheckboxes && (
                <TableHead className="sticky top-0 z-10 w-10 border-b bg-muted pl-3">
                  <button
                    type="button"
                    aria-label="Pilih semua SKU di halaman ini"
                    onClick={() => onToggleSelectPage(selectableOnPage)}
                    className={`flex h-[17px] w-[17px] items-center justify-center rounded-[5px] border text-[11px] ${
                      allPageSelected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card"
                    }`}
                  >
                    {allPageSelected ? "✓" : ""}
                  </button>
                </TableHead>
              )}
              {renderSortHead("name", "Produk")}
              <TableHead className="sticky top-0 z-10 border-b bg-muted">Stage Iklan</TableHead>
              {renderSortHead("totalStock", isDeadMode ? "Stok Mengendap" : "Stok & PO", "text-right")}
              {isBuyMode && (
                <>
                  {renderSortHead(
                    "smartAvg",
                    "Laju/Hari",
                    "text-right",
                    "Kecepatan penjualan harian (WMA 30 hari dengan bobot terbaru lebih besar).",
                  )}
                  {renderSortHead(
                    "doi",
                    "Sisa Hari",
                    "text-right",
                    "Perkiraan berapa hari stok habis vs Lead Time supplier.",
                  )}
                  {renderSortHead(
                    "orderQty",
                    "Saran Beli",
                    "text-right",
                    "Qty rekomendasi untuk dibeli sampai target hari aman.",
                  )}
                </>
              )}
              {isSlowMode && (
                <>
                  {renderSortHead("smartAvg", "Laju 7h / 30h", "text-right")}
                  {renderSortHead("doi", "Sisa Hari", "text-right")}
                </>
              )}
              {(isDeadMode || isInactiveMode) && (
                <TableHead className="sticky top-0 z-10 border-b bg-muted text-right">
                  Jual 30h
                </TableHead>
              )}
              {!isBuyMode && !isSlowMode && !isDeadMode && !isInactiveMode && (
                <>
                  {renderSortHead("smartAvg", "Laju/Hari", "text-right")}
                  {renderSortHead("doi", "Sisa Hari", "text-right")}
                </>
              )}
              {showCost && !isBuyMode && !isInactiveMode && renderSortHead("stockValue", valueColLabel, "text-right")}
              {renderSortHead("status", "Status")}
              {showActionCol && (
                <TableHead className="sticky top-0 z-10 border-b bg-muted text-right">Aksi</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={colCount} className="py-10 text-center">
                  {totalCatalogCount === 0 && search.trim() === "" ? (
                    <NextStepEmptyState
                      lead="Belum ada data stok."
                      action="Upload stok gudang terlebih dahulu."
                      href={canUpload ? "/upload" : undefined}
                    />
                  ) : (
                    <FilterEmptyState noun="produk" query={search} onClear={onClearFilters} />
                  )}
                </TableCell>
              </TableRow>
            ) : (
              pageItems.map((item) => (
                <DashboardStockRow
                  key={item.productId}
                  item={item}
                  hppMap={hppMap}
                  isBuyMode={isBuyMode}
                  isSlowMode={isSlowMode}
                  isDeadMode={isDeadMode}
                  isInactiveMode={isInactiveMode}
                  showCheckboxes={showCheckboxes}
                  showActionCol={showActionCol}
                  showCost={showCost}
                  canBuildPo={canBuildPo}
                  isSelected={selectedIds.has(item.productId)}
                  onToggleSelect={onToggleSelect}
                  onSelectItem={onSelectItem}
                />
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
      <PaginationControls
        page={page}
        totalPages={Math.ceil(items.length / pageSize)}
        total={items.length}
        limit={pageSize}
        itemLabel="produk"
        onPageChange={onPageChange}
      />
    </Card>
  );
}

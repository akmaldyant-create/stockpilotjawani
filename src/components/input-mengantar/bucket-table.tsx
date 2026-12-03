"use client";

import { Fragment, useMemo, useState } from "react";
import { ChevronsDownUp, ChevronsUpDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableHeader } from "@/components/ui/table";
import { FilterEmptyState } from "@/components/list-empty-state";
import { runBulkKodepos, runBulkNotes, runExcludeOrder, runFixGudangOrder, runReconcileUncertain, runRestoreOrder } from "./bucket-actions";
import { BucketConfirmDialog } from "./bucket-confirm-dialog";
import { BucketOrderRow, BucketTableHeaderRow, type ConfirmDialogState } from "./bucket-table-row";
import { StockGroupRow } from "./stock-group-row";
import {
  STOCK_ISSUE_META,
  TAB_META,
  buildStokKurangGroups,
  comparePriorityRow,
  fmtDate,
  shortWarehouseName,
  stockIssueReason,
  type Bucket,
  type ListResp,
  type Row,
} from "./types";

export { TAB_META, fmtDate, type Bucket, type ListResp, type Row };

export function BucketTable({
  bucket,
  rows,
  onFixed,
  toolbarAction,
  hideSearch = false,
}: {
  bucket: Bucket;
  rows: Row[];
  onFixed: () => void;
  toolbarAction?: React.ReactNode;
  hideSearch?: boolean;
}) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [warehouseFilter, setWarehouseFilter] = useState("all");
  const [issueFilter, setIssueFilter] = useState("all");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<ConfirmDialogState>(null);

  const toggleStockGroup = (key: string) =>
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function handleExclude(scalevOrderId: string, orderId: string) {
    setFixingId(scalevOrderId);
    const ok = await runExcludeOrder(scalevOrderId, orderId);
    setFixingId(null);
    if (ok) onFixed();
  }

  async function handleRestore(scalevOrderId: string, orderId: string) {
    setFixingId(scalevOrderId);
    const ok = await runRestoreOrder(scalevOrderId, orderId);
    setFixingId(null);
    if (ok) onFixed();
  }

  async function handleFixGudang(scalevOrderId: string, warehouseName: string) {
    setFixingId(scalevOrderId);
    const ok = await runFixGudangOrder(scalevOrderId, warehouseName);
    setFixingId(null);
    if (ok) onFixed();
  }

  async function handleReconcile(
    scalevOrderId: string,
    orderId: string,
    action: "mark_sent" | "release_failed",
  ) {
    setFixingId(scalevOrderId);
    const ok = await runReconcileUncertain(scalevOrderId, orderId, action);
    setFixingId(null);
    if (ok) onFixed();
  }

  async function handleBulkKodepos(targetRows: Row[]) {
    setFixingId("bulk");
    const ok = await runBulkKodepos(targetRows, edits);
    setFixingId(null);
    if (ok) {
      setSelectedIds(new Set());
      onFixed();
    }
  }

  async function handleBulkNotes(targetRows: Row[]) {
    setFixingId("bulk");
    const ok = await runBulkNotes(targetRows);
    setFixingId(null);
    if (ok) {
      setSelectedIds(new Set());
      onFixed();
    }
  }

  const warehouseOptions = useMemo(
    () => [...new Set(rows.map((r) => r.origin?.trim()).filter((v): v is string => Boolean(v)))].sort(),
    [rows],
  );
  const issueOptions = useMemo(() => [...new Set(rows.map((r) => stockIssueReason(r)))], [rows]);

  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("id-ID");
    return rows.filter((r) => {
      if (query) {
        const haystack = [
          r.orderId, r.receiverName, r.kecamatan, r.city, r.postalCode,
          r.goodsDesc, r.validationNote, r.notes, r.scalevHandlerName, r.scalevHandlerEmail,
        ].filter(Boolean).join(" ").toLocaleLowerCase("id-ID");
        if (!haystack.includes(query)) return false;
      }
      if (paymentFilter === "cod" && r.paymentMethod !== "cod") return false;
      if (paymentFilter === "non_cod" && r.paymentMethod === "cod") return false;
      if (warehouseFilter !== "all" && r.origin?.trim() !== warehouseFilter) return false;
      if (issueFilter !== "all" && stockIssueReason(r) !== issueFilter) return false;
      return true;
    });
  }, [issueFilter, paymentFilter, rows, search, warehouseFilter]);

  const groupedStokKurang = useMemo(
    () => (bucket === "stok_kurang" ? buildStokKurangGroups(filteredRows) : []),
    [bucket, filteredRows],
  );
  const displayRows = useMemo(
    () => (bucket === "ready" ? [...filteredRows].sort(comparePriorityRow) : filteredRows),
    [bucket, filteredRows],
  );

  const selectable = bucket === "bad_kodepos" || bucket === "needs_review";
  const selectableRows = bucket === "needs_review"
    ? filteredRows.filter((row) => row.needsReviewReason !== "assignee_unmapped" && Boolean(row.notes?.trim()))
    : filteredRows;
  const selectedVisibleRows = selectableRows.filter((row) => selectedIds.has(row.scalevOrderId));
  const allVisibleSelected = selectable && selectableRows.length > 0 && selectedVisibleRows.length === selectableRows.length;

  function toggleAllVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) selectableRows.forEach((row) => next.delete(row.scalevOrderId));
      else selectableRows.forEach((row) => next.add(row.scalevOrderId));
      return next;
    });
  }

  function resetFilters() {
    setSearch("");
    setPaymentFilter("all");
    setWarehouseFilter("all");
    setIssueFilter("all");
  }

  const showPaymentFilter = bucket === "ready";
  const showWarehouseFilter = (bucket === "ready" || bucket === "stok_kurang") && warehouseOptions.length > 1;
  const showIssueFilter = bucket === "stok_kurang";
  const hasGroupToggle = bucket === "stok_kurang" && groupedStokKurang.length > 0;
  const allGroupsExpanded = hasGroupToggle && groupedStokKurang.every((g) => expandedGroups.has(g.key));
  const toggleAllGroups = () => {
    setExpandedGroups(
      allGroupsExpanded ? new Set() : new Set(groupedStokKurang.map((g) => g.key)),
    );
  };
  const hasActiveFilters = Boolean(search) || paymentFilter !== "all" || warehouseFilter !== "all" || issueFilter !== "all";
  const showToolbar = !hideSearch || showIssueFilter || showWarehouseFilter || showPaymentFilter || selectable || hasGroupToggle || Boolean(toolbarAction);

  return (
    <div className="min-w-0">
      {showToolbar && <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/25 px-4 py-2.5">
        {!hideSearch && <SearchInput
          size="sm"
          containerClassName="min-w-[220px] max-w-xs flex-1"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClear={() => setSearch("")}
          placeholder="Cari Order ID, penerima, SKU, tujuan"
          aria-label="Cari order Input Mengantar"
        />}

        {showIssueFilter && (
          <Select value={issueFilter} onValueChange={(value) => setIssueFilter(value ?? "all")}>
            <SelectTrigger size="sm" className="w-[195px] text-[12.5px]" aria-label="Filter jenis masalah stok">
              <SelectValue>
                {(value: string | null) => (value && value !== "all" ? STOCK_ISSUE_META[value]?.label : "Semua masalah stok")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              <SelectItem value="all">Semua masalah stok</SelectItem>
              {issueOptions.map((value) => (
                <SelectItem key={value} value={value}>{STOCK_ISSUE_META[value].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {showWarehouseFilter && (
          <Select value={warehouseFilter} onValueChange={(value) => setWarehouseFilter(value ?? "all")}>
            <SelectTrigger size="sm" className="w-[160px] text-[12.5px]" aria-label="Filter gudang">
              <SelectValue>
                {(value: string | null) => (!value || value === "all" ? "Semua gudang" : shortWarehouseName(value))}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              <SelectItem value="all">Semua gudang</SelectItem>
              {warehouseOptions.map((warehouse) => (
                <SelectItem key={warehouse} value={warehouse}>{shortWarehouseName(warehouse)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {showPaymentFilter && (
          <Select value={paymentFilter} onValueChange={(value) => setPaymentFilter(value ?? "all")}>
            <SelectTrigger size="sm" className="w-[155px] text-[12.5px]" aria-label="Filter pembayaran">
              <SelectValue>
                {(value: string | null) => (value === "cod" ? "COD" : value === "non_cod" ? "Non-COD" : "Semua pembayaran")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              <SelectItem value="all">Semua pembayaran</SelectItem>
              <SelectItem value="cod">COD</SelectItem>
              <SelectItem value="non_cod">Non-COD</SelectItem>
            </SelectContent>
          </Select>
        )}

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" className="h-8 px-2.5 text-[12px]" onClick={resetFilters}>
            <X className="h-3.5 w-3.5" /> Reset
          </Button>
        )}

        {selectable && (
          <>
            <Button variant="outline" size="sm" className="h-8 px-3 text-[12px]" onClick={toggleAllVisible} disabled={fixingId === "bulk" || selectableRows.length === 0}>
              {allVisibleSelected ? "Batal pilih" : `Pilih semua (${selectableRows.length})`}
            </Button>
            {bucket === "bad_kodepos" && (
              <Button size="sm" className="h-8 px-3 text-[12px]" onClick={() => handleBulkKodepos(selectedVisibleRows)} disabled={fixingId === "bulk" || selectedVisibleRows.length === 0}>
                {fixingId === "bulk" ? "Menyimpan..." : `Simpan & Lanjut (${selectedVisibleRows.length})`}
              </Button>
            )}
            {bucket === "needs_review" && (
              <Button size="sm" className="h-8 px-3 text-[12px]" onClick={() => handleBulkNotes(selectedVisibleRows)} disabled={fixingId === "bulk" || selectedVisibleRows.length === 0}>
                {fixingId === "bulk" ? "Menyimpan..." : `Tandai Dicek (${selectedVisibleRows.length})`}
              </Button>
            )}
          </>
        )}

        <div className="ml-auto flex items-center gap-2">
          {hasGroupToggle && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-[12px]"
              onClick={toggleAllGroups}
            >
              {allGroupsExpanded ? (
                <>
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                  Tutup semua
                </>
              ) : (
                <>
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                  Buka semua
                </>
              )}
            </Button>
          )}
          <span className="font-mono text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums">
            {hasActiveFilters ? `${filteredRows.length} / ${rows.length} order` : `${rows.length} order`}
          </span>
          {toolbarAction}
        </div>
      </div>}

      {filteredRows.length === 0 ? (
        <div className="py-10 text-center">
          <FilterEmptyState noun="order" query={search} onClear={resetFilters} />
        </div>
      ) : (
        <div className="max-h-[68vh] overflow-auto [&>[data-slot=table-container]]:overflow-visible">
          <Table className="[&_th]:h-9 [&_th]:px-2.5 [&_td]:px-2.5 [&_td]:py-2.5 [&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4 [&_th]:text-xs [&_th]:font-medium">
            <TableHeader className="sticky top-0 z-10 bg-muted [&_th]:border-b [&_th]:border-border [&_th]:bg-muted">
              <BucketTableHeaderRow
                bucket={bucket}
                selectable={selectable}
                allVisibleSelected={allVisibleSelected}
                onToggleAll={toggleAllVisible}
              />
            </TableHeader>
            <TableBody>
              {bucket === "stok_kurang"
                ? groupedStokKurang.map((group) => {
                    const isExpanded = expandedGroups.has(group.key);
                    const groupSku = group.key.startsWith("sku:") ? group.key.slice(4) : undefined;
                    return (
                      <Fragment key={group.key}>
                        <StockGroupRow
                          group={group}
                          isExpanded={isExpanded}
                          onToggle={toggleStockGroup}
                        />
                        {isExpanded && group.rows.map((row) => (
                          <BucketOrderRow
                            key={row.id}
                            bucket={bucket}
                            row={row}
                            groupSku={groupSku}
                            selectable={selectable}
                            selected={selectedIds.has(row.scalevOrderId)}
                            fixingId={fixingId}
                            kodeposEdit={edits[row.scalevOrderId]}
                            onToggleSelect={toggleSelected}
                            onKodeposChange={(id, val) => setEdits((s) => ({ ...s, [id]: val }))}
                            onConfirm={setConfirmState}
                            onRestore={handleRestore}
                          />
                        ))}
                      </Fragment>
                    );
                  })
                : displayRows.map((row) => (
                    <BucketOrderRow
                      key={row.id}
                      bucket={bucket}
                      row={row}
                      selectable={selectable}
                      selected={selectedIds.has(row.scalevOrderId)}
                      fixingId={fixingId}
                      kodeposEdit={edits[row.scalevOrderId]}
                      onToggleSelect={toggleSelected}
                      onKodeposChange={(id, val) => setEdits((s) => ({ ...s, [id]: val }))}
                      onConfirm={setConfirmState}
                      onRestore={handleRestore}
                    />
                  ))}
            </TableBody>
          </Table>
        </div>
      )}

      <BucketConfirmDialog
        confirmState={confirmState}
        onClose={() => setConfirmState(null)}
        onConfirmExclude={(scalevOrderId, orderId) => { void handleExclude(scalevOrderId, orderId); }}
        onConfirmFixGudang={(scalevOrderId, warehouseName) => { void handleFixGudang(scalevOrderId, warehouseName); }}
        onConfirmReconcile={(scalevOrderId, orderId, action) => { void handleReconcile(scalevOrderId, orderId, action); }}
      />
    </div>
  );
}

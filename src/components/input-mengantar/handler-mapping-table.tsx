"use client";

import { Link2, Save, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FilterEmptyState } from "@/components/list-empty-state";

export type Assignee = { id: string; name: string; email: string | null };
export type HandlerRow = {
  scalevHandlerId: string;
  scalevHandlerName: string;
  scalevHandlerEmail: string | null;
  activeOrderCount: number;
  mapping: {
    mengantarAssigneeId: string;
    mengantarAssigneeName: string;
    mengantarAssigneeEmail: string | null;
    updatedAt: string;
  } | null;
  suggestedMengantarAssigneeId: string | null;
};

export function HandlerMappingTable({
  handlers,
  filteredHandlers,
  assignees,
  selections,
  mappedOwnerByAssigneeId,
  savingIds,
  savingSuggestions,
  search,
  statusFilter,
  hasActiveFilters,
  onSearchChange,
  onStatusFilterChange,
  onResetFilters,
  onSelectionChange,
  onSaveOne,
  onRequestDelete,
}: {
  handlers: HandlerRow[];
  filteredHandlers: HandlerRow[];
  assignees: Assignee[];
  selections: Record<string, string>;
  mappedOwnerByAssigneeId: Map<string, string>;
  savingIds: Set<string>;
  savingSuggestions: boolean;
  search: string;
  statusFilter: "all" | "unmapped" | "mapped";
  hasActiveFilters: boolean;
  onSearchChange: (val: string) => void;
  onStatusFilterChange: (val: "all" | "unmapped" | "mapped") => void;
  onResetFilters: () => void;
  onSelectionChange: (scalevHandlerId: string, value: string) => void;
  onSaveOne: (handler: HandlerRow) => void;
  onRequestDelete: (handler: HandlerRow) => void;
}) {
  if (handlers.length === 0) {
    return (
      <div className="py-12 text-center text-muted-foreground">
        <Link2 className="mx-auto mb-2.5 h-8 w-8 opacity-40" />
        <p className="text-[13px] font-medium text-foreground">Belum ada handler Scalev</p>
        <p className="mt-0.5 text-[12px]">Tarik order sekali agar daftar handler masuk ke mapping.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/25 px-4 py-2.5">
        <SearchInput
          size="sm"
          containerClassName="min-w-[220px] max-w-xs flex-1"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          onClear={() => onSearchChange("")}
          placeholder="Cari nama, email, atau ID handler"
          aria-label="Cari handler Scalev"
        />
        <Select
          value={statusFilter}
          onValueChange={(value) => onStatusFilterChange((value as "all" | "unmapped" | "mapped") ?? "all")}
        >
          <SelectTrigger size="sm" className="w-[170px] text-[12.5px]" aria-label="Filter status mapping">
            <SelectValue>
              {(value: string | null) =>
                value === "unmapped"
                  ? "Belum dipetakan"
                  : value === "mapped"
                    ? "Sudah dipetakan"
                    : "Semua status"
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectItem value="all">Semua status</SelectItem>
            <SelectItem value="unmapped">Belum dipetakan</SelectItem>
            <SelectItem value="mapped">Sudah dipetakan</SelectItem>
          </SelectContent>
        </Select>
        {hasActiveFilters && (
          <Button variant="ghost" size="sm" className="h-8 px-2.5 text-[12px]" onClick={onResetFilters}>
            <X className="h-3.5 w-3.5" /> Reset
          </Button>
        )}
        <span className="ml-auto font-mono text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums">
          {hasActiveFilters ? `${filteredHandlers.length} / ${handlers.length} handler` : `${handlers.length} handler`}
        </span>
      </div>

      {filteredHandlers.length === 0 ? (
        <div className="py-10 text-center">
          <FilterEmptyState noun="handler" query={search} onClear={onResetFilters} />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table className="[&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2.5 [&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4 [&_th]:text-xs [&_th]:font-medium">
            <TableHeader className="bg-muted [&_th]:border-b [&_th]:border-border [&_th]:bg-muted">
              <TableRow className="bg-muted hover:bg-muted">
                <TableHead>Handler Scalev</TableHead>
                <TableHead className="w-[100px] text-right">Order Aktif</TableHead>
                <TableHead className="min-w-[300px]">User Mengantar</TableHead>
                <TableHead className="w-[120px]">Status</TableHead>
                <TableHead className="w-[140px] text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredHandlers.map((handler) => {
                const selectedId = selections[handler.scalevHandlerId] ?? "";
                const unchanged = handler.mapping?.mengantarAssigneeId === selectedId;
                const saving = savingIds.has(handler.scalevHandlerId);
                return (
                  <TableRow key={handler.scalevHandlerId}>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[12.5px] font-semibold text-foreground">{handler.scalevHandlerName}</span>
                        <span className="text-[11px] text-muted-foreground">{handler.scalevHandlerEmail ?? "Email Scalev kosong"}</span>
                        <span className="font-mono text-[10.5px] text-muted-foreground/80">ID {handler.scalevHandlerId}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-[12px] font-semibold tabular-nums">
                      {handler.activeOrderCount}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <Select
                        value={selectedId}
                        onValueChange={(value) => onSelectionChange(handler.scalevHandlerId, value ?? "")}
                        disabled={saving || savingSuggestions}
                      >
                        <SelectTrigger size="sm" className="w-full max-w-md text-[12.5px]">
                          <SelectValue placeholder="Pilih user Mengantar">
                            {(() => {
                              const selected = assignees.find((assignee) => assignee.id === selectedId);
                              return selected ? `${selected.name}${selected.email ? ` · ${selected.email}` : ""}` : undefined;
                            })()}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent align="start" alignItemWithTrigger={false}>
                          {assignees.map((assignee) => {
                            const owner = mappedOwnerByAssigneeId.get(assignee.id);
                            const usedElsewhere = Boolean(owner && owner !== handler.scalevHandlerId);
                            return (
                              <SelectItem key={assignee.id} value={assignee.id} disabled={usedElsewhere}>
                                {assignee.name}{assignee.email ? ` · ${assignee.email}` : ""}{usedElsewhere ? " · sudah dipakai" : ""}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                      {!handler.mapping && handler.suggestedMengantarAssigneeId === selectedId && selectedId ? (
                        <span className="mt-1 block text-[11px] text-info">Saran berdasarkan nama unik — periksa lalu simpan.</span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {handler.mapping ? <Badge variant="success">Terpetakan</Badge> : <Badge variant="warning">Belum</Badge>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1.5">
                        {handler.mapping ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  className="text-muted-foreground hover:bg-danger-muted hover:text-danger"
                                  onClick={() => onRequestDelete(handler)}
                                  disabled={saving || savingSuggestions}
                                  aria-label={`Hapus mapping ${handler.scalevHandlerName}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              }
                            />
                            <TooltipContent>Hapus mapping</TooltipContent>
                          </Tooltip>
                        ) : null}
                        <Button
                          size="sm"
                          variant={handler.mapping ? "outline" : "default"}
                          className="h-8 px-3 text-[12px]"
                          onClick={() => onSaveOne(handler)}
                          disabled={!selectedId || unchanged || saving || savingSuggestions}
                        >
                          <Save className="h-3.5 w-3.5" />
                          {saving ? "Menyimpan" : handler.mapping ? "Ubah" : "Simpan"}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

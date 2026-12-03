"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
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
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import { TableSkeleton } from "@/components/input-mengantar/bucket-cells";
import {
  HandlerMappingTable,
  type Assignee,
  type HandlerRow,
} from "@/components/input-mengantar/handler-mapping-table";
import { SummaryKpiStrip, type SummaryKpiItem } from "@/components/input-mengantar/stage-funnel-strip";

type MappingResponse = {
  handlers: HandlerRow[];
  assignees: Assignee[];
  summary: { total: number; mapped: number; unmapped: number; activeOrders: number };
};

export default function HandlerMappingPage() {
  const [data, setData] = useState<MappingResponse | null>(null);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const [savingSuggestions, setSavingSuggestions] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<HandlerRow | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "unmapped" | "mapped">("all");

  const applyResponse = useCallback((next: MappingResponse) => {
    setData(next);
    setSelections(Object.fromEntries(next.handlers.map((handler) => [
      handler.scalevHandlerId,
      handler.mapping?.mengantarAssigneeId ?? handler.suggestedMengantarAssigneeId ?? "",
    ])));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/input-mengantar/handler-mappings", { cache: "no-store" });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error ?? "Gagal memuat mapping handler");
      applyResponse(json as MappingResponse);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal memuat mapping handler");
    } finally {
      setLoading(false);
    }
  }, [applyResponse]);

  useEffect(() => {
    let active = true;
    fetch("/api/input-mengantar/handler-mappings", { cache: "no-store" })
      .then(async (response) => {
        const json = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(json.error ?? "Gagal memuat mapping handler");
        if (active) applyResponse(json as MappingResponse);
      })
      .catch((error) => {
        if (active) toast.error(error instanceof Error ? error.message : "Gagal memuat mapping handler");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [applyResponse]);

  const mappedOwnerByAssigneeId = useMemo(() => {
    const map = new Map<string, string>();
    for (const handler of data?.handlers ?? []) {
      if (handler.mapping) map.set(handler.mapping.mengantarAssigneeId, handler.scalevHandlerId);
    }
    return map;
  }, [data]);

  const suggestedMappings = useMemo(
    () => (data?.handlers ?? [])
      .filter((handler) => !handler.mapping && handler.suggestedMengantarAssigneeId)
      .map((handler) => ({
        scalevHandlerId: handler.scalevHandlerId,
        mengantarAssigneeId: handler.suggestedMengantarAssigneeId!,
      })),
    [data],
  );

  async function saveMappings(mappings: Array<{ scalevHandlerId: string; mengantarAssigneeId: string }>) {
    const response = await fetch("/api/input-mengantar/handler-mappings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mappings }),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error ?? "Gagal menyimpan mapping");
    return json as { mappingsSaved: number; activeOrdersUpdated: number; ordersPromoted: number };
  }

  async function saveOne(handler: HandlerRow) {
    const mengantarAssigneeId = selections[handler.scalevHandlerId] ?? "";
    if (!mengantarAssigneeId) {
      toast.error("Pilih user Mengantar terlebih dahulu");
      return;
    }
    setSavingIds((previous) => new Set(previous).add(handler.scalevHandlerId));
    try {
      const result = await saveMappings([{ scalevHandlerId: handler.scalevHandlerId, mengantarAssigneeId }]);
      toast.success(`Mapping ${handler.scalevHandlerName} disimpan — ${result.ordersPromoted} order menjadi Siap Input`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menyimpan mapping");
    } finally {
      setSavingIds((previous) => {
        const next = new Set(previous);
        next.delete(handler.scalevHandlerId);
        return next;
      });
    }
  }

  async function saveAllSuggestions() {
    if (suggestedMappings.length === 0) return;
    setSavingSuggestions(true);
    try {
      const result = await saveMappings(suggestedMappings);
      toast.success(`${result.mappingsSaved} mapping disimpan — ${result.ordersPromoted} order menjadi Siap Input`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menyimpan saran mapping");
    } finally {
      setSavingSuggestions(false);
    }
  }

  async function executeRemoveMapping(handler: HandlerRow) {
    if (!handler.mapping) return;
    setSavingIds((previous) => new Set(previous).add(handler.scalevHandlerId));
    try {
      const response = await fetch(`/api/input-mengantar/handler-mappings/${encodeURIComponent(handler.scalevHandlerId)}`, {
        method: "DELETE",
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error ?? "Gagal menghapus mapping");
      toast.success(`Mapping ${handler.scalevHandlerName} dihapus — ${json.ordersDemoted ?? 0} order ditahan`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal menghapus mapping");
    } finally {
      setSavingIds((previous) => {
        const next = new Set(previous);
        next.delete(handler.scalevHandlerId);
        return next;
      });
    }
  }

  const filteredHandlers = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("id-ID");
    return (data?.handlers ?? []).filter((handler) => {
      if (statusFilter === "mapped" && !handler.mapping) return false;
      if (statusFilter === "unmapped" && handler.mapping) return false;
      if (!query) return true;
      const haystack = [
        handler.scalevHandlerName,
        handler.scalevHandlerEmail,
        handler.scalevHandlerId,
        handler.mapping?.mengantarAssigneeName,
        handler.mapping?.mengantarAssigneeEmail,
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("id-ID");
      return haystack.includes(query);
    });
  }, [data, search, statusFilter]);

  const hasActiveFilters = Boolean(search.trim()) || statusFilter !== "all";
  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
  };

  const kpiItems: SummaryKpiItem[] = [
    { key: "total", label: "Handler Scalev", value: data?.summary.total ?? 0, unit: "CS", dotTone: "bg-neutral-solid", hint: "Pernah ditarik di order" },
    { key: "mapped", label: "Sudah Dipetakan", value: data?.summary.mapped ?? 0, unit: "CS", dotTone: "bg-success-solid", hint: "Siap kirim otomatis" },
    { key: "unmapped", label: "Belum Dipetakan", value: data?.summary.unmapped ?? 0, unit: "CS", dotTone: "bg-warning-solid", hint: "Order ditahan dulu" },
    { key: "orders", label: "Order Aktif", value: data?.summary.activeOrders ?? 0, unit: "order", dotTone: "bg-info-solid", hint: "Dalam antrean siklus ini" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <InfoTip
            tip="Hubungkan ID handler Scalev ke ID user Mengantar. Nama dan email boleh berbeda dan hanya ditampilkan sebagai referensi."
            className="cursor-help"
          >
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground">Mapping Handler</h1>
          </InfoTip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={load} disabled={loading || savingSuggestions}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Muat Ulang
          </Button>
          <Button onClick={saveAllSuggestions} disabled={loading || savingSuggestions || suggestedMappings.length === 0}>
            <Save className="h-4 w-4" />
            {savingSuggestions ? "Menyimpan..." : `Simpan ${suggestedMappings.length} Saran Nama`}
          </Button>
        </div>
      </div>

      <SummaryKpiStrip items={kpiItems} />

      <div className="rounded-2xl border border-info-border bg-info-muted px-4 py-2.5 text-[12.5px] text-info">
        Saran nama hanya membantu pengisian awal dan tidak pernah dipakai otomatis saat membuat order. Setelah disimpan, sistem selalu memakai pasangan ID yang tetap.
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="p-0">
          {loading ? (
            <TableSkeleton />
          ) : (
            <HandlerMappingTable
              handlers={data?.handlers ?? []}
              filteredHandlers={filteredHandlers}
              assignees={data?.assignees ?? []}
              selections={selections}
              mappedOwnerByAssigneeId={mappedOwnerByAssigneeId}
              savingIds={savingIds}
              savingSuggestions={savingSuggestions}
              search={search}
              statusFilter={statusFilter}
              hasActiveFilters={hasActiveFilters}
              onSearchChange={setSearch}
              onStatusFilterChange={setStatusFilter}
              onResetFilters={resetFilters}
              onSelectionChange={(id, value) => setSelections((prev) => ({ ...prev, [id]: value }))}
              onSaveOne={saveOne}
              onRequestDelete={setDeleteTarget}
            />
          )}
        </CardContent>
      </Card>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus mapping {deleteTarget?.scalevHandlerName}?</AlertDialogTitle>
            <AlertDialogDescription>
              Order aktif yang sudah siap di bawah handler ini akan dikembalikan ke tab Perlu Dicek agar resi tidak dibuat tanpa penugasan CS.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                const target = deleteTarget;
                setDeleteTarget(null);
                if (target) void executeRemoveMapping(target);
              }}
            >
              Ya, Hapus Mapping
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

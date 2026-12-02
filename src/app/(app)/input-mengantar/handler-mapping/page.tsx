"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Link2, RefreshCw, Save, Trash2, UserRound, UsersRound } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { InfoTip } from "@/components/info-tip";
import { TableSkeleton } from "@/components/input-mengantar/bucket-cells";
import { SummaryKpiStrip, type SummaryKpiItem } from "@/components/input-mengantar/stage-funnel-strip";

type Assignee = { id: string; name: string; email: string | null };
type HandlerRow = {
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

  const kpiItems: SummaryKpiItem[] = [
    { key: "total", label: "Handler Scalev", value: data?.summary.total ?? 0, unit: "CS", dotTone: "bg-neutral-solid", icon: UsersRound, iconTone: "text-primary" },
    { key: "mapped", label: "Sudah Dipetakan", value: data?.summary.mapped ?? 0, unit: "CS", dotTone: "bg-success-solid", icon: CheckCircle2, iconTone: "text-success" },
    { key: "unmapped", label: "Belum Dipetakan", value: data?.summary.unmapped ?? 0, unit: "CS", dotTone: "bg-warning-solid", icon: Link2, iconTone: "text-warning" },
    { key: "orders", label: "Order Aktif", value: data?.summary.activeOrders ?? 0, unit: "order", dotTone: "bg-info-solid", icon: UserRound, iconTone: "text-info" },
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
            <TableSkeleton withToolbar={false} />
          ) : !data || data.handlers.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <Link2 className="mx-auto mb-2.5 h-8 w-8 opacity-40" />
              <p className="text-[13px] font-medium text-foreground">Belum ada handler Scalev</p>
              <p className="mt-0.5 text-[12px]">Tarik order sekali agar daftar handler masuk ke mapping.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table className="[&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2.5 [&_th]:text-xs [&_th]:font-medium">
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
                  {data.handlers.map((handler) => {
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
                            onValueChange={(value) => setSelections((previous) => ({ ...previous, [handler.scalevHandlerId]: value ?? "" }))}
                            disabled={saving || savingSuggestions}
                          >
                            <SelectTrigger size="sm" className="w-full max-w-md text-[12.5px]">
                              <SelectValue placeholder="Pilih user Mengantar">
                                {(() => {
                                  const selected = data.assignees.find((assignee) => assignee.id === selectedId);
                                  return selected ? `${selected.name}${selected.email ? ` · ${selected.email}` : ""}` : undefined;
                                })()}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent align="start" alignItemWithTrigger={false}>
                              {data.assignees.map((assignee) => {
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
                                      onClick={() => setDeleteTarget(handler)}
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
                              onClick={() => saveOne(handler)}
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

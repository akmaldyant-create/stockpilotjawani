"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Link2, RefreshCw, Save, Trash2, UserRound, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InfoTip } from "@/components/info-tip";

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
        if (active) {
          toast.error(error instanceof Error ? error.message : "Gagal memuat mapping handler");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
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

  async function removeMapping(handler: HandlerRow) {
    if (!handler.mapping) return;
    if (!window.confirm(`Hapus mapping ${handler.scalevHandlerName}? Order aktif yang siap akan dikembalikan ke Perlu Dicek.`)) return;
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

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex min-w-0 items-center gap-1.5">
            <InfoTip
              tip="Hubungkan ID handler Scalev ke ID user Mengantar. Nama dan email boleh berbeda dan hanya ditampilkan sebagai referensi."
              className="cursor-help"
            >
              <h1 className="flex min-w-0 items-center gap-2 text-[22px] font-semibold tracking-tight">
                <Link2 className="h-5 w-5 shrink-0 text-primary" /> Mapping Handler
              </h1>
            </InfoTip>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={load} disabled={loading || savingSuggestions}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Muat Ulang
          </Button>
          <Button onClick={saveAllSuggestions} disabled={loading || savingSuggestions || suggestedMappings.length === 0}>
            <Save className="h-4 w-4" />
            {savingSuggestions ? "Menyimpan..." : `Simpan ${suggestedMappings.length} Saran Nama`}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Card className="ring-1 ring-border"><CardContent className="p-3"><UsersRound className="mb-1 h-4 w-4 text-primary" /><p className="text-[11px] text-muted-foreground">Handler Scalev</p><p className="text-xl font-semibold tabular-nums">{data?.summary.total ?? 0}</p></CardContent></Card>
        <Card className="ring-1 ring-border"><CardContent className="p-3"><CheckCircle2 className="mb-1 h-4 w-4 text-success" /><p className="text-[11px] text-muted-foreground">Sudah dipetakan</p><p className="text-xl font-semibold tabular-nums">{data?.summary.mapped ?? 0}</p></CardContent></Card>
        <Card className="ring-1 ring-border"><CardContent className="p-3"><Link2 className="mb-1 h-4 w-4 text-warning" /><p className="text-[11px] text-muted-foreground">Belum dipetakan</p><p className="text-xl font-semibold tabular-nums">{data?.summary.unmapped ?? 0}</p></CardContent></Card>
        <Card className="ring-1 ring-border"><CardContent className="p-3"><UserRound className="mb-1 h-4 w-4 text-info" /><p className="text-[11px] text-muted-foreground">Order aktif</p><p className="text-xl font-semibold tabular-nums">{data?.summary.activeOrders ?? 0}</p></CardContent></Card>
      </div>

      <div className="rounded-xl border border-info-border bg-info-muted px-4 py-3 text-[12px] text-info">
        Saran nama hanya membantu pengisian awal dan tidak pernah dipakai otomatis saat membuat order. Setelah disimpan, sistem selalu memakai pasangan ID yang tetap.
      </div>

      <Card className="overflow-hidden ring-1 ring-border">
        <CardContent className="p-0">
          {loading ? (
            <div className="py-14 text-center text-[13px] text-muted-foreground">Memuat handler dan user Mengantar...</div>
          ) : !data || data.handlers.length === 0 ? (
            <div className="py-14 text-center text-[13px] text-muted-foreground">
              Belum ada handler Scalev. Tarik order sekali agar handler masuk ke daftar mapping.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Handler Scalev</TableHead>
                    <TableHead className="w-[100px] text-right">Order aktif</TableHead>
                    <TableHead className="min-w-[330px]">User Mengantar</TableHead>
                    <TableHead className="w-[120px]">Status</TableHead>
                    <TableHead className="w-[170px] text-right">Aksi</TableHead>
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
                          <div className="flex flex-col">
                            <span className="text-[13px] font-semibold">{handler.scalevHandlerName}</span>
                            <span className="text-[11px] text-muted-foreground">{handler.scalevHandlerEmail ?? "Email Scalev kosong"}</span>
                            <span className="font-mono text-[10px] text-muted-foreground/70">ID {handler.scalevHandlerId}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{handler.activeOrderCount}</TableCell>
                        <TableCell>
                          <Select
                            value={selectedId}
                            onValueChange={(value) => setSelections((previous) => ({ ...previous, [handler.scalevHandlerId]: value ?? "" }))}
                            disabled={saving || savingSuggestions}
                          >
                            <SelectTrigger className="h-auto min-h-9 w-full py-1.5">
                              <SelectValue placeholder="Pilih user Mengantar">
                                {(() => {
                                  const selected = data.assignees.find((assignee) => assignee.id === selectedId);
                                  return selected ? `${selected.name}${selected.email ? ` · ${selected.email}` : ""}` : undefined;
                                })()}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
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
                            <span className="mt-1 block text-[10px] text-info">Saran berdasarkan nama unik — periksa lalu simpan.</span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          {handler.mapping ? <Badge variant="success">Terpetakan</Badge> : <Badge variant="warning">Belum</Badge>}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1.5">
                            {handler.mapping ? (
                              <Button size="sm" variant="ghost" onClick={() => removeMapping(handler)} disabled={saving || savingSuggestions} aria-label={`Hapus mapping ${handler.scalevHandlerName}`}>
                                <Trash2 className="h-4 w-4 text-danger" />
                              </Button>
                            ) : null}
                            <Button size="sm" onClick={() => saveOne(handler)} disabled={!selectedId || unchanged || saving || savingSuggestions}>
                              <Save className="h-4 w-4" /> {saving ? "Menyimpan" : handler.mapping ? "Ubah" : "Simpan"}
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

      <div className="flex justify-end">
        <Link href="/input-mengantar" className={buttonVariants({ variant: "outline" })}>
          <ArrowLeft className="h-4 w-4" /> Kembali ke Input Mengantar
        </Link>
      </div>
    </div>
  );
}

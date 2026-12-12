"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, Package, ScanBarcode } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorToastOptions } from "@/components/ui/sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConsumableUsageLogs, type ConsumableUsageLogRow } from "./consumable-usage-logs";

interface ConsumableItem {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  category: string | null;
  stock: number;
  usedOnDate: number;
}

interface ConsumablesPayload {
  date: string;
  minWriteDate: string;
  maxWriteDate: string;
  warehouseId: string;
  warehouseName: string;
  warehouseScoped: boolean;
  warehouses: { id: string; name: string }[];
  scannedOrdersCount: number;
  items: ConsumableItem[];
  logs: ConsumableUsageLogRow[];
}

interface ShortageInfo {
  sku: string;
  name: string | null;
  required: number;
  available: number;
}

export function ConsumableUsageView() {
  const [data, setData] = useState<ConsumablesPayload | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [date, setDate] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shortages, setShortages] = useState<ShortageInfo[]>([]);

  const loadData = useCallback(async (targetWarehouseId?: string, targetDate?: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (targetWarehouseId) params.set("warehouseId", targetWarehouseId);
      if (targetDate) params.set("date", targetDate);
      const res = await fetch(`/api/packing-scan/consumables?${params}`);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setErrorMsg(json?.error ?? "Gagal memuat data kemasan");
        return;
      }
      setData(json as ConsumablesPayload);
      setWarehouseId(json.warehouseId);
      setDate(json.date);
    } catch {
      setErrorMsg("Server tidak terjangkau. Periksa koneksi lalu muat ulang.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/packing-scan/consumables")
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok || !json) {
          setErrorMsg(json?.error ?? "Gagal memuat data kemasan");
          return;
        }
        setData(json as ConsumablesPayload);
        setWarehouseId(json.warehouseId);
        setDate(json.date);
      })
      .catch(() => {
        if (active) setErrorMsg("Server tidak terjangkau. Periksa koneksi lalu muat ulang.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const totalUsedOnDate = useMemo(
    () => (data?.items ?? []).reduce((sum, item) => sum + item.usedOnDate, 0),
    [data],
  );

  const pendingItems = useMemo(() => {
    if (!data) return [];
    return data.items
      .map((item) => ({
        item,
        qty: Math.max(0, Math.trunc(Number(quantities[item.productId] || 0))),
      }))
      .filter((entry) => entry.qty > 0);
  }, [data, quantities]);

  const totalToSubmit = useMemo(
    () => pendingItems.reduce((sum, entry) => sum + entry.qty, 0),
    [pendingItems],
  );

  const handleQtyChange = (productId: string, raw: string) => {
    const cleaned = raw.replace(/[^\d]/g, "");
    setQuantities((prev) => ({ ...prev, [productId]: cleaned }));
    if (shortages.length > 0) setShortages([]);
  };

  const fillFromScanned = (item: ConsumableItem) => {
    if (!data) return;
    const suggested = item.usedOnDate > 0
      ? Math.max(0, data.scannedOrdersCount - item.usedOnDate)
      : data.scannedOrdersCount;
    setQuantities((prev) => ({ ...prev, [item.productId]: suggested > 0 ? String(suggested) : "" }));
    if (shortages.length > 0) setShortages([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || pendingItems.length === 0 || submitting) return;

    setSubmitting(true);
    setShortages([]);
    try {
      const res = await fetch("/api/packing-scan/consumables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          warehouseId: data.warehouseId,
          date: data.date,
          note: note.trim() || undefined,
          items: pendingItems.map(({ item, qty }) => ({
            productId: item.productId,
            quantity: qty,
          })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (Array.isArray(json?.shortages)) {
          setShortages(json.shortages as ShortageInfo[]);
        }
        toast.error(json?.error ?? "Gagal menyimpan pemakaian kemasan", errorToastOptions);
        return;
      }

      toast.success(`Pemakaian ${json.totalQty} pcs kemasan tercatat (${data.warehouseName})`);
      setQuantities({});
      setNote("");
      await loadData(data.warehouseId, data.date);
    } catch {
      toast.error("Server tidak terjangkau. Periksa koneksi lalu coba lagi.", errorToastOptions);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[20px] font-semibold tracking-tight leading-tight">Pemakaian Kemasan</h1>
        <div className="flex flex-wrap items-center gap-2">
          {data?.warehouseScoped ? (
            <Badge variant="info" className="h-9 px-3 text-[12px] font-medium">
              Gudang {data.warehouseName}
            </Badge>
          ) : (
            <Select
              value={warehouseId}
              onValueChange={(val) => {
                if (!val) return;
                setQuantities({});
                void loadData(val, date);
              }}
              disabled={loading || !data}
            >
              <SelectTrigger aria-label="Pilih gudang" className="h-9 w-[160px] text-[12.5px]">
                <SelectValue placeholder="Pilih gudang">
                  {(v: string | null) => data?.warehouses.find((w) => w.id === v)?.name ?? "Gudang"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(data?.warehouses ?? []).map((w) => (
                  <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Input
            type="date"
            aria-label="Tanggal pemakaian"
            value={date}
            min={data?.minWriteDate}
            max={data?.maxWriteDate}
            onChange={(e) => {
              const nextDate = e.target.value;
              setDate(nextDate);
              if (nextDate) void loadData(warehouseId, nextDate);
            }}
            className="h-9 w-[150px] text-[12.5px] font-mono"
            disabled={loading || !data}
          />
        </div>
      </div>

      {errorMsg && (
        <Card className="rounded-2xl border-danger-border bg-danger-muted/40">
          <CardContent className="py-3 px-4 flex items-center justify-between gap-3">
            <span className="text-[13px] text-danger">{errorMsg}</span>
            <Button size="sm" variant="outline" onClick={() => void loadData(warehouseId, date)}>
              Muat ulang
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-3 gap-2.5">
        <Card className="rounded-2xl border border-border shadow-sm">
          <CardContent className="py-2.5 px-3.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Resi Ter-scan</p>
              <p className="text-[20px] font-semibold font-mono tabular-nums leading-tight">
                {(data?.scannedOrdersCount ?? 0).toLocaleString("id-ID")}
              </p>
            </div>
            <ScanBarcode className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
          </CardContent>
        </Card>
        <Card className="rounded-2xl border border-border shadow-sm">
          <CardContent className="py-2.5 px-3.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Sudah Diinput</p>
              <p className="text-[20px] font-semibold font-mono tabular-nums leading-tight">
                {totalUsedOnDate.toLocaleString("id-ID")}
              </p>
            </div>
            <CheckCircle2 className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
          </CardContent>
        </Card>
        <Card className="rounded-2xl border border-border shadow-sm">
          <CardContent className="py-2.5 px-3.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-muted-foreground">Akan Disimpan</p>
              <p className="text-[20px] font-semibold font-mono tabular-nums leading-tight">
                {totalToSubmit.toLocaleString("id-ID")}
              </p>
            </div>
            <Package className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
          </CardContent>
        </Card>
      </div>

      {shortages.length > 0 && (
        <div className="rounded-xl border border-danger-border bg-danger-muted px-3.5 py-2.5 text-[12px] text-danger space-y-1">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Stok gudang kurang untuk beberapa kemasan:
          </div>
          <ul className="list-disc pl-5 font-mono text-[11.5px]">
            {shortages.map((s) => (
              <li key={s.sku}>
                {s.sku} ({s.name ?? "-"}) — butuh {s.required}, tersedia {s.available}
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <Card className="rounded-2xl border border-border shadow-sm overflow-hidden py-0 gap-0">
          <CardContent className="p-0 overflow-x-auto">
            <Table className="[&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2 [&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>SKU</TableHead>
                  <TableHead>Nama Kemasan</TableHead>
                  <TableHead className="text-right">Stok Gudang</TableHead>
                  <TableHead className="text-right">Sudah Diinput</TableHead>
                  <TableHead className="text-right w-[220px]">Pakai Hari Ini</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !data ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-[12px] text-muted-foreground">
                      Memuat daftar kemasan...
                    </TableCell>
                  </TableRow>
                ) : !data || data.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-[12px] text-muted-foreground space-y-2">
                      <p>Belum ada SKU yang ditandai sebagai bahan kemasan.</p>
                      {!data?.warehouseScoped && (
                        <Link href="/products" className="text-primary underline underline-offset-4">
                          Atur di Master Produk
                        </Link>
                      )}
                    </TableCell>
                  </TableRow>
                ) : (
                  data.items.map((item) => {
                    const value = quantities[item.productId] ?? "";
                    const fillLabel = item.usedOnDate > 0 ? "= Sisa resi" : "= Resi";
                    return (
                      <TableRow key={item.productId}>
                        <TableCell className="font-mono text-[11.5px] text-primary whitespace-nowrap">
                          {item.sku}
                        </TableCell>
                        <TableCell className="text-[12.5px] font-medium">
                          {item.name}
                          <span className="ml-1.5 text-[11px] text-muted-foreground">({item.unit})</span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-[12.5px] tabular-nums">
                          <span className={item.stock <= 0 ? "text-danger font-semibold" : "font-semibold"}>
                            {item.stock.toLocaleString("id-ID")}
                          </span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-[12.5px] text-muted-foreground tabular-nums">
                          {item.usedOnDate.toLocaleString("id-ID")}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-9 px-2 text-[11px]"
                              onClick={() => fillFromScanned(item)}
                              disabled={data.scannedOrdersCount <= 0 || submitting}
                            >
                              {fillLabel}
                            </Button>
                            <Input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              aria-label={`Jumlah pakai ${item.sku}`}
                              placeholder="0"
                              value={value}
                              onChange={(e) => handleQtyChange(item.productId, e.target.value)}
                              className="h-9 w-24 text-right font-mono tabular-nums"
                              disabled={submitting}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {data && data.items.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between">
            <Input
              aria-label="Catatan pemakaian kemasan"
              placeholder="Catatan opsional (mis. 3 kardus penyok saat lipat)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              className="h-10 sm:max-w-md text-[13px]"
              disabled={submitting}
            />
            <Button
              type="submit"
              className="h-10 min-h-11 sm:min-h-0 px-5"
              disabled={totalToSubmit === 0 || submitting}
            >
              {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {submitting ? "Menyimpan..." : "Simpan Pemakaian"}
            </Button>
          </div>
        )}
      </form>

      <ConsumableUsageLogs logs={data?.logs ?? []} />
    </div>
  );
}

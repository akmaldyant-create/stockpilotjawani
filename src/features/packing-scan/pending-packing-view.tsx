"use client";

import { useRef } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { FilterEmptyState, NextStepEmptyState } from "@/components/list-empty-state";
import { ChevronLeft, ChevronRight, ScanBarcode, Trash2 } from "lucide-react";
import { channelBadgeClass } from "./scan-feedback-card";

export interface PendingPackingOrder {
  id: string;
  resi: string;
  channel: string;
  orderDate: string;
  rawItemName: string | null;
  warehouse: { name: string } | null;
  items: { quantity: number; product: { id: string; sku: string; name: string } }[];
}

const CHANNEL_LABELS: Record<string, string> = {
  all: "Semua channel",
  mengantar: "Mengantar",
  shopee: "Shopee",
  tiktok: "TikTok",
  scalev: "Scalev",
};

function DeleteResiButton({ resi, onConfirm }: { resi: string; onConfirm: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0 text-danger hover:text-danger hover:bg-danger-muted"
            aria-label={`Hapus resi ${resi}`}
            title="Hapus resi"
          />
        }
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </AlertDialogTrigger>
      <AlertDialogContent initialFocus={() => cancelRef.current}>
        <AlertDialogHeader>
          <AlertDialogTitle>Hapus resi {resi}?</AlertDialogTitle>
          <AlertDialogDescription>Resi ini dihapus permanen dari antrian.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef}>Batal</AlertDialogCancel>
          <AlertDialogAction
            className="bg-danger-solid text-white hover:bg-danger-solid/85"
            onClick={onConfirm}
          >
            Hapus resi
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function PackingMessageRow({ className, colSpan = 6, children }: { className: string; colSpan?: number; children: React.ReactNode }) {
  return (
    <>
      <TableRow className="md:hidden">
        <TableCell colSpan={colSpan === 6 ? 3 : 2} className={className}>{children}</TableCell>
      </TableRow>
      <TableRow className="hidden md:table-row">
        <TableCell colSpan={colSpan} className={className}>{children}</TableCell>
      </TableRow>
    </>
  );
}

interface PendingPackingViewProps {
  orders: PendingPackingOrder[];
  total: number;
  page: number;
  totalPages: number;
  loading: boolean;
  error: boolean;
  search: string;
  warehouse: string;
  channel: string;
  dateFrom: string;
  dateTo: string;
  warehouses: { id: string; name: string }[];
  canUpload: boolean;
  canDelete?: boolean;
  canOpenProduct?: boolean;
  onBack: () => void;
  onRetry: () => void;
  onSearchChange: (v: string) => void;
  onWarehouseChange: (v: string) => void;
  onChannelChange: (v: string) => void;
  onDateFromChange: (v: string) => void;
  onDateToChange: (v: string) => void;
  onPageChange: (p: number) => void;
  onClearFilters: () => void;
  onDeleteOrder: (id: string, resi: string) => void;
}

export function PendingPackingView({
  orders, total, page, totalPages, loading, error,
  search, warehouse, channel, dateFrom, dateTo, warehouses,
  canUpload, canDelete = false, canOpenProduct = false,
  onBack, onRetry, onSearchChange, onWarehouseChange, onChannelChange, onDateFromChange, onDateToChange, onPageChange,
  onClearFilters, onDeleteOrder,
}: PendingPackingViewProps) {
  const filtered = Boolean(
    search.trim() ||
    (warehouse && warehouse !== "all") ||
    (channel && channel !== "all") ||
    dateFrom ||
    dateTo
  );

  return (
    <div className="min-w-0 max-w-full space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Antrian Packing</h1>
          {error ? (
            <div className="mt-1 flex flex-wrap items-center gap-2" role="alert">
              <p className="text-[12px] text-danger">Antrian belum bisa dimuat. Periksa koneksi lalu tekan Coba lagi.</p>
              <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" onClick={onRetry}>
                Coba lagi
              </Button>
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground tabular-nums">{total} order menunggu scan</p>
          )}
        </div>
        <Button variant="outline" size="sm" className="h-8 px-2.5 text-[11px]" onClick={onBack}>
          <ScanBarcode className="mr-1 h-3.5 w-3.5" />
          Kembali ke Scan
        </Button>
      </div>

      <div className="flex min-w-0 max-w-full flex-wrap gap-2">
        <Input
          aria-label="Cari resi"
          placeholder="Cari resi…"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="characters"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className="h-8 flex-1 min-w-[140px] max-w-sm text-base md:text-[12px]"
        />
        <Select value={channel} onValueChange={(v) => onChannelChange(v ?? "")}>
          <SelectTrigger className="w-[120px] h-8 text-base md:text-[12px]">
            <SelectValue placeholder="Channel">
              {(v: string | null) => CHANNEL_LABELS[v ?? ""] ?? "Channel"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua channel</SelectItem>
            <SelectItem value="mengantar">Mengantar</SelectItem>
            <SelectItem value="shopee">Shopee</SelectItem>
            <SelectItem value="tiktok">TikTok</SelectItem>
            <SelectItem value="scalev">Scalev</SelectItem>
          </SelectContent>
        </Select>
        <Select value={warehouse} onValueChange={(v) => onWarehouseChange(v ?? "")}>
          <SelectTrigger className="h-8 max-w-full shrink-0 text-base md:text-[12px]">
            <SelectValue placeholder="Gudang">
              {(v: string | null) =>
                !v || v === "all" ? "Semua gudang" : warehouses.find((w) => w.id === v)?.name ?? "Gudang"
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua gudang</SelectItem>
            {warehouses.map((wh) => (
              <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          type="date"
          aria-label="Dari tanggal"
          value={dateFrom}
          onChange={(e) => onDateFromChange(e.target.value)}
          className="h-8 w-[130px] max-w-full rounded-lg md:text-[12px]"
        />
        <Input
          type="date"
          aria-label="Sampai tanggal"
          value={dateTo}
          onChange={(e) => onDateToChange(e.target.value)}
          className="h-8 w-[130px] max-w-full rounded-lg md:text-[12px]"
        />
      </div>

      <Card aria-busy={loading || undefined} className="min-w-0 overflow-hidden rounded-xl border border-border/60 py-0">
        <CardContent className="min-w-0 p-0">
          <Table className="w-full min-w-full max-md:table-fixed [&_th]:h-auto [&_th]:min-h-8 [&_th]:px-2 [&_th]:py-1.5 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="bg-muted hover:bg-muted">
                <TableHead>Resi</TableHead>
                <TableHead className="hidden md:table-cell">Channel</TableHead>
                <TableHead className="hidden md:table-cell">Gudang</TableHead>
                <TableHead>Produk</TableHead>
                <TableHead className="hidden md:table-cell">Tanggal</TableHead>
                {canDelete && <TableHead className="w-[40px]"></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <PackingMessageRow colSpan={canDelete ? 6 : 5} className="text-center py-6 text-[12px] text-muted-foreground">Memuat…</PackingMessageRow>
              ) : error ? (
                <PackingMessageRow colSpan={canDelete ? 6 : 5} className="text-center py-6 text-[12px] text-danger">
                  Antrian belum bisa dimuat. Periksa koneksi lalu tekan Coba lagi.
                </PackingMessageRow>
              ) : orders.length === 0 ? (
                <PackingMessageRow colSpan={canDelete ? 6 : 5} className="py-8 text-center">
                  {filtered ? (
                    <FilterEmptyState noun="order" query={search.trim()} onClear={onClearFilters} />
                  ) : (
                    <NextStepEmptyState
                      lead="Belum ada order pending."
                      action={
                        canUpload
                          ? "Tunggu sinkronisasi Mengantar atau upload pesanan Shopee."
                          : "Tunggu sinkronisasi Mengantar atau upload pesanan Shopee."
                      }
                      href={canUpload ? "/upload" : undefined}
                    />
                  )}
                </PackingMessageRow>
              ) : orders.map((order) => (
                <TableRow key={order.id}>
                  <TableCell className="whitespace-normal break-words font-mono text-[11px] md:whitespace-nowrap">
                    <div>{order.resi}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-sans md:hidden">
                      <Badge className={`${channelBadgeClass(order.channel)} px-1.5 py-0 h-4 text-[10px]`}>{order.channel}</Badge>
                      <span className="text-[10px] text-muted-foreground">{order.warehouse?.name ?? "Ditentukan saat scan"}</span>
                      <span className="text-[10px] tabular-nums text-muted-foreground">
                        {new Date(order.orderDate).toLocaleDateString("id")}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <Badge className={`${channelBadgeClass(order.channel)} text-[10px] px-1.5 py-0 h-4`}>{order.channel}</Badge>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-[12px]">{order.warehouse?.name ?? "Ditentukan saat scan"}</TableCell>
                  <TableCell className="whitespace-normal break-words text-[11px] md:whitespace-nowrap">
                    {order.items.map((i, idx) => (
                      <span key={`${order.id}-${i.product.id}`}>
                        {idx > 0 && ", "}
                        {canOpenProduct ? (
                          <Link href={`/products/${i.product.id}`} className="font-mono text-primary hover:underline">
                            {i.product.sku}
                          </Link>
                        ) : (
                          <span className="font-mono text-primary">{i.product.sku}</span>
                        )}
                        {` (${i.quantity})`}
                      </span>
                    ))}
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-muted-foreground text-[11px] tabular-nums">
                    {new Date(order.orderDate).toLocaleDateString("id")}
                  </TableCell>
                  {canDelete && (
                    <TableCell>
                      <DeleteResiButton
                        resi={order.resi}
                        onConfirm={() => onDeleteOrder(order.id, order.resi)}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-1.5">
          <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Halaman sebelumnya" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="text-[11px] text-muted-foreground tabular-nums">{page} / {totalPages}</span>
          <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Halaman berikutnya" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}

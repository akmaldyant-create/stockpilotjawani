"use client";

import { Search, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  SHOPEE_KILAT_AGING_CRITICAL_DAYS,
  SHOPEE_KILAT_AGING_WARNING_DAYS,
} from "@/lib/shopee-kilat";

export interface KilatParcelRow {
  id: string;
  resi: string;
  reservationNo: string | null;
  skuInduk: string;
  namaVariasi: string;
  status: string;
  shopeeOrderNo: string | null;
  fromWarehouse: string | null;
  returnWarehouse: string | null;
  packedByName: string | null;
  sentAt: string | null;
  soldAt: string | null;
  returnedAt: string | null;
  ageDays: number | null;
  items: { sku: string; name: string; quantity: number }[];
}

const STATUS_TABS = [
  { key: "PENDING_SEND", label: "Antrian Kirim" },
  { key: "IN_CONSIGNMENT", label: "Di Shopee Kilat" },
  { key: "SOLD", label: "Terjual" },
  { key: "RETURNED", label: "Retur" },
] as const;

const STATUS_LABEL: Record<string, string> = {
  PENDING_SEND: "Menunggu Scan Kirim",
  IN_CONSIGNMENT: "Di Hub Shopee Kilat",
  SOLD: "Terjual",
  RETURNED_UNSOLD: "Retur Tak Laku → Depok",
  RETURNED_RTS: "Retur RTS → Depok",
};

export function ShopeeKilatParcelList({
  statusTab,
  onStatusTabChange,
  search,
  onSearchChange,
  loading,
  parcels,
  onRefresh,
}: {
  statusTab: string;
  onStatusTabChange: (tab: string) => void;
  search: string;
  onSearchChange: (val: string) => void;
  loading: boolean;
  parcels: KilatParcelRow[];
  onRefresh: () => void;
}) {
  return (
    <div className="space-y-2.5 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 flex-wrap">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => onStatusTabChange(t.key)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                statusTab === t.key
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
            <Input
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Cari resi / SKU..."
              className="h-8 w-44 pl-8 text-xs"
            />
          </div>
          <Button type="button" variant="outline" size="sm" className="h-8 w-8 p-0" onClick={onRefresh}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      <Card className="rounded-xl border border-border/60">
        <CardContent className="p-0">
          {loading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">Memuat daftar resi...</div>
          ) : parcels.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">Belum ada resi di status ini.</div>
          ) : (
            <div className="divide-y divide-border/50">
              {parcels.map((p) => (
                <div key={p.id} className="p-3 flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-semibold text-foreground">{p.resi}</span>
                      <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
                        {STATUS_LABEL[p.status] ?? p.status}
                      </Badge>
                      {p.ageDays !== null && (
                        <Badge
                          variant={
                            p.ageDays >= SHOPEE_KILAT_AGING_CRITICAL_DAYS
                              ? "danger"
                              : p.ageDays >= SHOPEE_KILAT_AGING_WARNING_DAYS
                                ? "warning"
                                : "outline"
                          }
                          className="text-[10px] h-4 px-1.5 tabular-nums"
                        >
                          {p.ageDays} hari
                        </Badge>
                      )}
                    </div>
                    <p className="text-muted-foreground truncate">
                      {p.items.map((i) => `${i.sku} ×${i.quantity}`).join(", ") || `${p.skuInduk} — ${p.namaVariasi}`}
                    </p>
                  </div>
                  <div className="text-right text-[11px] text-muted-foreground shrink-0">
                    {p.fromWarehouse && <p>Dari {p.fromWarehouse}</p>}
                    {p.shopeeOrderNo && <p className="font-mono">Order: {p.shopeeOrderNo}</p>}
                    {p.returnWarehouse && <p>Retur → {p.returnWarehouse}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

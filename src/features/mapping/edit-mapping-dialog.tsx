"use client";

import { useEffect, useState } from "react";
import { Check, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useDebounce } from "@/hooks/use-debounce";
import type { EditTarget } from "./use-mapping-actions";
import type { ProductLite, ShopeeStagedProduct, WarehouseOption } from "./types";

interface EditMappingDialogProps {
  target: EditTarget;
  warehouses: WarehouseOption[];
  saving: boolean;
  onClose: () => void;
  onSave: (target: EditTarget, items: ShopeeStagedProduct[]) => void;
}

export function EditMappingDialog({
  target,
  warehouses,
  saving,
  onClose,
  onSave,
}: EditMappingDialogProps) {
  const [draft, setDraft] = useState<ShopeeStagedProduct[]>(target.items);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProductLite[]>([]);
  const debouncedQuery = useDebounce(query, 250);

  const isGudang = target.channel === "gudang";
  const isShopee = target.channel === "shopee";
  const titleLabel = isGudang
    ? target.gudangSku
    : isShopee
      ? `${target.skuInduk}${target.namaVariasi ? ` — ${target.namaVariasi}` : ""}`
      : target.itemName;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ limit: "20" });
    if (debouncedQuery.trim()) params.set("search", debouncedQuery.trim());
    fetch(`/api/products/lite?${params}`, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        const payload = await res.json();
        if (res.ok && Array.isArray(payload.data)) setResults(payload.data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [debouncedQuery]);

  function addProduct(p: ProductLite) {
    if (isGudang) {
      setDraft([{ productId: p.id, sku: p.sku, name: p.name, qtyPerOrder: 1, warehouseId: null, warehouseName: null }]);
      setQuery("");
      return;
    }
    setDraft((prev) => {
      if (prev.some((i) => i.productId === p.id)) return prev;
      return [...prev, { productId: p.id, sku: p.sku, name: p.name, qtyPerOrder: 1, warehouseId: null, warehouseName: null }];
    });
    setQuery("");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold">Edit Mapping</h3>
            <p className="mt-0.5 break-words text-sm text-muted-foreground">{titleLabel}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Tutup dialog">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{isGudang ? "Pilih SKU Stokin Pengganti" : "Tambah / Cari Produk Stokin"}</Label>
            <Input
              placeholder="Ketik SKU atau nama produk..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {results.length > 0 && (
              <div className="max-h-40 overflow-auto rounded-lg border border-border bg-background">
                {results.map((p) => {
                  const selected = draft.some((d) => d.productId === p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addProduct(p)}
                      disabled={!isGudang && selected}
                      className={`flex w-full items-center gap-2 border-b border-border/40 px-3 py-2 text-left text-sm last:border-0 hover:bg-muted/60 ${!isGudang && selected ? "opacity-40" : ""}`}
                    >
                      <span className="shrink-0 font-mono text-xs text-primary">{p.sku}</span>
                      <span className="truncate text-muted-foreground">{p.name}</span>
                      {selected && <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-success" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label>Produk Terhubung ({draft.length})</Label>
            <div className="max-h-56 space-y-2 overflow-auto">
              {draft.map((item) => (
                <div
                  key={item.productId}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-medium text-primary">{item.sku}</span>
                    <p className="truncate text-muted-foreground">{item.name}</p>
                  </div>
                  {isShopee && (
                    <Select
                      value={item.warehouseId ?? "__scan__"}
                      onValueChange={(v) => {
                        const warehouseId = v && v !== "__scan__" ? v : null;
                        const warehouseName = warehouseId
                          ? (warehouses.find((w) => w.id === warehouseId)?.name ?? null)
                          : null;
                        setDraft((prev) =>
                          prev.map((d) =>
                            d.productId === item.productId ? { ...d, warehouseId, warehouseName } : d,
                          ),
                        );
                      }}
                    >
                      <SelectTrigger className="h-8 w-28 text-xs">
                        <SelectValue placeholder="Saat scan">
                          {item.warehouseName ?? "Saat scan"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__scan__">Saat scan</SelectItem>
                        {warehouses.map((w) => (
                          <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {!isGudang && (
                    <Input
                      type="number"
                      min={1}
                      value={item.qtyPerOrder}
                      onChange={(e) => {
                        const nextQty = Math.max(1, parseInt(e.target.value, 10) || 1);
                        setDraft((prev) =>
                          prev.map((d) =>
                            d.productId === item.productId ? { ...d, qtyPerOrder: nextQty } : d,
                          ),
                        );
                      }}
                      className="h-8 w-16 text-center font-mono text-xs"
                      aria-label={`Qty untuk ${item.sku}`}
                    />
                  )}
                  {!isGudang && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={draft.length <= 1}
                      onClick={() => setDraft((prev) => prev.filter((d) => d.productId !== item.productId))}
                      className="h-8 px-2 text-danger hover:text-danger disabled:opacity-30"
                      title={draft.length <= 1 ? "Minimal 1 produk" : "Hapus produk dari mapping"}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose} disabled={saving}>
              Batal
            </Button>
            <Button onClick={() => onSave(target, draft)} disabled={saving || draft.length === 0}>
              {saving ? "Menyimpan..." : "Simpan Perubahan"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

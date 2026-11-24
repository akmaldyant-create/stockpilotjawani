"use client";

import { useEffect, useState } from "react";
import { Check, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useDebounce } from "@/hooks/use-debounce";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProductLite, StagedProduct } from "./types";

interface BulkAddSkuDialogProps {
  itemNames: string[];
  staged: StagedProduct[];
  saving: boolean;
  onStageProduct: (product: ProductLite) => void;
  onUnstageProduct: (productId: string) => void;
  onUpdateQty: (productId: string, qty: number) => void;
  onClose: () => void;
  onRequestSave: () => void;
}

export function BulkAddSkuDialog({
  itemNames,
  staged,
  saving,
  onStageProduct,
  onUnstageProduct,
  onUpdateQty,
  onClose,
  onRequestSave,
}: BulkAddSkuDialogProps) {
  const [search, setSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [products, setProducts] = useState<ProductLite[]>([]);
  const debouncedSearch = useDebounce(search, 250);

  useEffect(() => {
    if (!dropdownOpen) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ limit: "20" });
    if (debouncedSearch.trim()) query.set("search", debouncedSearch.trim());
    fetch(`/api/products/lite?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "Gagal mencari produk");
        setProducts(Array.isArray(payload.data) ? payload.data : []);
      })
      .catch((error) => {
        if (error instanceof Error && error.name !== "AbortError") toast.error(error.message);
      });
    return () => controller.abort();
  }, [dropdownOpen, debouncedSearch]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-2xl mx-4 p-6 max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold mb-1">Tambah SKU ke {itemNames.length} item terpilih</h3>
        <p className="text-sm text-muted-foreground mb-4">
          SKU yang ditambah akan di-append ke setiap item — mapping existing tetap aman.
        </p>

        <div className="space-y-1.5 mb-4">
          <Label className="text-xs">Item terpilih</Label>
          <div className="flex flex-wrap gap-1 max-h-24 overflow-auto rounded-md border border-border/40 bg-muted/20 p-2">
            {itemNames.map((name) => (
              <Badge key={name} variant="secondary" className="text-[11px] font-normal">{name}</Badge>
            ))}
          </div>
        </div>

        <div className="space-y-1.5 mb-4">
          <Label className="text-xs">Pilih produk untuk ditambahkan</Label>
          <div className="relative">
            <Input
              placeholder="Ketik SKU atau nama produk..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setDropdownOpen(true); }}
              onFocus={() => setDropdownOpen(true)}
              onBlur={() => setTimeout(() => setDropdownOpen(false), 200)}
              className="h-9 text-sm"
            />
            {dropdownOpen && (
              <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-56 overflow-auto">
                {products.length === 0 ? (
                  <div className="p-3 text-sm text-muted-foreground">Tidak ditemukan</div>
                ) : products.map((p) => {
                  const alreadyStaged = staged.some((s) => s.productId === p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/30 last:border-0 ${alreadyStaged ? "opacity-40" : ""}`}
                      onClick={() => {
                        if (!alreadyStaged) {
                          onStageProduct(p);
                          setSearch("");
                          setDropdownOpen(false);
                        }
                      }}
                      disabled={alreadyStaged}
                    >
                      <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                      <span className="truncate text-muted-foreground">{p.name}</span>
                      {alreadyStaged && <Check className="h-3 w-3 text-success ml-auto shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1.5 mb-4">
          <Label className="text-xs">SKU yang akan ditambahkan ({staged.length})</Label>
          {staged.length === 0 ? (
            <div className="rounded-md border border-dashed border-border/40 py-4 text-center text-xs text-muted-foreground">
              Belum ada SKU dipilih
            </div>
          ) : (
            <div className="space-y-1.5">
              {staged.map((s) => (
                <div key={s.productId} className="flex items-center gap-2 rounded-md border border-warning-border bg-warning-muted px-2 py-1.5">
                  <span className="font-mono text-xs text-primary shrink-0">{s.sku}</span>
                  <span className="text-xs text-muted-foreground truncate flex-1">{s.name}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <Label className="text-[11px] text-muted-foreground">Qty</Label>
                    <Input
                      type="number"
                      min={1}
                      value={s.qtyPerOrder}
                      onChange={(e) => onUpdateQty(s.productId, parseInt(e.target.value) || 1)}
                      className="h-7 w-14 text-xs text-center"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => onUnstageProduct(s.productId)}
                    className="text-danger/70 hover:text-danger shrink-0"
                    aria-label="Hapus"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {staged.length > 0 && itemNames.length > 0 && (
          <p className="text-xs text-muted-foreground mb-3">
            Total: {staged.length} SKU × {itemNames.length} item ={" "}
            <span className="font-medium text-foreground">{staged.length * itemNames.length} mapping</span> akan diproses.
          </p>
        )}

        <div className="flex items-center gap-2">
          <Button
            onClick={onRequestSave}
            disabled={saving || staged.length === 0}
            className="flex-1"
          >
            {saving ? "Menyimpan..." : <><Check className="mr-1 h-4 w-4" />Simpan</>}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={saving}>Batal</Button>
        </div>
      </div>
    </div>
  );
}

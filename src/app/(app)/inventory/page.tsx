"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Search, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { useDebounce } from "@/hooks/use-debounce";
import { toast } from "sonner";

interface InventoryItem {
  id: string;
  quantity: number;
  product: {
    id: string;
    sku: string;
    name: string;
    category: string | null;
    unit: string;
  };
  warehouse: {
    id: string;
    name: string;
  };
}

type SortKey = "sku" | "name" | "warehouse" | "category" | "quantity" | "status";
type SortDir = "asc" | "desc";

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="h-3 w-3 ml-1 opacity-30" />;
  return dir === "asc"
    ? <ArrowUp className="h-3 w-3 ml-1 text-primary" />
    : <ArrowDown className="h-3 w-3 ml-1 text-primary" />;
}

function getStatusOrder(qty: number) {
  if (qty === 0) return 0;
  if (qty < 10) return 1;
  return 2;
}

export default function InventoryPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [warehouseId, setWarehouseId] = useState(searchParams.get("wh") ?? "");
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>((searchParams.get("sk") as SortKey) ?? "quantity");
  const [sortDir, setSortDir] = useState<SortDir>((searchParams.get("sd") as SortDir) ?? "desc");
  const debouncedSearch = useDebounce(search);
  // Stock gate (hard lock packing saat stok kurang) — toggle runtime, null = belum kebaca.
  const [gateOn, setGateOn] = useState<boolean | null>(null);
  const [gateEnvKill, setGateEnvKill] = useState(false);
  const [gatePending, setGatePending] = useState(false);

  useEffect(() => {
    fetch("/api/inventory/stock-gate")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) { setGateOn(d.on); setGateEnvKill(d.envKill); }
      })
      .catch(() => {});
  }, []);

  const toggleGate = async () => {
    if (gateOn === null || gatePending || gateEnvKill) return;
    const next = !gateOn;
    setGatePending(true);
    setGateOn(next); // optimistic
    try {
      const res = await fetch("/api/inventory/stock-gate", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      if (!res.ok) {
        setGateOn(!next); // revert
        toast.error(res.status === 403 ? "Hanya OWNER yang bisa ubah gate" : "Gagal ubah gate stok");
      } else {
        toast.success(next ? "Gate stok dinyalakan" : "Gate stok dimatikan");
      }
    } catch {
      setGateOn(!next);
      toast.error("Gagal ubah gate stok");
    } finally {
      setGatePending(false);
    }
  };

  // Sync filters to URL params
  useEffect(() => {
    const params = new URLSearchParams();
    if (warehouseId) params.set("wh", warehouseId);
    if (search) params.set("q", search);
    if (sortKey !== "quantity") params.set("sk", sortKey);
    if (sortDir !== "desc") params.set("sd", sortDir);
    const url = params.toString() ? `?${params}` : "/inventory";
    router.replace(url, { scroll: false });
  }, [warehouseId, search, sortKey, sortDir, router]);

  const fetchInventory = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (warehouseId) params.set("warehouseId", warehouseId);
    if (debouncedSearch) params.set("search", debouncedSearch);

    const res = await fetch(`/api/inventory?${params}`);
    const data = await res.json();
    setItems(Array.isArray(data) ? data : []);
    setLoading(false);
  }, [warehouseId, debouncedSearch]);

  useEffect(() => { fetchInventory(); }, [fetchInventory]);
  useEffect(() => {
    fetch("/api/warehouses").then((r) => r.json()).then(setWarehouses).catch(() => {});
  }, []);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  const sorted = useMemo(() => {
    const arr = [...items];
    arr.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "sku": cmp = a.product.sku.localeCompare(b.product.sku); break;
        case "name": cmp = a.product.name.localeCompare(b.product.name); break;
        case "warehouse": cmp = a.warehouse.name.localeCompare(b.warehouse.name); break;
        case "category": cmp = (a.product.category ?? "").localeCompare(b.product.category ?? ""); break;
        case "quantity": cmp = a.quantity - b.quantity; break;
        case "status": cmp = getStatusOrder(a.quantity) - getStatusOrder(b.quantity); break;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [items, sortKey, sortDir]);

  const negativeCount = items.filter(i => i.quantity < 0).length;

  const columns: { key: SortKey; label: string; align: string }[] = [
    { key: "sku", label: "SKU", align: "text-left" },
    { key: "name", label: "Nama Produk", align: "text-left" },
    { key: "warehouse", label: "Gudang", align: "text-left" },
    { key: "category", label: "Kategori", align: "text-left" },
    { key: "quantity", label: "Stok", align: "text-right" },
    { key: "status", label: "Status", align: "text-left" },
  ];

  return (
    <div className="flex flex-col gap-3 md:h-full md:overflow-hidden">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">Stok Inventory</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5">Stok per gudang</p>
        </div>
        <div
          className="flex items-center gap-2"
          title={gateEnvKill ? "Dimatikan paksa via env STOCK_GATE" : "Blokir packing kalau stok tidak cukup"}
        >
          <span className="text-[12px] text-muted-foreground">Gate Stok</span>
          <button
            type="button"
            role="switch"
            aria-checked={gateOn ?? false}
            onClick={toggleGate}
            disabled={gateOn === null || gatePending || gateEnvKill}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-50 ${
              gateOn ? "bg-primary" : "bg-neutral-border"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-card shadow transition-transform ${
                gateOn ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[140px] max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <Input
            placeholder="Cari SKU atau nama..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-7 h-8 text-[12px] rounded-lg"
          />
        </div>
        <select className="h-8 rounded-lg border border-input bg-background px-2 text-[12px]" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
          <option value="all">Semua gudang</option>
          {warehouses.map((wh) => <option key={wh.id} value={wh.id}>{wh.name}</option>)}
        </select>
        <span className="text-[11px] text-muted-foreground tabular-nums">{items.length} produk</span>
      </div>

      {negativeCount > 0 && (
        <div className="bg-danger-muted border border-danger-border rounded-2xl px-3 py-2.5 flex flex-col gap-0.5">
          <span className="text-danger text-[12px] font-medium">⚠ {negativeCount} produk memiliki stok minus</span>
          <span className="text-[11px] text-danger">Lakukan SO atau upload stok gudang terbaru untuk koreksi.</span>
        </div>
      )}

      <Card className="rounded-2xl border border-border/60 flex flex-col flex-1 min-h-0 overflow-hidden py-0">
        <CardContent className="p-0 flex-1 overflow-auto">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {columns.map((col) => (
                  <TableHead
                    key={col.key}
                    className={`sticky top-0 z-10 bg-muted border-b cursor-pointer select-none hover:bg-muted/50 ${col.align}`}
                    onClick={() => toggleSort(col.key)}
                  >
                    <span className="inline-flex items-center text-[10px] font-bold uppercase tracking-wider">
                      {col.label}
                      <SortIcon active={sortKey === col.key} dir={sortDir} />
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-[12px] text-muted-foreground">
                    Memuat data...
                  </TableCell>
                </TableRow>
              ) : sorted.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-[12px] text-muted-foreground">
                    Tidak ada data
                  </TableCell>
                </TableRow>
              ) : (
                sorted.map((item) => (
                  <TableRow
                    key={item.id}
                    className={`cursor-pointer hover:bg-muted/30 ${item.quantity < 0 ? "bg-danger-muted/50" : ""}`}
                    onClick={() => router.push(`/products/${item.product.id}`)}
                  >
                    <TableCell className="font-mono text-[11px] text-primary">
                      {item.product.sku}
                    </TableCell>
                    <TableCell className="font-medium text-[12px] max-w-[220px] truncate">
                      {item.product.name}
                    </TableCell>
                    <TableCell className="text-[12px]">{item.warehouse.name}</TableCell>
                    <TableCell>
                      {item.product.category && (
                        <Badge variant="secondary" className="font-normal text-[10px] px-1.5 py-0 h-4">{item.product.category}</Badge>
                      )}
                    </TableCell>
                    <TableCell className={`text-right text-[12px] font-semibold tabular-nums ${item.quantity < 0 ? "text-danger" : ""}`}>
                      {item.quantity.toLocaleString()}
                    </TableCell>
                    <TableCell>
                      {item.quantity < 0 ? (
                        <Badge className="bg-danger-solid text-white hover:bg-danger-solid text-[10px] px-1.5 py-0 h-4">Minus</Badge>
                      ) : item.quantity === 0 ? (
                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-4">Habis</Badge>
                      ) : item.quantity < 10 ? (
                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-4">Rendah</Badge>
                      ) : (
                        <Badge className="bg-primary/10 text-primary hover:bg-primary/10 border-primary/20 text-[10px] px-1.5 py-0 h-4">Tersedia</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

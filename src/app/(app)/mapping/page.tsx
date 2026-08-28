"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import {
  Link2,
  Search,
  Trash2,
  Upload,
  Check,
  X,
  Plus,
  Pencil,
  FileSpreadsheet,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { parseFile } from "@/lib/import-parser";

const CATEGORIES = [
  { label: "FASHION", code: "FSN" },
  { label: "KACAMATA", code: "KCM" },
  { label: "PERLENGKAPAN RT", code: "RMT" },
  { label: "AKSESORIS HP", code: "AKH" },
  { label: "KECANTIKAN", code: "KCN" },
  { label: "KESEHATAN", code: "KSH" },
  { label: "ELEKTRONIK", code: "ELT" },
  { label: "PERTANIAN", code: "PRT" },
  { label: "OTOMOTIF", code: "OTM" },
  { label: "OLAHRAGA", code: "OLG" },
  { label: "MAKANAN MINUMAN", code: "MAM" },
] as const;

interface Mapping {
  id: string;
  itemName: string;
  productId: string;
  qtyPerOrder: number;
  product: { sku: string; name: string };
}

interface Product {
  id: string;
  sku: string;
  name: string;
}

export default function MappingPage() {
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [unmatchedItems, setUnmatchedItems] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"unmapped" | "mapped">("unmapped");
  const [channel, setChannel] = useState<"scalev" | "shopee" | "mengantar" | "gudang">("scalev");

  // Mengantar unmapped items (separate from scalev)
  const [unmatchedMengantarItems, setUnmatchedMengantarItems] = useState<string[]>([]);

  // Gudang mapping state
  const [gudangMappings, setGudangMappings] = useState<{ id: string; gudangSku: string; productId: string; product: { sku: string; name: string } }[]>([]);
  const [unmatchedGudangItems, setUnmatchedGudangItems] = useState<string[]>([]);

  // Shopee mapping state
  const [shopeeMappings, setShopeeMappings] = useState<{ id: string; skuInduk: string; namaVariasi: string; productId: string; warehouseId: string | null; qtyPerOrder: number; product: { sku: string; name: string }; warehouse: { id: string; name: string } | null }[]>([]);
  const [unmatchedShopeeItems, setUnmatchedShopeeItems] = useState<{ skuInduk: string; namaVariasi: string }[]>([]);
  const [warehousesList, setWarehousesList] = useState<{ id: string; name: string }[]>([]);
  const [shopeeWarehouseInputs, setShopeeWarehouseInputs] = useState<Record<string, string>>({});

  // Product search state per row
  const [productSearch, setProductSearch] = useState<Record<string, string>>({});
  const [qtyInputs, setQtyInputs] = useState<Record<string, number>>({});
  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  // Staged mappings: products selected but not yet saved
  const [staged, setStaged] = useState<Record<string, { productId: string; sku: string; name: string; qtyPerOrder: number }[]>>({});

  // Pending parking-lot row counts per itemName (lowercased+trimmed key).
  // Shows "X row pending" badge — auto-imports saat user mapping item-nya.
  const [pendingCounts, setPendingCounts] = useState<Record<string, { rows: number; totalQty: number }>>({});

  // Pending Shopee parking-lot row counts per "skuInduk|namaVariasi" (lowercased key).
  const [pendingShopeeCounts, setPendingShopeeCounts] = useState<Record<string, { rows: number; totalQty: number }>>({});

  // Shopee staged mappings (with warehouse support)
  const [shopeeStaged, setShopeeStaged] = useState<Record<string, { productId: string; sku: string; name: string; qtyPerOrder: number; warehouseId: string | null; warehouseName: string | null }[]>>({});

  // Quick-add product dialog
  const [addDialog, setAddDialog] = useState<string | null>(null); // item_name that triggered it
  const [addCategory, setAddCategory] = useState("");
  const [addSkuSuffix, setAddSkuSuffix] = useState("");
  const [addName, setAddName] = useState("");
  const [addSaving, setAddSaving] = useState(false);
  const addSkuPrefix = CATEGORIES.find(c => c.label === addCategory)?.code ?? "";
  const addFullSku = addSkuPrefix ? `${addSkuPrefix}-${addSkuSuffix}` : addSkuSuffix;

  // Bulk-add SKU ke beberapa item Scalev sekaligus (mapped tab, channel scalev)
  const [selectedItemNames, setSelectedItemNames] = useState<Set<string>>(new Set());
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
  const [bulkStaged, setBulkStaged] = useState<{ productId: string; sku: string; name: string; qtyPerOrder: number }[]>([]);
  const [bulkProductSearch, setBulkProductSearch] = useState("");
  const [bulkDropdownOpen, setBulkDropdownOpen] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [pullingToday, setPullingToday] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [mappingsRes, productsRes, unmappedRes, shopeeMappingsRes, unmappedShopeeRes, unmappedMengantarRes, gudangMappingsRes, unmappedGudangRes, warehousesRes, pendingRes, pendingShopeeRes] = await Promise.all([
        fetch("/api/scalev-mapping"),
        fetch("/api/products/lite"),
        fetch("/api/unmapped-items?source=scalev&storeOn=true"),
        fetch("/api/shopee-mapping"),
        fetch("/api/unmapped-shopee-items"),
        fetch("/api/unmapped-items?source=mengantar"),
        fetch("/api/gudang-mapping"),
        fetch("/api/unmapped-items?source=gudang"),
        fetch("/api/warehouses"),
        fetch("/api/pending-scalev-sales"),
        fetch("/api/pending-shopee-orders"),
      ]);
      const mappingsData = await mappingsRes.json();
      const productsData = await productsRes.json();
      const unmappedData = await unmappedRes.json();
      const shopeeMappingsData = await shopeeMappingsRes.json();
      const unmappedShopeeData = await unmappedShopeeRes.json();
      const unmappedMengantarData = await unmappedMengantarRes.json();
      const gudangMappingsData = await gudangMappingsRes.json();
      const unmappedGudangData = await unmappedGudangRes.json();
      const warehousesData = await warehousesRes.json();
      const pendingData = await pendingRes.json().catch(() => ({}));
      const pendingShopeeData = await pendingShopeeRes.json().catch(() => ({}));
      if (Array.isArray(warehousesData)) setWarehousesList(warehousesData);
      if (pendingData && typeof pendingData === "object") {
        const counts: Record<string, { rows: number; totalQty: number }> = {};
        for (const [key, val] of Object.entries(pendingData as Record<string, { rows: number; totalQty: number }>)) {
          counts[key] = { rows: val.rows, totalQty: val.totalQty };
        }
        setPendingCounts(counts);
      }
      if (pendingShopeeData && typeof pendingShopeeData === "object") {
        const counts: Record<string, { rows: number; totalQty: number }> = {};
        for (const [key, val] of Object.entries(pendingShopeeData as Record<string, { rows: number; totalQty: number }>)) {
          counts[key] = { rows: val.rows, totalQty: val.totalQty };
        }
        setPendingShopeeCounts(counts);
      }
      if (Array.isArray(gudangMappingsData)) setGudangMappings(gudangMappingsData);

      // Load unmapped Gudang items
      if (Array.isArray(unmappedGudangData) && unmappedGudangData.length > 0) {
        const mappedSkus = new Set(
          (Array.isArray(gudangMappingsData) ? gudangMappingsData : []).map((m: { gudangSku: string }) => m.gudangSku.toLowerCase())
        );
        const stillUnmapped = unmappedGudangData
          .map((u: { itemName: string }) => u.itemName)
          .filter((name: string) => !mappedSkus.has(name.toLowerCase()));
        setUnmatchedGudangItems(stillUnmapped);
      }

      setMappings(Array.isArray(mappingsData) ? mappingsData : []);
      setProducts(Array.isArray(productsData) ? productsData : []);
      setShopeeMappings(Array.isArray(shopeeMappingsData) ? shopeeMappingsData : []);

      // Load unmapped Scalev items from DB (source=scalev, sudah di-filter di server
      // ke item yang punya penjualan dari toko require-mapping=true via ?storeOn=true)
      if (Array.isArray(unmappedData) && unmappedData.length > 0) {
        const mappedNames = new Set(
          (Array.isArray(mappingsData) ? mappingsData : []).map((m: Mapping) => m.itemName.toLowerCase())
        );
        const stillUnmapped = unmappedData
          .map((u: { itemName: string }) => u.itemName)
          .filter((name: string) => !mappedNames.has(name.toLowerCase()));
        setUnmatchedItems(stillUnmapped);
        if (stillUnmapped.length > 0) setTab("unmapped");
      }

      // Load unmapped Shopee items from DB
      if (Array.isArray(unmappedShopeeData) && unmappedShopeeData.length > 0) {
        const mappedKeys = new Set(
          (Array.isArray(shopeeMappingsData) ? shopeeMappingsData : []).map(
            (m: { skuInduk: string; namaVariasi: string }) => `${m.skuInduk.toLowerCase()}|${m.namaVariasi.toLowerCase()}`
          )
        );
        const stillUnmapped = unmappedShopeeData.filter(
          (u: { skuInduk: string; namaVariasi: string }) =>
            !mappedKeys.has(`${u.skuInduk.toLowerCase()}|${u.namaVariasi.toLowerCase()}`)
        );
        setUnmatchedShopeeItems(stillUnmapped);
      }

      // Load unmapped Mengantar items
      if (Array.isArray(unmappedMengantarData) && unmappedMengantarData.length > 0) {
        const mappedNames = new Set(
          (Array.isArray(mappingsData) ? mappingsData : []).map((m: Mapping) => m.itemName.toLowerCase())
        );
        const stillUnmapped = unmappedMengantarData
          .map((u: { itemName: string }) => u.itemName)
          .filter((name: string) => !mappedNames.has(name.toLowerCase()));
        setUnmatchedMengantarItems(stillUnmapped);
      }
    } catch {
      toast.error("Gagal memuat data");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  async function handlePullToday() {
    if (pullingToday) return;
    setPullingToday(true);
    try {
      const res = await fetch("/api/scalev/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "today" }),
      });
      const payload = await res.json().catch(() => ({})) as {
        error?: string;
        wibDate?: string;
        fetched?: number;
        unmapped?: string[];
      };
      if (!res.ok) throw new Error(payload.error ?? "Gagal menarik closing hari ini");
      const unmappedCount = Array.isArray(payload.unmapped) ? payload.unmapped.length : 0;
      const fetched = typeof payload.fetched === "number" ? payload.fetched : 0;
      const dateLabel = payload.wibDate ? ` ${payload.wibDate}` : "";
      toast.success(
        `Closing hari ini${dateLabel} ditarik — ${fetched} order, ${unmappedCount} item belum mapping`,
      );
      await fetchData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menarik closing hari ini");
    } finally {
      setPullingToday(false);
    }
  }

  // Extract unique unmatched from Scalev file
  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const parsed = await parseFile(file);

      // Get item_name column
      const itemNames = parsed.rows
        .map((r) => (r["item_name"] ?? "").trim())
        .filter(Boolean);

      const uniqueNames = [...new Set(itemNames)];
      const mappedNames = new Set(mappings.map((m) => m.itemName.toLowerCase()));

      const unmatched = uniqueNames.filter(
        (name) => !mappedNames.has(name.toLowerCase())
      );

      setUnmatchedItems(unmatched);
      setTab("unmapped");
      toast.success(`${unmatched.length} item belum di-mapping dari ${uniqueNames.length} unique items`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membaca file");
    }

    e.target.value = "";
  }

  function stageProduct(itemName: string, product: Product) {
    const qtyPerOrder = qtyInputs[itemName] ?? 1;
    setStaged((prev) => {
      const existing = prev[itemName] ?? [];
      // Don't add duplicate
      if (existing.some((s) => s.productId === product.id)) return prev;
      return { ...prev, [itemName]: [...existing, { productId: product.id, sku: product.sku, name: product.name, qtyPerOrder }] };
    });
    setActiveDropdown(null);
    setProductSearch((s) => { const next = { ...s }; delete next[itemName]; return next; });
    setQtyInputs((s) => { const next = { ...s }; delete next[itemName]; return next; });
  }

  function unstageProduct(itemName: string, productId: string) {
    setStaged((prev) => {
      const existing = prev[itemName] ?? [];
      const filtered = existing.filter((s) => s.productId !== productId);
      if (filtered.length === 0) { const next = { ...prev }; delete next[itemName]; return next; }
      return { ...prev, [itemName]: filtered };
    });
  }

  async function commitMapping(itemName: string) {
    const items = staged[itemName];
    if (!items || items.length === 0) return;

    setSaving((s) => ({ ...s, [itemName]: true }));
    try {
      const res = await fetch("/api/scalev-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mappings: items.map((i) => ({ itemName, productId: i.productId, qtyPerOrder: i.qtyPerOrder })) }),
      });
      if (!res.ok) throw new Error();
      const saveResult = await res.json().catch(() => ({}));
      const flushed: number = typeof saveResult.flushed === "number" ? saveResult.flushed : 0;

      // Refresh mappings from server
      const mappingsRes = await fetch("/api/scalev-mapping");
      const mappingsData = await mappingsRes.json();
      setMappings(Array.isArray(mappingsData) ? mappingsData : []);

      // Remove from unmapped
      setUnmatchedItems((prev) => prev.filter((n) => n !== itemName));
      setUnmatchedMengantarItems((prev) => prev.filter((n) => n !== itemName));
      // Refresh pending counts (item ini akan ke-zero karena udah di-flush)
      setPendingCounts((prev) => { const next = { ...prev }; delete next[itemName.toLowerCase().trim()]; return next; });
      // Clear staged
      setStaged((prev) => { const next = { ...prev }; delete next[itemName]; return next; });
      // Remove from UnmappedItem table in background
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(itemName)}&source=scalev`, { method: "DELETE" }).catch(() => {});
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(itemName)}&source=mengantar`, { method: "DELETE" }).catch(() => {});

      if (flushed > 0) {
        toast.success(`${items.length} produk di-mapping + ${flushed} data sales lama auto-import`);
      } else {
        toast.success(`${items.length} produk di-mapping untuk "${itemName}"`);
      }
    } catch {
      toast.error("Gagal menyimpan");
    }
    setSaving((s) => ({ ...s, [itemName]: false }));
  }

  async function deleteMapping(id: string, itemName: string) {
    try {
      await fetch(`/api/scalev-mapping/${id}`, { method: "DELETE" });
      setMappings((prev) => {
        const updated = prev.filter((m) => m.id !== id);
        // Only return to unmapped if no other mappings exist for this item
        const hasOtherMappings = updated.some((m) => m.itemName === itemName);
        if (!hasOtherMappings) {
          setUnmatchedItems((p) => [...p, itemName]);
        }
        return updated;
      });
      toast.success("Mapping dihapus");
    } catch {
      toast.error("Gagal menghapus");
    }
  }

  async function editMapping(itemName: string) {
    // Load existing mappings into staged state
    const existing = mappings.filter((m) => m.itemName === itemName);
    setStaged((prev) => ({
      ...prev,
      [itemName]: existing.map((m) => ({
        productId: m.productId,
        sku: m.product.sku,
        name: m.product.name,
        qtyPerOrder: m.qtyPerOrder,
      })),
    }));

    // Delete existing mappings from server
    for (const m of existing) {
      await fetch(`/api/scalev-mapping/${m.id}`, { method: "DELETE" }).catch(() => {});
    }

    // Move to unmapped & remove from mappings state
    setMappings((prev) => prev.filter((m) => m.itemName !== itemName));
    setUnmatchedItems((prev) => prev.includes(itemName) ? prev : [...prev, itemName]);
    setSearch(itemName);
    setTab("unmapped");
    toast.success(`"${itemName}" siap di-edit — ubah lalu klik Simpan`);
  }

  // Bulk-add SKU ke beberapa item Scalev terpilih
  function toggleItemSelection(itemName: string) {
    setSelectedItemNames((prev) => {
      const next = new Set(prev);
      if (next.has(itemName)) next.delete(itemName);
      else next.add(itemName);
      return next;
    });
  }

  function clearSelection() {
    setSelectedItemNames(new Set());
  }

  function stageBulkProduct(product: Product) {
    setBulkStaged((prev) => {
      if (prev.some((s) => s.productId === product.id)) return prev;
      return [...prev, { productId: product.id, sku: product.sku, name: product.name, qtyPerOrder: 1 }];
    });
    setBulkProductSearch("");
    setBulkDropdownOpen(false);
  }

  function unstageBulkProduct(productId: string) {
    setBulkStaged((prev) => prev.filter((s) => s.productId !== productId));
  }

  function updateBulkStagedQty(productId: string, qty: number) {
    setBulkStaged((prev) => prev.map((s) => s.productId === productId ? { ...s, qtyPerOrder: Math.max(1, qty) } : s));
  }

  function openBulkDialog() {
    if (selectedItemNames.size === 0) {
      toast.error("Centang minimal satu item dulu");
      return;
    }
    setBulkStaged([]);
    setBulkProductSearch("");
    setBulkDialogOpen(true);
  }

  function closeBulkDialog() {
    setBulkDialogOpen(false);
    setBulkStaged([]);
    setBulkProductSearch("");
    setBulkDropdownOpen(false);
  }

  async function commitBulkMapping() {
    if (bulkStaged.length === 0) {
      toast.error("Pilih minimal satu SKU dulu");
      return;
    }
    const itemNames = Array.from(selectedItemNames);
    if (itemNames.length === 0) return;

    setBulkSaving(true);
    try {
      const payload = {
        mappings: itemNames.flatMap((itemName) =>
          bulkStaged.map((s) => ({ itemName, productId: s.productId, qtyPerOrder: s.qtyPerOrder }))
        ),
      };
      const res = await fetch("/api/scalev-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error();
      const result = await res.json().catch(() => ({}));

      // Refresh mappings from server
      const mappingsRes = await fetch("/api/scalev-mapping");
      const mappingsData = await mappingsRes.json();
      setMappings(Array.isArray(mappingsData) ? mappingsData : []);

      const total = typeof result.created === "number" ? result.created : payload.mappings.length;
      const flushed = typeof result.flushed === "number" ? result.flushed : 0;
      if (flushed > 0) {
        toast.success(`${total} mapping diproses (${bulkStaged.length} SKU × ${itemNames.length} item) + ${flushed} sales lama auto-import`);
      } else {
        toast.success(`${total} mapping diproses (${bulkStaged.length} SKU × ${itemNames.length} item)`);
      }

      clearSelection();
      closeBulkDialog();
    } catch {
      toast.error("Gagal menyimpan bulk mapping");
    }
    setBulkSaving(false);
  }

  // Shopee mapping functions
  async function saveShopeeMapping(skuInduk: string, namaVariasi: string, productId: string) {
    const key = `${skuInduk}|${namaVariasi}`;
    const qtyPerOrder = qtyInputs[key] ?? 1;
    const warehouseId = shopeeWarehouseInputs[key] || null;
    if (!warehouseId) {
      toast.error("Pilih gudang dulu");
      return;
    }
    setSaving((s) => ({ ...s, [key]: true }));
    try {
      const res = await fetch("/api/shopee-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skuInduk, namaVariasi, productId, warehouseId, qtyPerOrder }),
      });
      if (!res.ok) throw new Error();
      const mapping = await res.json();
      setShopeeMappings((prev) => [...prev.filter((m) => !(m.skuInduk === skuInduk && m.namaVariasi === namaVariasi)), mapping]);
      setUnmatchedShopeeItems((prev) => prev.filter((u) => !(u.skuInduk === skuInduk && u.namaVariasi === namaVariasi)));
      setActiveDropdown(null);
      fetch(`/api/unmapped-shopee-items?skuInduk=${encodeURIComponent(skuInduk)}&namaVariasi=${encodeURIComponent(namaVariasi)}`, { method: "DELETE" }).catch(() => {});
      toast.success("Mapping disimpan");
    } catch { toast.error("Gagal menyimpan"); }
    setSaving((s) => ({ ...s, [key]: false }));
  }

  // Gudang mapping functions
  async function saveGudangMapping(gudangSku: string, productId: string) {
    setSaving((s) => ({ ...s, [gudangSku]: true }));
    try {
      const res = await fetch("/api/gudang-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gudangSku, productId }),
      });
      if (!res.ok) throw new Error();
      const mapping = await res.json();
      setGudangMappings((prev) => [...prev, mapping]);
      setUnmatchedGudangItems((prev) => prev.filter((n) => n !== gudangSku));
      setActiveDropdown(null);
      fetch(`/api/unmapped-items?itemName=${encodeURIComponent(gudangSku)}&source=gudang`, { method: "DELETE" }).catch(() => {});
      toast.success("Mapping disimpan");
    } catch { toast.error("Gagal menyimpan"); }
    setSaving((s) => ({ ...s, [gudangSku]: false }));
  }

  async function deleteGudangMapping(id: string, gudangSku: string) {
    try {
      await fetch(`/api/gudang-mapping/${id}`, { method: "DELETE" });
      setGudangMappings((prev) => prev.filter((m) => m.id !== id));
      setUnmatchedGudangItems((prev) => [...prev, gudangSku]);
      toast.success("Mapping dihapus — dikembalikan ke Belum Mapping");
    } catch { toast.error("Gagal menghapus"); }
  }

  async function editGudangMapping(id: string, gudangSku: string) {
    try {
      await fetch(`/api/gudang-mapping/${id}`, { method: "DELETE" });
      setGudangMappings((prev) => prev.filter((m) => m.id !== id));
      setUnmatchedGudangItems((prev) => prev.includes(gudangSku) ? prev : [...prev, gudangSku]);
      setSearch(gudangSku);
      setTab("unmapped");
      toast.success(`"${gudangSku}" siap di-edit — ubah lalu klik Simpan`);
    } catch { toast.error("Gagal mengedit"); }
  }

  async function deleteShopeeMapping(id: string, skuInduk: string, namaVariasi: string) {
    try {
      await fetch(`/api/shopee-mapping/${id}`, { method: "DELETE" });
      setShopeeMappings((prev) => prev.filter((m) => m.id !== id));
      setUnmatchedShopeeItems((prev) => [...prev, { skuInduk, namaVariasi }]);
      toast.success("Mapping dihapus — dikembalikan ke Belum Mapping");
    } catch { toast.error("Gagal menghapus"); }
  }

  function stageShopeeProduct(skuInduk: string, namaVariasi: string, product: Product) {
    const key = `${skuInduk}|${namaVariasi}`;
    const qtyPerOrder = qtyInputs[key] ?? 1;
    const warehouseId = shopeeWarehouseInputs[key] || null;
    if (!warehouseId) {
      toast.error("Pilih gudang dulu sebelum mapping produk");
      return;
    }
    const warehouseName = warehousesList.find((w) => w.id === warehouseId)?.name || null;
    setShopeeStaged((prev) => {
      const existing = prev[key] ?? [];
      if (existing.some((s) => s.productId === product.id)) return prev;
      return { ...prev, [key]: [...existing, { productId: product.id, sku: product.sku, name: product.name, qtyPerOrder, warehouseId, warehouseName }] };
    });
    setActiveDropdown(null);
    setProductSearch((s) => { const next = { ...s }; delete next[key]; return next; });
    setQtyInputs((s) => { const next = { ...s }; delete next[key]; return next; });
  }

  function unstageShopeeProduct(key: string, productId: string) {
    setShopeeStaged((prev) => {
      const existing = prev[key] ?? [];
      const filtered = existing.filter((s) => s.productId !== productId);
      if (filtered.length === 0) { const next = { ...prev }; delete next[key]; return next; }
      return { ...prev, [key]: filtered };
    });
  }

  async function commitShopeeMapping(skuInduk: string, namaVariasi: string) {
    const key = `${skuInduk}|${namaVariasi}`;
    const items = shopeeStaged[key];
    if (!items || items.length === 0) return;

    setSaving((s) => ({ ...s, [key]: true }));
    try {
      let totalFlushed = 0;
      for (const item of items) {
        const res = await fetch("/api/shopee-mapping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ skuInduk, namaVariasi, productId: item.productId, warehouseId: item.warehouseId, qtyPerOrder: item.qtyPerOrder }),
        });
        if (!res.ok) throw new Error();
        const saveResult = await res.json().catch(() => ({}));
        if (typeof saveResult.flushed === "number") totalFlushed += saveResult.flushed;
      }
      // Refresh mappings
      const res = await fetch("/api/shopee-mapping");
      const data = await res.json();
      setShopeeMappings(Array.isArray(data) ? data : []);

      setUnmatchedShopeeItems((prev) => prev.filter((u) => !(u.skuInduk === skuInduk && u.namaVariasi === namaVariasi)));
      setShopeeStaged((prev) => { const next = { ...prev }; delete next[key]; return next; });
      // Clear pending count for this item
      setPendingShopeeCounts((prev) => { const next = { ...prev }; delete next[key.toLowerCase()]; return next; });
      fetch(`/api/unmapped-shopee-items?skuInduk=${encodeURIComponent(skuInduk)}&namaVariasi=${encodeURIComponent(namaVariasi)}`, { method: "DELETE" }).catch(() => {});

      if (totalFlushed > 0) {
        toast.success(`${items.length} produk di-mapping + ${totalFlushed} data lama auto-import`);
      } else {
        toast.success(`${items.length} produk di-mapping untuk "${skuInduk}"`);
      }
    } catch { toast.error("Gagal menyimpan"); }
    setSaving((s) => ({ ...s, [key]: false }));
  }

  async function editShopeeMapping(id: string, skuInduk: string, namaVariasi: string) {
    const key = `${skuInduk}|${namaVariasi}`;
    // Load ALL existing mappings for this pair into staged state
    const existing = shopeeMappings.filter((m) => m.skuInduk === skuInduk && m.namaVariasi === namaVariasi);

    setShopeeStaged((prev) => ({
      ...prev,
      [key]: existing.map((m) => ({
        productId: m.productId,
        sku: m.product.sku,
        name: m.product.name,
        qtyPerOrder: m.qtyPerOrder,
        warehouseId: m.warehouseId,
        warehouseName: m.warehouse?.name || null,
      })),
    }));

    // Delete all existing mappings for this pair from server
    for (const m of existing) {
      await fetch(`/api/shopee-mapping/${m.id}`, { method: "DELETE" }).catch(() => {});
    }

    setShopeeMappings((prev) => prev.filter((m) => !(m.skuInduk === skuInduk && m.namaVariasi === namaVariasi)));
    setUnmatchedShopeeItems((prev) => prev.some((u) => u.skuInduk === skuInduk && u.namaVariasi === namaVariasi) ? prev : [...prev, { skuInduk, namaVariasi }]);
    // Prefill warehouse from existing mapping (1 mapping = 1 warehouse, wajib)
    const wh = existing[0]?.warehouseId;
    if (wh) {
      const key = `${skuInduk}|${namaVariasi}`;
      setShopeeWarehouseInputs((prev) => ({ ...prev, [key]: wh }));
    }
    setSearch(skuInduk);
    setTab("unmapped");
    toast.success(`"${skuInduk} — ${namaVariasi || '-'}" siap di-edit — ubah lalu klik Simpan`);
  }

  function openAddDialog(itemName: string) {
    setAddDialog(itemName);
    setAddCategory("");
    setAddSkuSuffix("");
    setAddName(itemName); // pre-fill name with item_name
    setAddSaving(false);
  }

  async function handleQuickAdd() {
    if (!addDialog || !addFullSku || !addName || !addCategory) return;
    setAddSaving(true);
    try {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: addFullSku,
          name: addName,
          category: addCategory,
          unit: "pcs",
          leadTimeDays: 5,
          safetyStock: 0,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        const msg = err.error ? Object.values(err.error).flat().join(", ") : "Gagal menambah produk";
        toast.error(msg);
        setAddSaving(false);
        return;
      }
      const newProduct = await res.json();
      // Add to products list
      setProducts((prev) => [...prev, { id: newProduct.id, sku: newProduct.sku, name: newProduct.name }]);
      toast.success(`Produk ${newProduct.sku} ditambahkan`);

      // Stage the new product for this item
      const itemName = addDialog;
      setAddDialog(null);
      stageProduct(itemName, { id: newProduct.id, sku: newProduct.sku, name: newProduct.name });
    } catch {
      toast.error("Gagal menambah produk");
    }
    setAddSaving(false);
  }

  // Filter products for dropdown
  function getFilteredProducts(itemName: string) {
    const q = (productSearch[itemName] ?? "").toLowerCase();
    if (!q) return products.slice(0, 20);
    return products
      .filter(
        (p) =>
          p.sku.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }

  const filteredMappings = useMemo(() => {
    if (!search) return mappings;
    const q = search.toLowerCase();
    return mappings.filter(
      (m) =>
        m.itemName.toLowerCase().includes(q) ||
        m.product.sku.toLowerCase().includes(q) ||
        m.product.name.toLowerCase().includes(q)
    );
  }, [mappings, search]);

  // Use appropriate unmapped items based on channel
  const activeUnmatchedItems = channel === "mengantar" ? unmatchedMengantarItems : channel === "gudang" ? unmatchedGudangItems : unmatchedItems;

  const filteredUnmatched = useMemo(() => {
    if (!search) return activeUnmatchedItems;
    const q = search.toLowerCase();
    return activeUnmatchedItems.filter((name) => name.toLowerCase().includes(q));
  }, [activeUnmatchedItems, search]);

  // Shopee filtered lists
  const filteredShopeeMappings = useMemo(() => {
    if (!search) return shopeeMappings;
    const q = search.toLowerCase();
    return shopeeMappings.filter(
      (m) =>
        m.skuInduk.toLowerCase().includes(q) ||
        m.namaVariasi.toLowerCase().includes(q) ||
        m.product.sku.toLowerCase().includes(q) ||
        m.product.name.toLowerCase().includes(q)
    );
  }, [shopeeMappings, search]);

  const filteredShopeeUnmatched = useMemo(() => {
    if (!search) return unmatchedShopeeItems;
    const q = search.toLowerCase();
    return unmatchedShopeeItems.filter(
      (u) => u.skuInduk.toLowerCase().includes(q) || u.namaVariasi.toLowerCase().includes(q)
    );
  }, [unmatchedShopeeItems, search]);

  return (
    <div className="space-y-3">
      {/* Channel toggle */}
      <div className="flex gap-2 bg-muted rounded-lg p-1 w-fit">
        <button onClick={() => setChannel("scalev")} className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${channel === "scalev" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Scalev{unmatchedItems.length > 0 ? ` (${unmatchedItems.length})` : ""}</button>
        <button onClick={() => setChannel("mengantar")} className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${channel === "mengantar" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Mengantar{unmatchedMengantarItems.length > 0 ? ` (${unmatchedMengantarItems.length})` : ""}</button>
        <button onClick={() => setChannel("gudang")} className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${channel === "gudang" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Gudang{unmatchedGudangItems.length > 0 ? ` (${unmatchedGudangItems.length})` : ""}</button>
        <button onClick={() => setChannel("shopee")} className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${channel === "shopee" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>Shopee{unmatchedShopeeItems.length > 0 ? ` (${unmatchedShopeeItems.length})` : ""}</button>
      </div>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">{channel === "scalev" ? "Scalev" : channel === "mengantar" ? "Mengantar" : channel === "gudang" ? "Gudang" : "Shopee"} Mapping</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {channel === "scalev" ? "Hubungkan item_name dari Scalev ke SKU produk" : channel === "mengantar" ? "Hubungkan nama produk dari data mengantar ke SKU produk" : channel === "gudang" ? "Hubungkan SKU dari file gudang ke SKU di StockPilot" : "Hubungkan SKU Induk + Variasi dari Shopee ke SKU produk"}
          </p>
        </div>
        <div className="flex gap-2">
          {channel === "scalev" ? (
            <Button
              variant="outline"
              disabled={pullingToday}
              onClick={() => void handlePullToday()}
              title="Ambil order Scalev tanggal hari ini (WIB) supaya item baru muncul di Belum Mapping. Tidak mengganti cron jam 03:00 untuk kemarin."
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${pullingToday ? "animate-spin" : ""}`} />
              {pullingToday ? "Menarik…" : "Tarik closing hari ini"}
            </Button>
          ) : null}
          <Button onClick={() => document.getElementById("scalev-file")?.click()}>
            <Upload className="mr-2 h-4 w-4" />
            Upload Scalev CSV
          </Button>
          <input
            id="scalev-file"
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={handleFileUpload}
          />
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="border-border/60">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Sudah Mapping</p>
                <p className="text-[22px] font-semibold tabular-nums mt-1">{channel === "shopee" ? shopeeMappings.length : channel === "gudang" ? gudangMappings.length : mappings.length}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10">
                <Link2 className="h-5 w-5 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Belum Mapping</p>
                <p className="text-[22px] font-semibold tabular-nums mt-1 text-danger">{channel === "scalev" ? unmatchedItems.length : channel === "mengantar" ? unmatchedMengantarItems.length : channel === "gudang" ? unmatchedGudangItems.length : unmatchedShopeeItems.length}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-danger-muted">
                <X className="h-5 w-5 text-danger" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Produk</p>
                <p className="text-[22px] font-semibold tabular-nums mt-1">{products.length}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10">
                <FileSpreadsheet className="h-5 w-5 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Search + Tabs */}
      <div className="flex gap-3 items-center">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Cari item name atau SKU..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-10"
          />
        </div>
        <div className="flex gap-1 bg-muted rounded-lg p-1">
          <button
            onClick={() => setTab("unmapped")}
            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
              tab === "unmapped" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Belum Mapping {(() => { const c = channel === "scalev" ? unmatchedItems.length : channel === "mengantar" ? unmatchedMengantarItems.length : channel === "gudang" ? unmatchedGudangItems.length : unmatchedShopeeItems.length; return c > 0 ? `(${c})` : ""; })()}
          </button>
          <button
            onClick={() => setTab("mapped")}
            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
              tab === "mapped" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Sudah Mapping ({channel === "shopee" ? shopeeMappings.length : channel === "gudang" ? gudangMappings.length : mappings.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="text-muted-foreground py-8 text-center">Memuat data...</div>
      ) : channel === "shopee" ? (
        /* SHOPEE CONTENT */
        tab === "unmapped" ? (
          filteredShopeeUnmatched.length === 0 ? (
            <Card className="border-border/60">
              <CardContent className="py-12 text-center">
                <Upload className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                <p className="font-medium">Belum ada item Shopee yang perlu di-mapping</p>
                <p className="text-sm text-muted-foreground mt-1">Upload file Excel Shopee via Quick Upload untuk melihat item yang belum di-mapping</p>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-border/60">
              <CardHeader><CardTitle className="text-base">Item Shopee Belum Mapping ({filteredShopeeUnmatched.length})</CardTitle></CardHeader>
              <CardContent>
                <div className="max-h-[600px] min-h-[360px] overflow-auto rounded-md border border-border/40">
                  <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent bg-muted/30">
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU Induk</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Variasi</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Pilih Produk</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-28">Gudang <span className="text-danger">*</span></TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-20">Qty</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-12">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredShopeeUnmatched.map((item) => {
                        const key = `${item.skuInduk}|${item.namaVariasi}`;
                        const filtered = getFilteredProducts(key);
                        const isOpen = activeDropdown === key;
                        const stagedItems = shopeeStaged[key] ?? [];
                        return (
                          <TableRow key={key} className="hover:bg-muted/30">
                            <TableCell className="font-mono text-xs text-primary align-top py-3">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {item.skuInduk}
                                {(() => {
                                  const pendingKey = `${item.skuInduk.toLowerCase().trim()}|${item.namaVariasi.toLowerCase().trim()}`;
                                  const p = pendingShopeeCounts[pendingKey];
                                  if (!p || p.rows === 0) return null;
                                  return (
                                    <Badge
                                      className="bg-orange-muted text-orange hover:bg-orange-muted border-orange-border text-[10px]"
                                      title={`${p.rows} row pending — akan auto-import (total ${p.totalQty} qty raw) saat item ini di-mapping`}
                                    >
                                      {p.rows} pending
                                    </Badge>
                                  );
                                })()}
                              </div>
                              {/* Show staged products */}
                              {stagedItems.length > 0 && (
                                <div className="mt-2 space-y-1">
                                  {stagedItems.map((s) => (
                                    <div key={s.productId} className="flex items-center gap-1.5 text-xs bg-warning-muted border border-warning-border rounded px-2 py-1">
                                      <span className="font-mono text-primary">{s.sku}</span>
                                      <span className="text-muted-foreground truncate">{s.name}</span>
                                      {s.warehouseName && <Badge variant="outline" className="text-[10px] shrink-0">{s.warehouseName}</Badge>}
                                      <Badge variant="secondary" className="text-[10px] ml-auto shrink-0">x{s.qtyPerOrder}</Badge>
                                      <button onClick={() => unstageShopeeProduct(key, s.productId)} className="text-danger/70 hover:text-danger shrink-0"><Trash2 className="h-3 w-3" /></button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-sm align-top py-3">{item.namaVariasi || "-"}</TableCell>
                            <TableCell className="align-top py-3">
                              <div className="relative">
                                <Input placeholder="Ketik SKU atau nama produk..." value={productSearch[key] ?? ""} onChange={(e) => { setProductSearch((s) => ({ ...s, [key]: e.target.value })); setActiveDropdown(key); }} onFocus={() => setActiveDropdown(key)} onBlur={() => setTimeout(() => setActiveDropdown(null), 200)} className="h-9 text-sm" />
                                {isOpen && (
                                  <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-auto">
                                    {filtered.length === 0 ? (
                                      <div className="p-3 text-sm text-muted-foreground">Tidak ditemukan</div>
                                    ) : filtered.map((p) => {
                                      const alreadyStaged = stagedItems.some((s) => s.productId === p.id);
                                      return (
                                        <button key={p.id} className={`w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/30 last:border-0 ${alreadyStaged ? "opacity-40" : ""}`} onClick={() => { if (!alreadyStaged) stageShopeeProduct(item.skuInduk, item.namaVariasi, p); }} disabled={saving[key] || alreadyStaged}>
                                          <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                                          <span className="truncate text-muted-foreground">{p.name}</span>
                                          {alreadyStaged && <Check className="h-3 w-3 text-success ml-auto shrink-0" />}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="align-top py-3">
                              <Select value={shopeeWarehouseInputs[key] ?? ""} onValueChange={(v) => setShopeeWarehouseInputs((s) => ({ ...s, [key]: v ?? "" }))}>
                                <SelectTrigger className="h-9 w-24 text-xs"><SelectValue placeholder="Gudang">{warehousesList.find((w) => w.id === shopeeWarehouseInputs[key])?.name}</SelectValue></SelectTrigger>
                                <SelectContent>
                                  {warehousesList.map((wh) => <SelectItem key={wh.id} value={wh.id}>{wh.name}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell className="align-top py-3">
                              <Input type="number" min={1} value={qtyInputs[key] ?? 1} onChange={(e) => setQtyInputs((s) => ({ ...s, [key]: parseInt(e.target.value) || 1 }))} className="h-9 w-16 text-sm text-center" />
                            </TableCell>
                            <TableCell className="align-top py-3">
                              <div className="flex flex-col gap-1">
                                {stagedItems.length > 0 && (
                                  <Button
                                    size="sm"
                                    onClick={() => commitShopeeMapping(item.skuInduk, item.namaVariasi)}
                                    disabled={saving[key]}
                                    className="text-xs"
                                  >
                                    {saving[key] ? "..." : <><Check className="mr-1 h-3 w-3" />Simpan</>}
                                  </Button>
                                )}
                                <Button variant="ghost" size="sm" onClick={() => { setUnmatchedShopeeItems((prev) => prev.filter((u) => !(u.skuInduk === item.skuInduk && u.namaVariasi === item.namaVariasi))); setShopeeStaged((prev) => { const next = { ...prev }; delete next[key]; return next; }); }} className="text-muted-foreground"><X className="h-4 w-4" /></Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          )
        ) : (
          /* SHOPEE MAPPED TAB */
          <Card className="border-border/60">
            <CardHeader><CardTitle className="text-base">Shopee Mapping Tersimpan ({filteredShopeeMappings.length})</CardTitle></CardHeader>
            <CardContent>
              {filteredShopeeMappings.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">Belum ada mapping Shopee</div>
              ) : (() => {
                // Group by `${skuInduk}|${namaVariasi}` — a bundle shares this key
                const grouped = new Map<string, typeof filteredShopeeMappings>();
                for (const m of filteredShopeeMappings) {
                  const key = `${m.skuInduk}|${m.namaVariasi}`;
                  const existing = grouped.get(key);
                  if (existing) existing.push(m);
                  else grouped.set(key, [m]);
                }
                return (
                  <div className="max-h-[600px] overflow-auto rounded-md border border-border/40">
                    <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent bg-muted/30">
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU Induk</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Variasi</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Gudang</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU StockPilot</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Produk</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-center">Qty</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-16">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...grouped.entries()].map(([, items]) =>
                          items.map((m, idx) => (
                            <TableRow key={m.id} className="hover:bg-muted/30">
                              <TableCell className="font-mono text-xs text-orange">
                                {idx === 0 && (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span>{m.skuInduk}</span>
                                    {items.length > 1 && <Badge className="bg-violet-muted text-violet border-violet-border text-[10px]">Bundle ({items.length})</Badge>}
                                    <button
                                      onClick={() => editShopeeMapping(m.id, m.skuInduk, m.namaVariasi)}
                                      className="shrink-0 flex items-center justify-center h-6 px-2 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-xs gap-1"
                                      title="Edit mapping"
                                    >
                                      <Pencil className="h-3 w-3" />Edit
                                    </button>
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="text-sm">{idx === 0 ? (m.namaVariasi || "-") : ""}</TableCell>
                              <TableCell className="text-sm">
                                {idx === 0 ? (m.warehouse?.name ?? <span className="text-warning">Belum diset</span>) : ""}
                              </TableCell>
                              <TableCell className="font-mono text-xs text-primary">{m.product.sku}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{m.product.name}</TableCell>
                              <TableCell className="text-center"><Badge variant="secondary">{m.qtyPerOrder}</Badge></TableCell>
                              <TableCell>
                                <Button variant="ghost" size="sm" onClick={() => deleteShopeeMapping(m.id, m.skuInduk, m.namaVariasi)} className="text-danger hover:text-danger"><Trash2 className="h-4 w-4" /></Button>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                );
              })()}
            </CardContent>
          </Card>
        )
      ) : tab === "unmapped" ? (
        /* SCALEV UNMAPPED TAB */
        activeUnmatchedItems.length === 0 ? (
          <Card className="border-border/60">
            <CardContent className="py-12 text-center">
              <Upload className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
              <p className="font-medium">Belum ada item yang perlu di-mapping</p>
              <p className="text-sm text-muted-foreground mt-1">
                Upload file CSV dari Scalev untuk melihat item yang belum di-mapping
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card className="border-border/60">
            <CardHeader>
              <CardTitle className="text-base">
                Item Belum Mapping ({filteredUnmatched.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="max-h-[600px] min-h-[360px] overflow-auto rounded-md border border-border/40">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent bg-muted/30">
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[40%]">Item Name (Scalev)</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[40%]">Pilih Produk</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[12%]">Qty/Order</TableHead>
                      <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-[8%]">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredUnmatched.map((itemName) => {
                      const filtered = getFilteredProducts(itemName);
                      const isOpen = activeDropdown === itemName;
                      const stagedItems = staged[itemName] ?? [];

                      return (
                        <TableRow key={itemName} className="hover:bg-muted/30">
                          <TableCell className="font-medium text-sm align-top py-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{itemName}</span>
                              <button
                                onClick={() => openAddDialog(itemName)}
                                className="shrink-0 flex items-center justify-center h-6 w-6 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                                title="Tambah SKU baru"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                              {(() => {
                                const p = pendingCounts[itemName.toLowerCase().trim()];
                                if (!p || p.rows === 0) return null;
                                return (
                                  <Badge
                                    className="bg-info-muted text-info hover:bg-info-muted border-info-border text-[10px]"
                                    title={`${p.rows} row sales pending — akan auto-import (total ${p.totalQty} qty raw) saat item ini di-mapping`}
                                  >
                                    📦 {p.rows} pending
                                  </Badge>
                                );
                              })()}
                            </div>
                            {/* Show staged products (not yet saved) */}
                            {stagedItems.length > 0 && (
                              <div className="mt-2 space-y-1">
                                {stagedItems.map((s) => (
                                  <div key={s.productId} className="flex items-center gap-1.5 text-xs bg-warning-muted border border-warning-border rounded px-2 py-1">
                                    <span className="font-mono text-primary">{s.sku}</span>
                                    <span className="text-muted-foreground truncate">{s.name}</span>
                                    <Badge variant="secondary" className="text-[10px] ml-auto shrink-0">×{s.qtyPerOrder}</Badge>
                                    <button onClick={() => unstageProduct(itemName, s.productId)} className="text-danger/70 hover:text-danger shrink-0"><Trash2 className="h-3 w-3" /></button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="align-top py-3">
                            <div className="relative">
                              <Input
                                placeholder="Ketik SKU atau nama produk..."
                                value={productSearch[itemName] ?? ""}
                                onChange={(e) => {
                                  setProductSearch((s) => ({ ...s, [itemName]: e.target.value }));
                                  setActiveDropdown(itemName);
                                }}
                                onFocus={() => setActiveDropdown(itemName)} onBlur={() => setTimeout(() => setActiveDropdown(null), 200)}
                                className="h-9 text-sm"
                              />
                              {isOpen && (
                                <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-auto">
                                  {filtered.length === 0 ? (
                                    <div className="p-3 text-sm text-muted-foreground">Tidak ditemukan</div>
                                  ) : (
                                    filtered.map((p) => {
                                      const alreadyStaged = stagedItems.some((s) => s.productId === p.id);
                                      return (
                                        <button
                                          key={p.id}
                                          className={`w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/30 last:border-0 ${alreadyStaged ? "opacity-40" : ""}`}
                                          onClick={() => {
                                            if (alreadyStaged) return;
                                            if (channel === "gudang") saveGudangMapping(itemName, p.id);
                                            else stageProduct(itemName, p);
                                          }}
                                          disabled={saving[itemName] || alreadyStaged}
                                        >
                                          <span className="font-mono text-xs text-primary shrink-0">{p.sku}</span>
                                          <span className="truncate text-muted-foreground">{p.name}</span>
                                          {alreadyStaged && <Check className="h-3 w-3 text-success ml-auto shrink-0" />}
                                        </button>
                                      );
                                    })
                                  )}
                                </div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="align-top py-3">
                            <Input
                              type="number"
                              min={1}
                              value={qtyInputs[itemName] ?? 1}
                              onChange={(e) =>
                                setQtyInputs((s) => ({
                                  ...s,
                                  [itemName]: parseInt(e.target.value) || 1,
                                }))
                              }
                              className="h-9 w-20 text-sm text-center"
                            />
                          </TableCell>
                          <TableCell className="align-top py-3">
                            <div className="flex flex-col gap-1">
                              {stagedItems.length > 0 && (
                                <Button
                                  size="sm"
                                  onClick={() => commitMapping(itemName)}
                                  disabled={saving[itemName]}
                                  className="text-xs"
                                >
                                  {saving[itemName] ? "..." : <><Check className="mr-1 h-3 w-3" />Simpan</>}
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  if (channel === "gudang") setUnmatchedGudangItems((prev) => prev.filter((n) => n !== itemName));
                                  else if (channel === "mengantar") setUnmatchedMengantarItems((prev) => prev.filter((n) => n !== itemName));
                                  else setUnmatchedItems((prev) => prev.filter((n) => n !== itemName));
                                  setStaged((prev) => { const next = { ...prev }; delete next[itemName]; return next; });
                                }}
                                className="text-muted-foreground"
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        )
      ) : (
        /* MAPPED TAB */
        <Card className="border-border/60">
          <CardHeader>
            <CardTitle className="text-base">
              Mapping Tersimpan ({channel === "gudang" ? gudangMappings.length : filteredMappings.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {channel === "gudang" ? (
              gudangMappings.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">Belum ada mapping gudang</div>
              ) : (
                <div className="max-h-[600px] overflow-auto rounded-md border border-border/40">
                  <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent bg-muted/30">
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU Gudang</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU StockPilot</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Produk</TableHead>
                        <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-16">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {gudangMappings.map((m) => (
                        <TableRow key={m.id} className="hover:bg-muted/30">
                          <TableCell className="font-mono text-xs text-warning">{m.gudangSku}</TableCell>
                          <TableCell className="font-mono text-xs text-primary">{m.product.sku}</TableCell>
                          <TableCell className="text-sm text-muted-foreground">{m.product.name}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => editGudangMapping(m.id, m.gudangSku)}
                                className="shrink-0 flex items-center justify-center h-6 px-2 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-xs gap-1"
                                title="Edit mapping"
                              >
                                <Pencil className="h-3 w-3" />Edit
                              </button>
                              <Button variant="ghost" size="sm" onClick={() => deleteGudangMapping(m.id, m.gudangSku)} className="text-danger hover:text-danger"><Trash2 className="h-4 w-4" /></Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )
            ) : filteredMappings.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground">
                Belum ada mapping tersimpan
              </div>
            ) : (() => {
              // Group mappings by itemName
              const grouped = new Map<string, Mapping[]>();
              for (const m of filteredMappings) {
                const existing = grouped.get(m.itemName);
                if (existing) existing.push(m);
                else grouped.set(m.itemName, [m]);
              }
              const visibleItemNames = [...grouped.keys()];
              const allSelected = visibleItemNames.length > 0 && visibleItemNames.every((n) => selectedItemNames.has(n));
              const someSelected = !allSelected && visibleItemNames.some((n) => selectedItemNames.has(n));
              const toggleAllVisible = () => {
                setSelectedItemNames((prev) => {
                  const next = new Set(prev);
                  if (allSelected) {
                    for (const n of visibleItemNames) next.delete(n);
                  } else {
                    for (const n of visibleItemNames) next.add(n);
                  }
                  return next;
                });
              };
              return (
                <>
                  {selectedItemNames.size > 0 && (
                    <div className="mb-3 flex items-center gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2">
                      <span className="text-sm font-medium">{selectedItemNames.size} item dipilih</span>
                      <Button size="sm" onClick={openBulkDialog} className="text-xs gap-1">
                        <Plus className="h-3 w-3" />Tambah SKU ke item terpilih
                      </Button>
                      <Button variant="ghost" size="sm" onClick={clearSelection} className="text-xs ml-auto">
                        <X className="h-3 w-3 mr-1" />Batalkan pilihan
                      </Button>
                    </div>
                  )}
                  <div className="max-h-[600px] overflow-auto rounded-md border border-border/40">
                    <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent bg-muted/30">
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-10">
                            <input
                              type="checkbox"
                              aria-label="Pilih semua item terlihat"
                              checked={allSelected}
                              ref={(el) => { if (el) el.indeterminate = someSelected; }}
                              onChange={toggleAllVisible}
                              className="h-4 w-4 cursor-pointer accent-primary"
                            />
                          </TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Item Name (Scalev)</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">SKU</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm">Nama Produk</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm text-center">Qty/Order</TableHead>
                          <TableHead className="sticky top-0 bg-muted/80 backdrop-blur-sm w-16">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...grouped.entries()].map(([itemName, items]) =>
                          items.map((m, idx) => (
                            <TableRow key={m.id} className="hover:bg-muted/30">
                              <TableCell className="align-top">
                                {idx === 0 && (
                                  <input
                                    type="checkbox"
                                    aria-label={`Pilih ${itemName}`}
                                    checked={selectedItemNames.has(itemName)}
                                    onChange={() => toggleItemSelection(itemName)}
                                    className="h-4 w-4 cursor-pointer accent-primary"
                                  />
                                )}
                              </TableCell>
                              <TableCell className="text-sm">
                                {idx === 0 && (
                                  <div className="flex items-center gap-1.5">
                                    <span>{m.itemName}</span>
                                    {items.length > 1 && <Badge className="bg-violet-muted text-violet border-violet-border text-[10px]">Bundle ({items.length})</Badge>}
                                    <button
                                      onClick={() => editMapping(itemName)}
                                      className="shrink-0 flex items-center justify-center h-6 px-2 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors text-xs gap-1"
                                      title="Edit mapping"
                                    >
                                      <Pencil className="h-3 w-3" />Edit
                                    </button>
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="font-mono text-xs text-primary">{m.product.sku}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{m.product.name}</TableCell>
                              <TableCell className="text-center">
                                <Badge variant="secondary">{m.qtyPerOrder}</Badge>
                              </TableCell>
                              <TableCell>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => deleteMapping(m.id, m.itemName)}
                                  className="text-danger hover:text-danger"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </>
              );
            })()}
          </CardContent>
        </Card>
      )}

      {/* Quick Add Product Dialog */}
      {addDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setAddDialog(null)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-1">Tambah Produk Baru</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Untuk item: <span className="font-medium text-foreground">{addDialog}</span>
            </p>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>Kategori *</Label>
                <Select value={addCategory} onValueChange={(v) => setAddCategory(v ?? "")}>
                  <SelectTrigger>
                    <SelectValue placeholder="Pilih kategori" />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((cat) => (
                      <SelectItem key={cat.code} value={cat.label}>
                        {cat.label} ({cat.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>SKU *</Label>
                <div className="flex gap-1 items-center">
                  {addSkuPrefix && (
                    <span className="text-sm font-semibold text-success bg-success-muted border border-success-border rounded px-2 py-1.5 whitespace-nowrap">
                      {addSkuPrefix}-
                    </span>
                  )}
                  <Input
                    value={addSkuSuffix}
                    onChange={(e) => setAddSkuSuffix(e.target.value.toUpperCase())}
                    placeholder="KODE-PRODUK"
                  />
                </div>
                {addFullSku && (
                  <p className="text-xs text-muted-foreground">SKU: <strong>{addFullSku}</strong></p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>Nama Produk *</Label>
                <Input
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="Nama produk"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <Button
                  onClick={handleQuickAdd}
                  disabled={addSaving || !addFullSku || !addName || !addCategory}
                  className="flex-1"
                >
                  {addSaving ? "Menyimpan..." : "Tambah & Mapping"}
                </Button>
                <Button variant="outline" onClick={() => setAddDialog(null)}>Batal</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk-Add SKU Dialog (Scalev mapped tab) */}
      {bulkDialogOpen && (() => {
        const itemNames = Array.from(selectedItemNames);
        const q = bulkProductSearch.toLowerCase().trim();
        const filteredProducts = q
          ? products.filter((p) => p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 30)
          : products.slice(0, 30);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={closeBulkDialog}>
            <div className="bg-card rounded-xl shadow-xl w-full max-w-2xl mx-4 p-6 max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-bold mb-1">Tambah SKU ke {itemNames.length} item terpilih</h3>
              <p className="text-sm text-muted-foreground mb-4">
                SKU yang ditambah akan di-append ke setiap item — mapping existing tetap aman.
              </p>

              {/* Daftar item terpilih */}
              <div className="space-y-1.5 mb-4">
                <Label className="text-xs">Item terpilih</Label>
                <div className="flex flex-wrap gap-1 max-h-24 overflow-auto rounded-md border border-border/40 bg-muted/20 p-2">
                  {itemNames.map((name) => (
                    <Badge key={name} variant="secondary" className="text-[11px] font-normal">{name}</Badge>
                  ))}
                </div>
              </div>

              {/* Product picker */}
              <div className="space-y-1.5 mb-4">
                <Label className="text-xs">Pilih produk untuk ditambahkan</Label>
                <div className="relative">
                  <Input
                    placeholder="Ketik SKU atau nama produk..."
                    value={bulkProductSearch}
                    onChange={(e) => { setBulkProductSearch(e.target.value); setBulkDropdownOpen(true); }}
                    onFocus={() => setBulkDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setBulkDropdownOpen(false), 200)}
                    className="h-9 text-sm"
                  />
                  {bulkDropdownOpen && (
                    <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-56 overflow-auto">
                      {filteredProducts.length === 0 ? (
                        <div className="p-3 text-sm text-muted-foreground">Tidak ditemukan</div>
                      ) : filteredProducts.map((p) => {
                        const alreadyStaged = bulkStaged.some((s) => s.productId === p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`w-full text-left px-3 py-2 text-sm hover:bg-muted/50 flex items-center gap-2 border-b border-border/30 last:border-0 ${alreadyStaged ? "opacity-40" : ""}`}
                            onClick={() => { if (!alreadyStaged) stageBulkProduct(p); }}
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

              {/* Staged SKUs */}
              <div className="space-y-1.5 mb-4">
                <Label className="text-xs">SKU yang akan ditambahkan ({bulkStaged.length})</Label>
                {bulkStaged.length === 0 ? (
                  <div className="rounded-md border border-dashed border-border/40 py-4 text-center text-xs text-muted-foreground">
                    Belum ada SKU dipilih
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {bulkStaged.map((s) => (
                      <div key={s.productId} className="flex items-center gap-2 rounded-md border border-warning-border bg-warning-muted px-2 py-1.5">
                        <span className="font-mono text-xs text-primary shrink-0">{s.sku}</span>
                        <span className="text-xs text-muted-foreground truncate flex-1">{s.name}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <Label className="text-[11px] text-muted-foreground">Qty</Label>
                          <Input
                            type="number"
                            min={1}
                            value={s.qtyPerOrder}
                            onChange={(e) => updateBulkStagedQty(s.productId, parseInt(e.target.value) || 1)}
                            className="h-7 w-14 text-xs text-center"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => unstageBulkProduct(s.productId)}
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

              {bulkStaged.length > 0 && itemNames.length > 0 && (
                <p className="text-xs text-muted-foreground mb-3">
                  Total: {bulkStaged.length} SKU × {itemNames.length} item = <span className="font-medium text-foreground">{bulkStaged.length * itemNames.length} mapping</span> akan diproses.
                </p>
              )}

              <div className="flex items-center gap-2">
                <Button
                  onClick={commitBulkMapping}
                  disabled={bulkSaving || bulkStaged.length === 0}
                  className="flex-1"
                >
                  {bulkSaving ? "Menyimpan..." : <><Check className="mr-1 h-4 w-4" />Simpan</>}
                </Button>
                <Button variant="outline" onClick={closeBulkDialog} disabled={bulkSaving}>Batal</Button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

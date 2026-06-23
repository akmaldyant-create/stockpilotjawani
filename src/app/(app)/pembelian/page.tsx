"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSession } from "next-auth/react";
import { useDebounce } from "@/hooks/use-debounce";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  ShoppingCart, Check, X, Search,
  CheckSquare, Square, ChevronRight, ChevronLeft, Plus,
  Wallet, ImageIcon, ExternalLink,
} from "lucide-react";
import { toast } from "sonner";

// ---- Types ----

interface RopItem {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  smartAvg: number;
  rop: number;
  orderQty: number;
  poActiveQty: number;
  poPendingQty: number;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  momentum: string;
  leadTimeDays: number;
}

interface POItem {
  id: string;
  productId: string;
  quantity: number;
  buyPrice: number;
  adjustedPrice: number | null;
  receivedQty: number | null;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED";
  approvedQty: number | null;
  rejectNote: string | null;
  product: { id: string; sku: string; name: string; category: string | null };
}

interface SupplierType {
  id: string;
  name: string;
  contact: string | null;
}

interface LastSupplierInfo {
  supplierId: string;
  supplierName: string | null;
  lastBuyPrice: number;
  lastDate: string;
}

interface PurchaseOrder {
  id: string;
  poNumber: string;
  source: string;
  shopeeOrderNo: string | null;
  supplierId: string | null;
  warehouseId: string | null;
  supplier: SupplierType | null;
  warehouse: { id: string; name: string } | null;
  note: string | null;
  status: "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID" | "RECEIVED" | "CANCELLED";
  orderDate: string;
  receivedDate: string | null;
  totalInvoice: number | null;
  invoiceImageUrl: string | null;
  paymentProofUrl: string | null;
  items: POItem[];
}

type Tab = "perlu-beli" | "sudah-beli" | "diterima" | "supplier";

interface SupplierDetail {
  id: string;
  name: string;
  contact: string | null;
  shopeeUrl: string | null;
  note: string | null;
  _count: { purchaseOrders: number };
}

interface SupplierSkuDetail {
  sku: string;
  name: string;
  category: string | null;
  totalQty: number;
  avgPrice: number;
  lastPrice: number;
  lastDate: string;
  orderCount: number;
}

interface SupplierRawPO {
  id: string;
  poNumber: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID" | "RECEIVED" | "CANCELLED";
  orderDate: string;
  receivedDate: string | null;
  totalInvoice: number | null;
  itemCount: number;
}

const sourceBadge: Record<string, { label: string; className: string }> = {
  shopee: { label: "Shopee", className: "bg-orange-muted text-orange hover:bg-orange-muted border-orange-border" },
  wa: { label: "WA Langganan", className: "bg-success-muted text-success hover:bg-success-muted border-success-border" },
};

import { formatDate, formatRp } from "@/lib/format";

function extractShopeeUsername(url: string): string | null {
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    if (!u.hostname.includes("shopee")) return null;
    const path = u.pathname.replace(/^\//, "").split("/")[0];
    return path || null;
  } catch { return null; }
}

function poTotalBuy(po: PurchaseOrder) {
  return po.items.reduce((s, i) => s + i.buyPrice * i.quantity, 0);
}

function poTotalQty(po: PurchaseOrder) {
  return po.items.reduce((s, i) => s + i.quantity, 0);
}

// Format rupiah ringkas untuk stat kecil: 38,5jt / 1,2 M / 540rb
function rpShort(n: number) {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(".", ",") + " M";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(".", ",") + "jt";
  if (n >= 1e3) return Math.round(n / 1e3) + "rb";
  return String(Math.round(n));
}

// ---- Component ----

// Default date range for PO list filter: last 90 days up to today
function defaultDateFrom(): string {
  const d = new Date();
  d.setDate(d.getDate() - 90);
  return d.toISOString().split("T")[0];
}
function todayStr(): string {
  return new Date().toISOString().split("T")[0];
}

const PO_PAGE_SIZE = 50;

export default function PembelianPage() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const isOwner = role === "OWNER";
  const isFinance = role === "FINANCE";
  const [tab, setTab] = useState<Tab>("perlu-beli");
  const [ropData, setRopData] = useState<RopItem[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersTotalPages, setOrdersTotalPages] = useState(1);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [poStats, setPoStats] = useState<{ pendingApproval: number; approved: number; ordered: number; paid: number; received: number; active: number }>({ pendingApproval: 0, approved: 0, ordered: 0, paid: 0, received: 0, active: 0 });
  // Hitungan PO yang IKUT filter (tanggal/search/gudang) — khusus angka di sub-tab Status PO Aktif.
  const [poStatsFiltered, setPoStatsFiltered] = useState<{ pendingApproval: number; approved: number; ordered: number; paid: number; received: number; active: number }>({ pendingApproval: 0, approved: 0, ordered: 0, paid: 0, received: 0, active: 0 });
  const [activeStatusFilter, setActiveStatusFilter] = useState<"all" | "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID">("all");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [dateFrom, setDateFrom] = useState<string>(defaultDateFrom);
  const [dateTo, setDateTo] = useState<string>(todayStr);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 400);

  // FINANCE: default ke tab Belum Bayar (sekali, pas role kebaca)
  const financeInitRef = useRef(false);
  useEffect(() => {
    if (isFinance && !financeInitRef.current) {
      financeInitRef.current = true;
      setTab("sudah-beli");
      setActiveStatusFilter("ORDERED");
    }
  }, [isFinance]);

  // Suppliers & Warehouses
  const [suppliers, setSuppliers] = useState<SupplierType[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [lastSuppliers, setLastSuppliers] = useState<Record<string, LastSupplierInfo>>({});

  // Multi-select
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Bulk buy dialog
  const [bulkDialog, setBulkDialog] = useState<RopItem[] | null>(null);
  const [bulkQtys, setBulkQtys] = useState<Record<string, string>>({});
  const [bulkPrices, setBulkPrices] = useState<Record<string, string>>({});
  const [buyShopeeNo, setBuyShopeeNo] = useState("");
  const [buyInvoice, setBuyInvoice] = useState("");
  const [buySource, setBuySource] = useState("shopee");
  const [buySupplierId, setBuySupplierId] = useState("");
  const [buyWarehouseId, setBuyWarehouseId] = useState("");
  const [buyNote, setBuyNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [showNewSupplier, setShowNewSupplier] = useState(false);
  const [buySupplierSearch, setBuySupplierSearch] = useState("");
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);

  // Expand row
  const [expandedPO, setExpandedPO] = useState<string | null>(null);

  // Order-details dialog (OWNER, APPROVED→ORDERED): isi harga + invoice + No.Shopee
  const [orderDialog, setOrderDialog] = useState<PurchaseOrder | null>(null);
  const [orderShopeeNo, setOrderShopeeNo] = useState("");
  const [orderPrices, setOrderPrices] = useState<Record<string, string>>({});
  const [orderInvoice, setOrderInvoice] = useState("");
  const [orderLinks, setOrderLinks] = useState<Record<string, string>>({}); // productId → URL produk (Shopee/link pertama)

  // Bayar dialog (FINANCE/OWNER, ORDERED→PAID)
  const [payDialog, setPayDialog] = useState<PurchaseOrder | null>(null);
  const [payProofFile, setPayProofFile] = useState<File | null>(null);
  const [payProofPreview, setPayProofPreview] = useState<string | null>(null);

  // Image preview lightbox
  const [imagePreview, setImagePreview] = useState<{ url: string; title: string } | null>(null);

  // Receive dialog
  const [receiveDialog, setReceiveDialog] = useState<PurchaseOrder | null>(null);
  const [receiveWarehouseId, setReceiveWarehouseId] = useState("");
  const [receiveQtys, setReceiveQtys] = useState<Record<string, string>>({});
  const [receiveNote, setReceiveNote] = useState("");

  // Buy links popup state
  const [buyLinksProduct, setBuyLinksProduct] = useState<{ id: string; name: string } | null>(null);
  const [buyLinks, setBuyLinks] = useState<{ id: string; label: string; url: string }[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState("");
  const [newLinkUrl, setNewLinkUrl] = useState("");
  const [buyLinksLoading, setBuyLinksLoading] = useState(false);
  const [buyLinksCount, setBuyLinksCount] = useState<Record<string, number>>({});

  // Manual PO picker state
  const [manualPicker, setManualPicker] = useState(false);
  const [manualSearch, setManualSearch] = useState("");
  const [manualSelected, setManualSelected] = useState<Map<string, number>>(new Map()); // productId → qty

  // Supplier tab state
  const [expandedSupplier, setExpandedSupplier] = useState<string | null>(null);
  const [supplierSkus, setSupplierSkus] = useState<Record<string, SupplierSkuDetail[]>>({});
  const [supplierRawPOs, setSupplierRawPOs] = useState<Record<string, SupplierRawPO[]>>({});
  const [supplierLeadTimes, setSupplierLeadTimes] = useState<Record<string, { avg: number | null; sampleCount: number }>>({});
  // Flag: sudah bulk-hydrate supplier SKUs untuk support client-side search by product
  const supplierSkusHydratedRef = useRef(false);
  const [editSupplier, setEditSupplier] = useState<SupplierDetail | null>(null);
  const [editName, setEditName] = useState("");
  const [editContact, setEditContact] = useState("");
  const [editShopeeUrl, setEditShopeeUrl] = useState("");
  const [editNote, setEditNote] = useState("");

  async function fetchWithRetry(url: string, retries = 3): Promise<Response> {
    for (let i = 0; i < retries; i++) {
      try {
        const res = await fetch(url);
        if (res.ok) return res;
      } catch { /* retry */ }
      if (i < retries - 1) await new Promise(r => setTimeout(r, 500 * (i + 1)));
    }
    return fetch(url);
  }

  const fetchPoStats = useCallback(async () => {
    try {
      const res = await fetch("/api/purchase-orders/stats");
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.active === "number" && typeof data.received === "number") {
          setPoStats(data);
        }
      }
    } catch { /* ignore */ }
  }, []);

  // Angka sub-tab Status yang ikut filter aktif (tanggal/search/gudang).
  const fetchPoStatsFiltered = useCallback(async () => {
    try {
      const params = new URLSearchParams({ dateFrom, dateTo });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (warehouseFilter) params.set("warehouseId", warehouseFilter);
      const res = await fetch(`/api/purchase-orders/stats?${params}`);
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.active === "number" && typeof data.received === "number") {
          setPoStatsFiltered(data);
        }
      }
    } catch { /* ignore */ }
  }, [dateFrom, dateTo, debouncedSearch, warehouseFilter]);

  const fetchOrders = useCallback(async () => {
    // Only fetch for PO tabs
    if (tab !== "sudah-beli" && tab !== "diterima") return;
    setOrdersLoading(true);
    try {
      let statuses: string;
      if (tab === "diterima") {
        statuses = "RECEIVED";
      } else if (activeStatusFilter === "all") {
        statuses = "PENDING_APPROVAL,APPROVED,ORDERED,PAID";
      } else {
        statuses = activeStatusFilter;
      }
      const params = new URLSearchParams({
        statuses,
        page: String(ordersPage),
        limit: String(PO_PAGE_SIZE),
        dateFrom,
        dateTo,
      });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (tab === "sudah-beli" && warehouseFilter) params.set("warehouseId", warehouseFilter);
      const res = await fetchWithRetry(`/api/purchase-orders?${params}`);
      const data = await res.json();
      if (data && Array.isArray(data.data)) {
        setOrders(data.data);
        setOrdersTotal(data.total ?? 0);
        setOrdersTotalPages(data.totalPages ?? 1);
      }
    } catch {
      toast.error("Gagal memuat PO");
    }
    setOrdersLoading(false);
  }, [tab, ordersPage, dateFrom, dateTo, debouncedSearch, activeStatusFilter, warehouseFilter]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      // Fetch light APIs first
      const [suppRes, whRes] = await Promise.all([
        fetchWithRetry("/api/suppliers"),
        fetchWithRetry("/api/warehouses"),
      ]);
      const suppJson = await suppRes.json();
      const whJson = await whRes.json();
      if (Array.isArray(suppJson)) setSuppliers(suppJson);
      if (Array.isArray(whJson)) setWarehouses(whJson);

      // PO stats in parallel (independent of filters)
      fetchPoStats();

      // ROP data (for Perlu Beli tab)
      const ropRes = await fetchWithRetry("/api/rop");
      const ropJson = await ropRes.json();
      if (ropJson && Array.isArray(ropJson.items)) setRopData(ropJson.items);

      const lsRes = await fetchWithRetry("/api/products/last-suppliers");
      const lsJson = await lsRes.json();
      if (lsJson && typeof lsJson === "object" && !Array.isArray(lsJson)) {
        setLastSuppliers(lsJson);
      }
    } catch {
      toast.error("Gagal memuat data");
    }
    setLoading(false);
  }, [fetchPoStats]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Fetch orders whenever filters/pagination/tab change
  useEffect(() => { fetchOrders(); }, [fetchOrders]);

  // Angka sub-tab Status ikut filter. Re-fetch saat filter berubah (identitas fetchPoStatsFiltered
  // ganti) ATAU setelah aksi PO (handler memanggil fetchPoStats → poStats berubah → ikut refresh).
  useEffect(() => { fetchPoStatsFiltered(); }, [fetchPoStatsFiltered, poStats]);

  // Reset page to 1 when filters or tab change (but not when page itself changes)
  const isFirstFilterChange = useRef(true);
  useEffect(() => {
    if (isFirstFilterChange.current) {
      isFirstFilterChange.current = false;
      return;
    }
    setOrdersPage(1);
  }, [tab, dateFrom, dateTo, debouncedSearch, activeStatusFilter, warehouseFilter]);

  const refreshRop = () => fetch("/api/rop").then(r => r.json()).then(d => { if (d && Array.isArray(d.items)) setRopData(d.items); });

  // Filtered data
  const needToBuy = useMemo(() => {
    let data = ropData.filter((r) => r.orderQty > 0);
    if (search) {
      const q = search.toLowerCase();
      data = data.filter((r) => r.sku.toLowerCase().includes(q) || r.name.toLowerCase().includes(q));
    }
    return data.sort((a, b) => b.orderQty - a.orderQty);
  }, [ropData, search]);

  // Group needToBuy by last supplier for quick per-supplier PO creation
  const groupedNeedToBuy = useMemo(() => {
    const groups = new Map<
      string,
      { supplierId: string | null; supplierName: string; items: RopItem[] }
    >();
    for (const item of needToBuy) {
      const last = lastSuppliers[item.productId];
      const key = last?.supplierId ?? "__none__";
      const name = last?.supplierName ?? "Belum ada supplier";
      if (!groups.has(key)) {
        groups.set(key, { supplierId: last?.supplierId ?? null, supplierName: name, items: [] });
      }
      groups.get(key)!.items.push(item);
    }
    // Sort: groups with supplier first (by item count desc), "none" group last
    return Array.from(groups.values()).sort((a, b) => {
      if (a.supplierId === null && b.supplierId !== null) return 1;
      if (b.supplierId === null && a.supplierId !== null) return -1;
      return b.items.length - a.items.length;
    });
  }, [needToBuy, lastSuppliers]);

  // Saat tab supplier dibuka, fetch SEMUA detail supplier dalam 1 request via
  // bulk endpoint. Menggantikan N+1 pattern lama (N parallel fetch per supplier).
  // Cuma jalan sekali per session — ada ref guard.
  useEffect(() => {
    if (tab !== "supplier" || suppliers.length === 0 || supplierSkusHydratedRef.current) return;
    supplierSkusHydratedRef.current = true;
    fetch("/api/suppliers/details-batch")
      .then((r) => r.json())
      .then(
        (data: Record<
          string,
          {
            purchasedSkus?: SupplierSkuDetail[];
            purchaseOrdersRaw?: SupplierRawPO[];
            avgLeadTimeDays?: number | null;
            leadTimeSampleCount?: number;
          }
        >) => {
          if (!data || typeof data !== "object") return;
          setSupplierSkus((prev) => {
            const next = { ...prev };
            for (const [id, payload] of Object.entries(data)) {
              next[id] = payload.purchasedSkus ?? [];
            }
            return next;
          });
          setSupplierRawPOs((prev) => {
            const next = { ...prev };
            for (const [id, payload] of Object.entries(data)) {
              next[id] = payload.purchaseOrdersRaw ?? [];
            }
            return next;
          });
          setSupplierLeadTimes((prev) => {
            const next = { ...prev };
            for (const [id, payload] of Object.entries(data)) {
              next[id] = {
                avg: typeof payload.avgLeadTimeDays === "number" ? payload.avgLeadTimeDays : null,
                sampleCount: typeof payload.leadTimeSampleCount === "number" ? payload.leadTimeSampleCount : 0,
              };
            }
            return next;
          });
        }
      )
      .catch(() => {
        // Bulk endpoint fail — reset flag supaya bisa retry next tab switch
        supplierSkusHydratedRef.current = false;
      });
  }, [tab, suppliers]);

  // Filter supplier list by search. Search mencocokkan:
  //  - nama supplier / kontak
  //  - SKU atau nama produk yang pernah dibeli dari supplier itu
  const filteredSuppliers = useMemo(() => {
    if (tab !== "supplier" || !search) return suppliers;
    const q = search.toLowerCase();
    return suppliers.filter((s) => {
      if (s.name.toLowerCase().includes(q)) return true;
      if (s.contact?.toLowerCase().includes(q)) return true;
      const skus = supplierSkus[s.id] ?? [];
      return skus.some(
        (sku) => sku.sku.toLowerCase().includes(q) || sku.name.toLowerCase().includes(q)
      );
    });
  }, [tab, search, suppliers, supplierSkus]);

  // PO list data is provided by server (already filtered + paginated).
  // `orders` state holds the current page for the active PO tab.

  // Selection
  function toggleSelect(productId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId); else next.add(productId);
      return next;
    });
  }

  // Pilih / batal semua item dalam satu grup supplier (pengganti tombol "Beli Semua").
  // Centang 1 grup lalu klik tombol "Beli" di atas → 1 PO untuk supplier itu.
  function toggleSelectGroup(items: RopItem[]) {
    const ids = items.map((i) => i.productId);
    const allOn = ids.every((id) => selected.has(id));
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOn) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return next;
    });
  }

  // Manual PO: convert selected products → RopItem format → open bulk dialog
  function confirmManualPicker() {
    if (manualSelected.size === 0) { toast.error("Pilih minimal 1 produk"); return; }
    const items: RopItem[] = [];
    for (const [productId, qty] of manualSelected) {
      const rop = ropData.find((r) => r.productId === productId);
      if (rop) {
        items.push({ ...rop, orderQty: qty });
      }
    }
    if (items.length === 0) { toast.error("Produk tidak ditemukan"); return; }
    setManualPicker(false);
    setManualSelected(new Map());
    setManualSearch("");
    openBulkDialog(items);
  }

  // Open bulk buy dialog
  async function openBulkDialog(items?: RopItem[], presetSupplierId?: string | null) {
    const targets = items ?? needToBuy.filter((r) => selected.has(r.productId));
    if (targets.length === 0) { toast.error("Pilih produk"); return; }

    // Auto-detect supplier: use preset if given, otherwise pick the most common
    // supplier across the selected items' purchase history.
    let autoSupplierId = presetSupplierId ?? "";
    if (!autoSupplierId) {
      const supplierCount = new Map<string, number>();
      for (const item of targets) {
        const last = lastSuppliers[item.productId];
        if (last?.supplierId) {
          supplierCount.set(last.supplierId, (supplierCount.get(last.supplierId) ?? 0) + 1);
        }
      }
      if (supplierCount.size > 0) {
        autoSupplierId = Array.from(supplierCount.entries()).sort((a, b) => b[1] - a[1])[0][0];
      }
    }

    setBulkDialog(targets);
    setBulkQtys(Object.fromEntries(targets.map((r) => [r.productId, String(r.orderQty)])));
    // Prefill harga dari harga beli terakhir (kalau ada) — OWNER tinggal sesuaikan ke harga CO Shopee.
    setBulkPrices(Object.fromEntries(targets.map((r) => {
      const last = lastSuppliers[r.productId]?.lastBuyPrice;
      return [r.productId, last ? String(last) : ""];
    })));
    setBuyShopeeNo("");
    setBuyInvoice("");
    setBuySource("shopee");
    setBuySupplierId(autoSupplierId);
    setBuyWarehouseId("");
    setBuyNote("");
    setShowNewSupplier(false);

    // Fetch buy-links count (hint).
    const linksCount: Record<string, number> = {};
    await Promise.all(
      targets.map(async (item) => {
        try {
          const res = await fetch(`/api/products/${item.productId}/buy-links`);
          const linksData = await res.json();
          linksCount[item.productId] = Array.isArray(linksData) ? linksData.length : 0;
        } catch { /* ignore */ }
      })
    );
    setBuyLinksCount(linksCount);
  }

  // Create new supplier inline
  async function handleCreateSupplier() {
    if (!newSupplierName.trim()) return;
    const shopeeUrl = newSupplierName.includes("shopee") ? newSupplierName : null;
    const name = extractShopeeUsername(newSupplierName) ?? newSupplierName.trim();
    try {
      const res = await fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, shopeeUrl }),
      });
      if (!res.ok) throw new Error();
      const sup = await res.json();
      setSuppliers((prev) => [...prev, sup].sort((a, b) => a.name.localeCompare(b.name)));
      setBuySupplierId(sup.id);
      setNewSupplierName("");
      setShowNewSupplier(false);
      toast.success(`Supplier "${sup.name}" ditambahkan`);
    } catch {
      toast.error("Gagal menambah supplier");
    }
  }

  // Submit bulk buy
  async function handleBulkBuy() {
    if (!bulkDialog) return;
    setSubmitting(true);
    try {
      const itemsPayload = bulkDialog
        .filter(item => parseInt(bulkQtys[item.productId] || "0") > 0)
        .map(item => ({
          productId: item.productId,
          quantity: parseInt(bulkQtys[item.productId]),
          buyPrice: parseFloat(bulkPrices[item.productId] || "0") || 0,
        }));

      if (itemsPayload.length === 0) { toast.error("Minimal 1 produk dengan qty > 0"); setSubmitting(false); return; }
      if (itemsPayload.some(i => !(i.buyPrice > 0))) { toast.error("Harga beli tiap SKU wajib diisi (> 0)"); setSubmitting(false); return; }
      if (buySource === "shopee" && !buyShopeeNo.trim()) { toast.error("No. Pesanan Shopee wajib diisi"); setSubmitting(false); return; }
      if (!(parseFloat(buyInvoice) > 0)) { toast.error("Total invoice wajib diisi (> 0)"); setSubmitting(false); return; }

      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: buySource,
          supplierId: buySupplierId || null,
          warehouseId: buyWarehouseId || null,
          note: buyNote || null,
          shopeeOrderNo: buySource === "shopee" ? buyShopeeNo.trim() : null,
          totalInvoice: parseFloat(buyInvoice) || 0,
          items: itemsPayload,
        }),
      });

      if (!res.ok) throw new Error();
      const newOrder = await res.json();

      setSelected(new Set());
      setBulkDialog(null);
      setTab("sudah-beli");
      setActiveStatusFilter("PENDING_APPROVAL");
      setOrdersPage(1);
      toast.success(`PO ${newOrder.poNumber} dibuat — menunggu approval (${itemsPayload.length} SKU)`);
      refreshRop();
      fetchPoStats();
      // fetchOrders will run automatically due to tab/page change
    } catch {
      toast.error("Gagal membuat PO");
    }
    setSubmitting(false);
  }

  // Receive PO
  async function handleReceive() {
    if (!receiveDialog) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/purchase-orders/${receiveDialog.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "RECEIVED",
          warehouseId: receiveWarehouseId || receiveDialog.warehouseId || null,
          receivedItems: receiveDialog.items.map(i => ({ id: i.id, receivedQty: parseInt(receiveQtys[i.id] ?? String(i.quantity)) })),
        }),
      });
      if (!res.ok) throw new Error();
      setReceiveDialog(null);
      toast.success(`PO ${receiveDialog.poNumber} diterima`);
      refreshRop();
      fetchOrders();
      fetchPoStats();
    } catch {
      toast.error("Gagal update PO");
    }
    setSubmitting(false);
  }

  // APPROVED → ORDERED: OWNER buka dialog isi harga + total invoice + No.Shopee
  async function openOrderDialog(po: PurchaseOrder) {
    setOrderDialog(po);
    setOrderShopeeNo(po.shopeeOrderNo ?? "");
    setOrderPrices(Object.fromEntries(po.items.map((i) => [i.id, i.buyPrice ? String(i.buyPrice) : ""])));
    setOrderInvoice(po.totalInvoice != null ? String(po.totalInvoice) : "");
    // Ambil buy-link per produk → pilih link Shopee (atau link pertama) buat nempel ke nama SKU
    setOrderLinks({});
    const links: Record<string, string> = {};
    await Promise.all(po.items.map(async (it) => {
      try {
        const res = await fetch(`/api/products/${it.productId}/buy-links`);
        const data: { label: string; url: string }[] = await res.json();
        if (Array.isArray(data) && data.length) {
          const pick = data.find((l) => /shopee/i.test(l.url) || /shopee/i.test(l.label)) ?? data[0];
          links[it.productId] = pick.url;
        }
      } catch { /* ignore */ }
    }));
    setOrderLinks(links);
  }

  async function handleSubmitOrder() {
    if (!orderDialog) return;
    if (orderDialog.source === "shopee" && !orderShopeeNo.trim()) {
      toast.error("No. Pesanan Shopee wajib diisi");
      return;
    }
    setSubmitting(true);
    try {
      const priceItems = orderDialog.items.map((i) => ({ id: i.id, buyPrice: parseFloat(orderPrices[i.id] || "0") || 0 }));
      const res = await fetch(`/api/purchase-orders/${orderDialog.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "ORDERED",
          shopeeOrderNo: orderDialog.source === "shopee" ? orderShopeeNo.trim() : null,
          priceItems,
          ...(orderInvoice.trim() !== "" ? { totalInvoice: orderInvoice } : {}),
        }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error); }
      setOrderDialog(null);
      toast.success(`PO ${orderDialog.poNumber} diorder — masuk Belum Bayar`);
      fetchOrders();
      fetchPoStats();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal menyimpan detail order");
    }
    setSubmitting(false);
  }

  // ORDERED → PAID: FINANCE/OWNER bayar (source WA wajib upload bukti dulu)
  async function handlePay() {
    if (!payDialog) return;
    if (payDialog.source === "wa" && !payProofFile && !payDialog.paymentProofUrl) {
      toast.error("Upload bukti bayar dulu untuk PO WA");
      return;
    }
    setSubmitting(true);
    try {
      if (payDialog.source === "wa" && payProofFile) {
        const fd = new FormData();
        fd.append("file", payProofFile);
        const up = await fetch(`/api/purchase-orders/${payDialog.id}/upload?kind=proof`, { method: "POST", body: fd });
        if (!up.ok) { const e = await up.json().catch(() => ({})); throw new Error(e.error ?? "Upload bukti gagal"); }
      }
      const res = await fetch(`/api/purchase-orders/${payDialog.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "PAID" }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error ?? "Gagal bayar"); }
      if (payProofPreview) URL.revokeObjectURL(payProofPreview);
      setPayDialog(null);
      setPayProofFile(null);
      setPayProofPreview(null);
      toast.success(`PO ${payDialog.poNumber} ditandai lunas`);
      fetchOrders();
      fetchPoStats();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal proses pembayaran");
    }
    setSubmitting(false);
  }

  // Cancel PO
  async function handleCancel(po: PurchaseOrder) {
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "CANCELLED" }),
      });
      if (!res.ok) throw new Error();
      toast.success("PO dibatalkan");
      refreshRop();
      fetchOrders();
      fetchPoStats();
    } catch {
      toast.error("Gagal batalkan PO");
    }
  }

  // (handleUploadPaymentProof & handleSaveInvoice dihapus — total invoice diisi di dialog Detail Order,
  // bukti bayar diupload di dialog Bayar)

  // Buy link functions
  async function openBuyLinks(productId: string, productName: string) {
    setBuyLinksProduct({ id: productId, name: productName });
    setBuyLinksLoading(true);
    setNewLinkLabel("");
    setNewLinkUrl("");
    try {
      const res = await fetch(`/api/products/${productId}/buy-links`);
      const data = await res.json();
      const links = Array.isArray(data) ? data : [];
      setBuyLinks(links);
      setBuyLinksCount((prev) => ({ ...prev, [productId]: links.length }));
    } catch { setBuyLinks([]); }
    setBuyLinksLoading(false);
  }

  async function addBuyLink() {
    if (!buyLinksProduct || !newLinkLabel.trim() || !newLinkUrl.trim()) return;
    try {
      const res = await fetch(`/api/products/${buyLinksProduct.id}/buy-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: newLinkLabel.trim(), url: newLinkUrl.trim() }),
      });
      if (!res.ok) throw new Error();
      const link = await res.json();
      setBuyLinks((prev) => [link, ...prev]);
      setBuyLinksCount((prev) => ({ ...prev, [buyLinksProduct.id]: (prev[buyLinksProduct.id] ?? 0) + 1 }));
      setNewLinkLabel("");
      setNewLinkUrl("");
      toast.success("Link ditambahkan");
    } catch { toast.error("Gagal menambah link"); }
  }

  async function deleteBuyLink(linkId: string) {
    if (!buyLinksProduct) return;
    try {
      await fetch(`/api/products/${buyLinksProduct.id}/buy-links?linkId=${linkId}`, { method: "DELETE" });
      setBuyLinks((prev) => prev.filter((l) => l.id !== linkId));
      setBuyLinksCount((prev) => ({ ...prev, [buyLinksProduct.id]: Math.max(0, (prev[buyLinksProduct.id] ?? 1) - 1) }));
    } catch { toast.error("Gagal menghapus"); }
  }

  // Supplier functions
  async function toggleSupplierExpand(supplierId: string) {
    if (expandedSupplier === supplierId) { setExpandedSupplier(null); return; }
    setExpandedSupplier(supplierId);
    if (!supplierSkus[supplierId]) {
      try {
        const res = await fetch(`/api/suppliers/${supplierId}`);
        const data = await res.json();
        setSupplierSkus((prev) => ({ ...prev, [supplierId]: data.purchasedSkus ?? [] }));
        setSupplierRawPOs((prev) => ({ ...prev, [supplierId]: data.purchaseOrdersRaw ?? [] }));
        setSupplierLeadTimes((prev) => ({
          ...prev,
          [supplierId]: {
            avg: typeof data.avgLeadTimeDays === "number" ? data.avgLeadTimeDays : null,
            sampleCount: typeof data.leadTimeSampleCount === "number" ? data.leadTimeSampleCount : 0,
          },
        }));
      } catch { /* ignore */ }
    }
  }

  function openEditSupplier(s: SupplierDetail) {
    setEditSupplier(s);
    setEditName(s.name);
    setEditContact(s.contact ?? "");
    setEditShopeeUrl(s.shopeeUrl ?? "");
    setEditNote(s.note ?? "");
  }

  async function handleSaveSupplier() {
    if (!editSupplier) return;
    setSubmitting(true);
    const isNew = !editSupplier.id;
    try {
      const res = await fetch("/api/suppliers", {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(isNew ? {} : { id: editSupplier.id }), name: editName, contact: editContact, shopeeUrl: editShopeeUrl, note: editNote }),
      });
      if (!res.ok) throw new Error();
      const result = await res.json();
      if (isNew) {
        setSuppliers((prev) => [...prev, result].sort((a, b) => a.name.localeCompare(b.name)));
        toast.success(`Supplier "${result.name}" ditambahkan`);
      } else {
        setSuppliers((prev) => prev.map((s) => s.id === result.id ? { ...s, ...result } : s));
        toast.success("Supplier diupdate");
      }
      setEditSupplier(null);
    } catch { toast.error("Gagal menyimpan"); }
    setSubmitting(false);
  }

  // Expandable PO row component
  const poStatusBadge: Record<string, { label: string; className: string; dotClass: string }> = {
    PENDING_APPROVAL: { label: "Menunggu Approval", className: "bg-violet-muted text-violet border-violet-border", dotClass: "bg-violet-solid" },
    APPROVED: { label: "Siap Diorder", className: "bg-indigo-muted text-indigo border-indigo-border", dotClass: "bg-indigo-solid" },
    ORDERED: { label: "Belum Bayar", className: "bg-info-muted text-info border-info-border", dotClass: "bg-info-solid" },
    PAID: { label: "Sudah Bayar", className: "bg-warning-muted text-warning border-warning-border", dotClass: "bg-warning-solid" },
    RECEIVED: { label: "Diterima", className: "bg-success-muted text-success border-success-border", dotClass: "bg-success-solid" },
    CANCELLED: { label: "Batal", className: "bg-neutral-muted text-muted-foreground border-neutral-border", dotClass: "bg-neutral-solid" },
  };

  // (handleMarkPaid dihapus — pembayaran sekarang lewat payDialog + handlePay)

  function PORow({ po, showActions }: { po: PurchaseOrder; showActions: boolean }) {
    const isExpanded = expandedPO === po.id;
    const totalBuy = poTotalBuy(po);
    const selisih = po.totalInvoice != null ? po.totalInvoice - totalBuy : null;
    const stBadge = poStatusBadge[po.status] ?? { label: po.status, className: "", dotClass: "bg-neutral-solid" };
    const srcBadge = sourceBadge[po.source];

    return (
      <>
        <TableRow
          className="hover:bg-muted/30 cursor-pointer border-border/40"
          onClick={() => setExpandedPO(isExpanded ? null : po.id)}
        >
          <TableCell className="w-8 text-center">
            <ChevronRight className={`h-4 w-4 text-muted-foreground transition-transform ${isExpanded ? "rotate-90" : ""}`} />
          </TableCell>
          <TableCell className="font-mono text-[11.5px] text-primary font-semibold">{po.poNumber}</TableCell>
          <TableCell>
            <Badge className={`${stBadge.className} gap-1.5`}>
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${stBadge.dotClass}`} />
              {stBadge.label}
            </Badge>
          </TableCell>
          <TableCell>
            <div className="font-semibold text-foreground">{po.supplier?.name ?? "—"}</div>
            {srcBadge && <Badge className={`${srcBadge.className} mt-0.5 text-[10px]`}>{srcBadge.label}</Badge>}
          </TableCell>
          <TableCell>{po.warehouse?.name ?? "-"}</TableCell>
          <TableCell className="text-right font-mono">{poTotalQty(po).toLocaleString()}</TableCell>
          <TableCell className="text-right font-mono font-semibold text-foreground">Rp {formatRp(po.totalInvoice ?? totalBuy)}</TableCell>
          <TableCell className="font-mono text-[11.5px] text-muted-foreground">
            {po.status === "RECEIVED" ? formatDate(po.receivedDate) : formatDate(po.orderDate)}
          </TableCell>
          {showActions && (
            <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
              <div className="flex gap-1 justify-end items-center pr-1">
                {po.invoiceImageUrl && (
                  <button
                    type="button"
                    onClick={() => setImagePreview({ url: po.invoiceImageUrl!, title: `Invoice ${po.poNumber}` })}
                    className="text-muted-foreground hover:text-primary p-1"
                    title="Lihat foto invoice"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                  </button>
                )}
                {po.paymentProofUrl && (
                  <button
                    type="button"
                    onClick={() => setImagePreview({ url: po.paymentProofUrl!, title: `Bukti Bayar ${po.poNumber}` })}
                    className="text-success hover:text-success p-1"
                    title="Lihat bukti bayar"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                  </button>
                )}
                {po.status === "APPROVED" && isOwner && (
                  <Button size="sm" className="font-semibold" onClick={() => openOrderDialog(po)} title="Isi detail order (No.Shopee, harga, total invoice)">
                    Isi Detail Order
                  </Button>
                )}
                {po.status === "ORDERED" && (isOwner || isFinance) && (
                  <Button size="sm" className="border-transparent bg-warning-solid text-white font-semibold shadow-none hover:bg-warning-solid/90" onClick={() => { setPayDialog(po); setPayProofFile(null); setPayProofPreview(null); }} title="Bayar pesanan">
                    Bayar
                  </Button>
                )}
                {po.status === "PAID" && isOwner && (
                  <Button size="sm" className="border-transparent bg-success-solid text-white font-semibold shadow-none hover:bg-success-solid/90" onClick={() => { setReceiveDialog(po); setReceiveWarehouseId(""); setReceiveQtys(Object.fromEntries(po.items.map(i => [i.id, String(i.quantity)]))); setReceiveNote(""); }} title="Terima barang">
                    Terima
                  </Button>
                )}
                {isOwner && po.status !== "RECEIVED" && po.status !== "CANCELLED" && (
                  <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => handleCancel(po)} title="Batalkan">
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </TableCell>
          )}
        </TableRow>
        {isExpanded && (
          <TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableCell colSpan={showActions ? 9 : 8} className="p-0">
              <div className="px-8 py-3">
                <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
                  <span>Tgl order: <b className="font-mono font-semibold text-foreground">{formatDate(po.orderDate)}</b></span>
                  {po.shopeeOrderNo && (
                    <span className="inline-flex items-center gap-1">
                      No. Pesanan Shopee: <span className="font-mono text-foreground">{po.shopeeOrderNo}</span>
                      <button onClick={() => { navigator.clipboard.writeText(po.shopeeOrderNo!); toast.success("Disalin"); }} className="text-muted-foreground hover:text-primary inline-flex" title="Copy">
                        <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
                      </button>
                    </span>
                  )}
                  {po.invoiceImageUrl && <span className="text-info">📎 Invoice terlampir</span>}
                  {po.paymentProofUrl && <span className="text-success">✓ Bukti bayar terlampir</span>}
                  {po.note && <span>Catatan: {po.note}</span>}
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border/40 text-xs text-muted-foreground">
                      <th className="text-left py-1.5 font-medium">SKU</th>
                      <th className="text-left py-1.5 font-medium">Nama</th>
                      <th className="text-right py-1.5 font-medium">Qty</th>
                      <th className="text-right py-1.5 font-medium">Harga Beli</th>
                      <th className="text-right py-1.5 font-medium">Subtotal</th>
                      {selisih != null && <th className="text-right py-1.5 font-medium">Harga Adjusted</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {po.items.map((item) => {
                      const subtotal = item.buyPrice * item.quantity;
                      const adjustedPrice = selisih != null && totalBuy > 0
                        ? item.buyPrice + (selisih * (subtotal / totalBuy)) / item.quantity
                        : null;
                      return (
                        <tr key={item.id} className="border-b border-border/20">
                          <td className="py-1.5 font-mono text-xs text-primary">{item.product.sku}</td>
                          <td className="py-1.5">{item.product.name}</td>
                          <td className="py-1.5 text-right">{item.quantity}</td>
                          <td className="py-1.5 text-right">Rp {formatRp(item.buyPrice)}</td>
                          <td className="py-1.5 text-right">Rp {formatRp(subtotal)}</td>
                          {adjustedPrice != null && (
                            <td className="py-1.5 text-right font-semibold">Rp {formatRp(adjustedPrice)}</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="text-xs font-semibold">
                      <td colSpan={4} className="py-1.5 text-right">Total Harga Beli:</td>
                      <td className="py-1.5 text-right">Rp {formatRp(totalBuy)}</td>
                      {selisih != null && <td></td>}
                    </tr>
                    {po.totalInvoice != null && (
                      <>
                        <tr className="text-xs font-semibold">
                          <td colSpan={4} className="py-1.5 text-right">Total Invoice:</td>
                          <td className="py-1.5 text-right">Rp {formatRp(po.totalInvoice)}</td>
                          {selisih != null && <td></td>}
                        </tr>
                        <tr className="text-xs font-semibold">
                          <td colSpan={4} className="py-1.5 text-right">Selisih:</td>
                          <td className={`py-1.5 text-right ${selisih! > 0 ? "text-danger" : selisih! < 0 ? "text-success" : ""}`}>
                            {selisih! > 0 ? "+" : ""}Rp {formatRp(selisih!)}
                          </td>
                          {selisih != null && <td></td>}
                        </tr>
                      </>
                    )}
                  </tfoot>
                </table>
              </div>
            </TableCell>
          </TableRow>
        )}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-3 md:h-full md:overflow-hidden">
      <div className="flex items-center gap-3">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">Pembelian</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5">Alur PO: Approval → Order → Bayar → Terima</p>
        </div>
        {!isFinance && (
          <Button
            onClick={() => { setManualPicker(true); setManualSearch(""); setManualSelected(new Map()); }}
            className="ml-auto h-9 px-4 text-[13px] font-semibold"
          >
            <Plus className="h-4 w-4 mr-1" />
            PO Manual
          </Button>
        )}
      </div>

      {/* Stat tiles */}
      <div className="grid gap-2.5 grid-cols-2 md:grid-cols-4">
        {([
          ["Perlu Beli", ropData.filter((r) => r.orderQty > 0).length, `${ropData.filter((r) => r.orderQty > 0).reduce((s, r) => s + r.orderQty, 0).toLocaleString()} unit disarankan`, "bg-danger-solid", "text-danger"],
          ["PO Aktif", poStats.pendingApproval + poStats.approved + poStats.active, "dalam proses", "bg-primary", "text-primary"],
          ["Belum Bayar", poStats.ordered, "menunggu pembayaran", "bg-info-solid", "text-info"],
          ["Diterima", poStats.received, "PO selesai", "bg-success-solid", "text-success"],
        ] as [string, number, string, string, string][]).map(([label, count, caption, barClass, numClass]) => (
          <div key={label} className="relative overflow-hidden rounded-xl bg-card px-4 py-3.5 ring-1 ring-border shadow-xs">
            <div className={`absolute left-0 top-0 h-full w-[3px] ${barClass}`} />
            <p className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">{label}</p>
            <p className={`mt-1 font-mono text-[25px] font-semibold leading-none ${numClass}`}>{count.toLocaleString()}</p>
            <p className="mt-1.5 font-mono text-[10.5px] text-muted-foreground">{caption}</p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 border-b border-border overflow-x-auto">
        {([
          ["perlu-beli", `Perlu Beli`, ropData.filter(r => r.orderQty > 0).length],
          ["sudah-beli", `PO Aktif`, poStats.pendingApproval + poStats.approved + poStats.active],
          ["diterima", `Diterima`, null],
          ["supplier", `Supplier`, suppliers.length],
        ] as [Tab, string, number | null][])
          .filter(([key]) => !isFinance || key === "sudah-beli" || key === "diterima")
          .map(([key, label, count]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`-mb-px h-[38px] shrink-0 border-b-2 px-3.5 text-[13px] font-semibold transition-colors ${
              tab === key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}{count != null ? <span className="ml-1.5 font-mono text-[11px]">{count}</span> : null}
          </button>
        ))}
      </div>

      {/* Toolbar per tab */}
      <div className="flex gap-2 items-center flex-wrap">
        <div className="relative flex-1 min-w-[140px] max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <Input placeholder="Cari SKU / nama / PO..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-7 h-8 text-[12px] rounded-lg bg-card" />
        </div>
        {tab === "perlu-beli" && (
          <div className="ml-auto flex items-center gap-2.5">
            <span className="font-mono text-[11.5px] text-muted-foreground">{selected.size} dipilih</span>
            <Button onClick={() => openBulkDialog()} disabled={selected.size === 0} size="sm" className="h-8 px-3.5 text-[12px] font-semibold">
              Buat PO{selected.size > 0 ? ` (${selected.size} SKU)` : ""}
            </Button>
          </div>
        )}
        {tab === "supplier" && (
          <Button size="sm" className="h-8 px-3 text-[12px] font-semibold" onClick={() => { setEditSupplier({ id: "", name: "", contact: null, shopeeUrl: null, note: null, _count: { purchaseOrders: 0 } }); setEditName(""); setEditContact(""); setEditShopeeUrl(""); setEditNote(""); }}>
            + Tambah Supplier
          </Button>
        )}
        {(tab === "sudah-beli" || tab === "diterima") && (
          <div className="flex items-center gap-1.5 ml-auto">
            <Label className="text-[11px] text-muted-foreground whitespace-nowrap">Tanggal:</Label>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-8 text-[11px] w-[120px] rounded-lg bg-card"
            />
            <span className="text-[11px] text-muted-foreground">—</span>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-8 text-[11px] w-[120px] rounded-lg bg-card"
            />
            <Button
              size="sm"
              variant="ghost"
              className="h-8 text-[11px] px-2"
              onClick={() => { setDateFrom(defaultDateFrom()); setDateTo(todayStr()); }}
              title="Reset ke 90 hari terakhir"
            >
              Reset
            </Button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="text-[13px] text-muted-foreground py-6 text-center">Memuat data...</div>
      ) : (
        <>
          {/* ===== TAB: PERLU BELI ===== */}
          {tab === "perlu-beli" && (
            <div className="flex flex-col gap-3 flex-1 min-h-0 overflow-auto pb-1">
              {needToBuy.length === 0 ? (
                <Card className="shrink-0">
                  <CardContent className="py-12 text-center text-[13px] text-muted-foreground">Semua stok tercukupi</CardContent>
                </Card>
              ) : (
                groupedNeedToBuy.map((group) => {
                  const groupKey = group.supplierId ?? "__none__";
                  const groupTotalQty = group.items.reduce((s, i) => s + i.orderQty, 0);
                  const groupAllSelected = group.items.every((i) => selected.has(i.productId));
                  return (
                    <div key={groupKey} className="shrink-0 overflow-hidden rounded-xl bg-card ring-1 ring-border shadow-xs">
                      {/* Supplier group header */}
                      <div
                        className="flex cursor-pointer items-center gap-2.5 border-b border-border/60 bg-muted px-4 py-2.5"
                        onClick={() => toggleSelectGroup(group.items)}
                      >
                        <span
                          className={`flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border text-[11px] ${
                            groupAllSelected ? "border-primary bg-primary text-white" : "border-border bg-card"
                          }`}
                        >
                          {groupAllSelected ? "✓" : ""}
                        </span>
                        <span className={`whitespace-nowrap text-[13px] font-bold ${group.supplierId ? "text-foreground" : "italic text-muted-foreground"}`}>
                          {group.supplierName}
                        </span>
                        <span className="ml-auto whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                          {group.items.length} SKU · {groupTotalQty.toLocaleString()} unit
                        </span>
                      </div>
                      <Table className="table-fixed [&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2.5">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent border-0">
                            <TableHead className="w-10"></TableHead>
                            <TableHead>Produk</TableHead>
                            <TableHead className="w-20 text-right">Stok</TableHead>
                            <TableHead className="w-20 text-right">WMA</TableHead>
                            <TableHead className="w-36 text-right">PO Aktif</TableHead>
                            <TableHead className="w-24 text-right">Order Qty</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {group.items.map((item) => {
                            const isSelected = selected.has(item.productId);
                            return (
                              <TableRow
                                key={item.productId}
                                className={`cursor-pointer border-t border-border/40 ${isSelected ? "bg-accent hover:bg-accent" : "hover:bg-muted/40"}`}
                                onClick={() => toggleSelect(item.productId)}
                              >
                                <TableCell className="pl-4">
                                  <span
                                    className={`flex h-[17px] w-[17px] items-center justify-center rounded-[5px] border text-[11px] ${
                                      isSelected ? "border-primary bg-primary text-white" : "border-border bg-card"
                                    }`}
                                  >
                                    {isSelected ? "✓" : ""}
                                  </span>
                                </TableCell>
                                <TableCell>
                                  <div className="font-semibold text-foreground">{item.name}</div>
                                  <div className="font-mono text-[10px] text-primary">{item.sku}</div>
                                </TableCell>
                                <TableCell className={`text-right font-mono ${item.totalStock === 0 ? "font-bold text-danger" : "font-semibold text-foreground"}`}>
                                  {item.totalStock.toLocaleString()}
                                </TableCell>
                                <TableCell className="text-right font-mono text-muted-foreground">{item.smartAvg.toFixed(1)}</TableCell>
                                <TableCell className="text-right">
                                  {item.poActiveQty > 0 || item.poPendingQty > 0 ? (
                                    <div className="flex items-center justify-end gap-1 flex-wrap">
                                      {item.poActiveQty > 0 && <Badge className="bg-warning-muted text-warning hover:bg-warning-muted border-warning-border font-mono text-[10.5px]">{item.poActiveQty}</Badge>}
                                      {item.poPendingQty > 0 && <Badge className="bg-info-muted text-info hover:bg-info-muted border-info-border font-mono text-[10.5px]" title="Sudah diajukan, menunggu approval">Diajukan {item.poPendingQty}</Badge>}
                                    </div>
                                  ) : <span className="text-muted-foreground">–</span>}
                                </TableCell>
                                <TableCell className="text-right font-mono font-bold text-danger">{item.orderQty.toLocaleString()}</TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* ===== TAB: PO AKTIF ===== */}
          {tab === "sudah-beli" && (
            <Card className="rounded-2xl flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-2.5 border-b flex-wrap">
                <span className="text-[11px] font-semibold text-muted-foreground">Status:</span>
                {([
                  ["all", `Semua`, poStatsFiltered.pendingApproval + poStatsFiltered.approved + poStatsFiltered.active, "bg-primary border-primary"],
                  ["PENDING_APPROVAL", `Menunggu`, poStatsFiltered.pendingApproval, "bg-violet-solid border-violet-solid"],
                  // "Siap Diorder" (APPROVED) cuma tampil buat PO lama — alur baru langsung ke Belum Bayar.
                  ...(poStatsFiltered.approved > 0 ? [["APPROVED", `Siap Diorder`, poStatsFiltered.approved, "bg-indigo-solid border-indigo-solid"]] : []),
                  ["ORDERED", `Belum Bayar`, poStatsFiltered.ordered, "bg-info-solid border-info-solid"],
                  ["PAID", `Sudah Bayar`, poStatsFiltered.paid, "bg-warning-solid border-warning-solid"],
                ] as ["all" | "PENDING_APPROVAL" | "APPROVED" | "ORDERED" | "PAID", string, number, string][]).map(([key, label, count, activeClass]) => {
                  const isActive = activeStatusFilter === key;
                  return (
                    <button
                      key={key}
                      onClick={() => setActiveStatusFilter(key)}
                      className={`h-7 whitespace-nowrap rounded-full border px-3 text-[11px] font-semibold transition-colors ${
                        isActive ? `${activeClass} text-white` : "border-border bg-card text-card-foreground hover:bg-muted"
                      }`}
                    >
                      {label} ({count.toLocaleString()})
                    </button>
                  );
                })}
                <select
                  className="ml-auto h-7 rounded-lg border border-input bg-card px-2 text-xs"
                  value={warehouseFilter}
                  onChange={(e) => setWarehouseFilter(e.target.value)}
                >
                  <option value="">Semua Gudang</option>
                  {warehouses.map((wh) => <option key={wh.id} value={wh.id}>{wh.name}</option>)}
                </select>
              </div>
              <div className="flex items-center justify-between px-4 py-2 border-b bg-muted/20 text-xs text-muted-foreground">
                <span>
                  {ordersTotal > 0
                    ? `${(ordersPage - 1) * PO_PAGE_SIZE + 1}–${Math.min(ordersPage * PO_PAGE_SIZE, ordersTotal)} dari ${ordersTotal.toLocaleString()} PO`
                    : "Tidak ada PO"}
                </span>
                {ordersTotalPages > 1 && (
                  <div className="flex gap-1 items-center">
                    <Button size="sm" variant="outline" className="h-7 px-2" disabled={ordersPage <= 1 || ordersLoading} onClick={() => setOrdersPage((p) => p - 1)}>
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </Button>
                    <span className="px-2">{ordersPage} / {ordersTotalPages}</span>
                    <Button size="sm" variant="outline" className="h-7 px-2" disabled={ordersPage >= ordersTotalPages || ordersLoading} onClick={() => setOrdersPage((p) => p + 1)}>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>
              <CardContent className="p-0 flex-1 overflow-auto" data-po-scroll>
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2.5">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="sticky top-0 z-10 bg-muted border-b w-8"></TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">No. PO</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Status</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Supplier</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Gudang</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Qty</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Total</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Tgl Pesan</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b text-right pr-4">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ordersLoading ? (
                      <TableRow><TableCell colSpan={9} className="text-center py-12 text-muted-foreground">Memuat...</TableCell></TableRow>
                    ) : orders.length === 0 ? (
                      <TableRow><TableCell colSpan={9} className="text-center py-12 text-muted-foreground">Tidak ada PO pada filter ini</TableCell></TableRow>
                    ) : orders.map((po) => <PORow key={po.id} po={po} showActions={true} />)}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {/* ===== TAB: DITERIMA ===== */}
          {tab === "diterima" && (
            <Card className="rounded-2xl flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2 border-b bg-muted/20 text-xs text-muted-foreground">
                <span>
                  {ordersTotal > 0
                    ? `${(ordersPage - 1) * PO_PAGE_SIZE + 1}–${Math.min(ordersPage * PO_PAGE_SIZE, ordersTotal)} dari ${ordersTotal.toLocaleString()} PO`
                    : "Tidak ada PO"}
                </span>
                {ordersTotalPages > 1 && (
                  <div className="flex gap-1 items-center">
                    <Button size="sm" variant="outline" className="h-7 px-2" disabled={ordersPage <= 1 || ordersLoading} onClick={() => setOrdersPage((p) => p - 1)}>
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </Button>
                    <span className="px-2">{ordersPage} / {ordersTotalPages}</span>
                    <Button size="sm" variant="outline" className="h-7 px-2" disabled={ordersPage >= ordersTotalPages || ordersLoading} onClick={() => setOrdersPage((p) => p + 1)}>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>
              <CardContent className="p-0 flex-1 overflow-auto">
                <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2.5">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="sticky top-0 z-10 bg-muted border-b w-8"></TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">No. PO</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Status</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Supplier</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Gudang</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Qty</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b text-right">Total</TableHead>
                      <TableHead className="sticky top-0 z-10 bg-muted border-b">Tgl Diterima</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ordersLoading ? (
                      <TableRow><TableCell colSpan={8} className="text-center py-12 text-muted-foreground">Memuat...</TableCell></TableRow>
                    ) : orders.length === 0 ? (
                      <TableRow><TableCell colSpan={8} className="text-center py-12 text-muted-foreground">Belum ada PO diterima</TableCell></TableRow>
                    ) : orders.map((po) => <PORow key={po.id} po={po} showActions={false} />)}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {/* ===== TAB: SUPPLIER ===== */}
          {tab === "supplier" && (
            <div className="flex-1 min-h-0 overflow-auto pb-1">
              {(filteredSuppliers as (SupplierType & { _count?: { purchaseOrders: number } })[]).length === 0 ? (
                <Card>
                  <CardContent className="py-12 text-center text-[13px] text-muted-foreground">
                    {search ? `Tidak ada supplier yang cocok dengan "${search}"` : "Belum ada supplier"}
                  </CardContent>
                </Card>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {(filteredSuppliers as (SupplierType & { _count?: { purchaseOrders: number } })[]).map((s) => {
                    const searchLower = search.toLowerCase();
                    const skus = supplierSkus[s.id] ?? [];
                    const skusLoaded = supplierSkus[s.id] !== undefined;
                    // Auto-expand kalau search match by SKU/product (bukan cuma by nama supplier)
                    const hasMatchingSku = search
                      ? skus.some(
                          (sku) =>
                            sku.sku.toLowerCase().includes(searchLower) ||
                            sku.name.toLowerCase().includes(searchLower)
                        )
                      : false;
                    const isExpanded = expandedSupplier === s.id || hasMatchingSku;
                    const lt = supplierLeadTimes[s.id];
                    const totalBeli = skusLoaded ? skus.reduce((sum, sku) => sum + sku.totalQty * sku.avgPrice, 0) : null;
                    const initials = s.name.replace(/[^a-zA-Z ]/g, "").split(" ").filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "S";
                    return (
                      <div
                        key={s.id}
                        className={`cursor-pointer rounded-xl bg-card p-4 ring-1 ring-border shadow-xs transition-shadow hover:shadow-sm ${isExpanded ? "md:col-span-2" : ""}`}
                        onClick={() => toggleSupplierExpand(s.id)}
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] bg-accent text-[14px] font-bold text-primary">
                            {initials}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-bold text-foreground">
                              {(s as SupplierDetail).shopeeUrl ? (
                                <a href={(s as SupplierDetail).shopeeUrl!} target="_blank" rel="noopener noreferrer" className="hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                                  {s.name}
                                </a>
                              ) : s.name}
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground">{s.contact || "—"}</div>
                          </div>
                          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); openEditSupplier(s as SupplierDetail); }}>Edit</Button>
                        </div>
                        <div className="mt-3.5 grid grid-cols-3 gap-2">
                          <div className="rounded-[10px] bg-muted px-3 py-2">
                            <div className="text-[9.5px] font-bold uppercase tracking-wider text-muted-foreground">SKU</div>
                            <div className="font-mono text-[16px] font-semibold text-foreground">{skusLoaded ? skus.length : "—"}</div>
                          </div>
                          <div className="rounded-[10px] bg-muted px-3 py-2" title={lt?.avg != null ? `Rata-rata dari ${lt.sampleCount} PO received` : "Belum ada PO received"}>
                            <div className="text-[9.5px] font-bold uppercase tracking-wider text-muted-foreground">Lead time</div>
                            <div className="font-mono text-[16px] font-semibold text-foreground">{lt?.avg != null ? `${lt.avg.toFixed(1)}h` : "—"}</div>
                          </div>
                          <div className="rounded-[10px] bg-muted px-3 py-2" title="Estimasi dari total qty × harga rata-rata per SKU">
                            <div className="text-[9.5px] font-bold uppercase tracking-wider text-muted-foreground">Total beli</div>
                            <div className="font-mono text-[16px] font-semibold text-foreground">{totalBeli != null ? rpShort(totalBeli) : "—"}</div>
                          </div>
                        </div>
                        {isExpanded && (
                          <div className="mt-4 space-y-3 border-t border-border/60 pt-3" onClick={(e) => e.stopPropagation()}>
                                    {(s as SupplierDetail).note && <p className="text-xs text-muted-foreground">Catatan: {(s as SupplierDetail).note}</p>}
                                    {skus.length === 0 ? (
                                      <p className="text-xs text-muted-foreground">
                                        Agregasi per SKU kosong
                                        {(supplierRawPOs[s.id]?.length ?? 0) > 0
                                          ? " — kemungkinan PO-nya gak punya items (produk pernah dihapus / edit-remove items). Detail PO mentah di bawah."
                                          : " — belum ada pembelian dari supplier ini."}
                                      </p>
                                    ) : (
                                      <table className="w-full text-sm">
                                        <thead>
                                          <tr className="border-b border-border/40 text-xs text-muted-foreground">
                                            <th className="text-left py-1.5 font-medium">SKU</th>
                                            <th className="text-left py-1.5 font-medium">Nama</th>
                                            <th className="text-right py-1.5 font-medium">Total Qty</th>
                                            <th className="text-right py-1.5 font-medium">Avg Harga</th>
                                            <th className="text-right py-1.5 font-medium">Harga Terakhir</th>
                                            <th className="text-right py-1.5 font-medium">Jumlah PO</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {skus.map((sku) => {
                                            const matches = search
                                              ? sku.sku.toLowerCase().includes(searchLower) ||
                                                sku.name.toLowerCase().includes(searchLower)
                                              : false;
                                            return (
                                              <tr
                                                key={sku.sku}
                                                className={`border-b border-border/20 ${matches ? "bg-warning-muted" : ""}`}
                                              >
                                                <td className="py-1.5 font-mono text-xs text-primary">{sku.sku}</td>
                                                <td className="py-1.5">{sku.name}</td>
                                                <td className="py-1.5 text-right">{sku.totalQty.toLocaleString()}</td>
                                                <td className="py-1.5 text-right">Rp {formatRp(sku.avgPrice)}</td>
                                                <td className="py-1.5 text-right">Rp {formatRp(sku.lastPrice)}</td>
                                                <td className="py-1.5 text-right">{sku.orderCount}</td>
                                              </tr>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    )}

                                    {/* Raw PO list — selalu tampil kalau ada PO, biar PO tanpa items tetap kelihatan */}
                                    {(supplierRawPOs[s.id]?.length ?? 0) > 0 && (
                                      <div>
                                        <p className="text-xs font-medium text-muted-foreground mb-1.5 mt-2">
                                          Daftar PO ({supplierRawPOs[s.id]!.length})
                                        </p>
                                        <table className="w-full text-sm">
                                          <thead>
                                            <tr className="border-b border-border/40 text-xs text-muted-foreground">
                                              <th className="text-left py-1.5 font-medium">PO Number</th>
                                              <th className="text-left py-1.5 font-medium">Status</th>
                                              <th className="text-left py-1.5 font-medium">Order Date</th>
                                              <th className="text-left py-1.5 font-medium">Received</th>
                                              <th className="text-right py-1.5 font-medium">Total Invoice</th>
                                              <th className="text-right py-1.5 font-medium">Items</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {supplierRawPOs[s.id]!.map((po) => (
                                              <tr key={po.id} className="border-b border-border/20">
                                                <td className="py-1.5 font-mono text-xs">{po.poNumber}</td>
                                                <td className="py-1.5">
                                                  <Badge variant="secondary" className="text-[10px]">{po.status}</Badge>
                                                </td>
                                                <td className="py-1.5 text-xs">{formatDate(po.orderDate)}</td>
                                                <td className="py-1.5 text-xs text-muted-foreground">
                                                  {po.receivedDate ? formatDate(po.receivedDate) : "—"}
                                                </td>
                                                <td className="py-1.5 text-right">
                                                  {po.totalInvoice != null ? `Rp ${formatRp(po.totalInvoice)}` : "—"}
                                                </td>
                                                <td className={`py-1.5 text-right text-xs ${po.itemCount === 0 ? "text-danger font-semibold" : "text-muted-foreground"}`} title={po.itemCount === 0 ? "PO ini tidak punya items — kemungkinan produk pernah dihapus" : ""}>
                                                  {po.itemCount}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ===== DIALOG: EDIT SUPPLIER ===== */}
      {editSupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setEditSupplier(null)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4">{editSupplier.id ? "Edit" : "Tambah"} Supplier</h3>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Nama *</Label>
                <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Kontak (No HP / WA)</Label>
                <Input value={editContact} onChange={(e) => setEditContact(e.target.value)} placeholder="08xxx" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Link Shopee</Label>
                <Input value={editShopeeUrl} onChange={(e) => {
                  const val = e.target.value;
                  setEditShopeeUrl(val);
                  const username = extractShopeeUsername(val);
                  if (username && !editName) setEditName(username);
                }} placeholder="https://shopee.co.id/namatoko" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Catatan</Label>
                <Input value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="Opsional" />
              </div>
              <div className="flex gap-2 pt-2">
                <Button onClick={handleSaveSupplier} disabled={submitting || !editName} className="flex-1">
                  {submitting ? "Menyimpan..." : "Simpan"}
                </Button>
                <Button variant="outline" onClick={() => setEditSupplier(null)}>Batal</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== DIALOG: BUY LINKS ===== */}
      {buyLinksProduct && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50" onClick={() => setBuyLinksProduct(null)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-1">Link CO</h3>
            <p className="text-sm text-muted-foreground mb-4">{buyLinksProduct.name}</p>



            {/* Saved links */}
            {buyLinksLoading ? (
              <p className="text-sm text-muted-foreground py-2">Memuat...</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-auto">
                {buyLinks.map((link) => (
                  <div key={link.id} className="flex items-center gap-2 p-2 rounded-lg border border-border hover:bg-muted/30 group">
                    <a href={link.url} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-primary hover:underline">{link.label}</p>
                      <p className="text-xs text-muted-foreground truncate">{link.url}</p>
                    </a>
                    <button onClick={(e) => { e.preventDefault(); deleteBuyLink(link.id); }} className="opacity-0 group-hover:opacity-100 text-danger/70 hover:text-danger p-1">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Add new link */}
            <div className="mt-4 pt-3 border-t space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Tambah Link Baru</p>
              <div className="flex gap-2">
                <Input placeholder="Label (misal: Shopee - Toko ABC)" value={newLinkLabel} onChange={(e) => setNewLinkLabel(e.target.value)} className="h-8 text-sm" />
              </div>
              <div className="flex gap-2">
                <Input placeholder="https://shopee.co.id/..." value={newLinkUrl} onChange={(e) => setNewLinkUrl(e.target.value)} className="h-8 text-sm flex-1" />
                <Button size="sm" onClick={addBuyLink} disabled={!newLinkLabel.trim() || !newLinkUrl.trim()} className="h-8 px-3">
                  <Check className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="mt-4 flex justify-end">
              <Button variant="outline" size="sm" onClick={() => setBuyLinksProduct(null)}>Tutup</Button>
            </div>
          </div>
        </div>
      )}

      {/* ===== DIALOG: BULK BELI ===== */}
      {/* ===== DIALOG: MANUAL PO PICKER ===== */}
      {manualPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setManualPicker(false)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-2xl mx-4 p-6 max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-1">Manual PO</h3>
            <p className="text-sm text-muted-foreground mb-3">Pilih produk yang ingin dibeli manual</p>

            <div className="relative mb-3">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                autoFocus
                placeholder="Cari SKU atau nama produk..."
                value={manualSearch}
                onChange={(e) => setManualSearch(e.target.value)}
                className="pl-8 h-9"
              />
            </div>

            {manualSelected.size > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-3">
                {[...manualSelected.entries()].map(([pid, qty]) => {
                  const p = ropData.find((r) => r.productId === pid);
                  if (!p) return null;
                  return (
                    <span key={pid} className="inline-flex items-center gap-1 bg-primary/10 text-primary text-xs px-2 py-1 rounded-full">
                      {p.sku} (x{qty})
                      <button onClick={() => setManualSelected((prev) => { const next = new Map(prev); next.delete(pid); return next; })} className="hover:text-danger"><X className="h-3 w-3" /></button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-auto border border-border/40 rounded-lg">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-1.5">
                <TableHeader>
                  <TableRow className="hover:bg-transparent bg-muted/30">
                    <TableHead className="sticky top-0 bg-muted/80 text-xs w-8"></TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs">SKU</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs">Nama</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs text-right">Stok</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs text-right w-20">Qty</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(() => {
                    const q = manualSearch.toLowerCase().trim();
                    const filtered = q
                      ? ropData.filter((r) => r.sku.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
                      : ropData;
                    const sorted = [...filtered].sort((a, b) => {
                      const aSelected = manualSelected.has(a.productId) ? 0 : 1;
                      const bSelected = manualSelected.has(b.productId) ? 0 : 1;
                      if (aSelected !== bSelected) return aSelected - bSelected;
                      return a.sku.localeCompare(b.sku);
                    });
                    const shown = sorted.slice(0, 50);
                    if (shown.length === 0) return (
                      <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-8">Tidak ditemukan</TableCell></TableRow>
                    );
                    return shown.map((r) => {
                      const isSelected = manualSelected.has(r.productId);
                      return (
                        <TableRow
                          key={r.productId}
                          className={`cursor-pointer ${isSelected ? "bg-primary/5" : "hover:bg-muted/30"}`}
                          onClick={() => {
                            setManualSelected((prev) => {
                              const next = new Map(prev);
                              if (next.has(r.productId)) next.delete(r.productId);
                              else next.set(r.productId, 1);
                              return next;
                            });
                          }}
                        >
                          <TableCell className="text-center">
                            {isSelected ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4 text-muted-foreground" />}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-primary">{r.sku}</TableCell>
                          <TableCell>{r.name}</TableCell>
                          <TableCell className="text-right">{r.totalStock}</TableCell>
                          <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                            {isSelected && (
                              <Input
                                type="number"
                                min={1}
                                value={manualSelected.get(r.productId) ?? 1}
                                onChange={(e) => {
                                  const val = parseInt(e.target.value) || 1;
                                  setManualSelected((prev) => { const next = new Map(prev); next.set(r.productId, val); return next; });
                                }}
                                className="h-7 w-16 text-sm text-right ml-auto"
                              />
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    });
                  })()}
                </TableBody>
              </Table>
            </div>

            <div className="flex gap-2 mt-4">
              <Button onClick={confirmManualPicker} disabled={manualSelected.size === 0} className="flex-1">
                <ShoppingCart className="h-3.5 w-3.5 mr-1.5" />
                Lanjut — {manualSelected.size} Produk
              </Button>
              <Button variant="outline" onClick={() => setManualPicker(false)}>Batal</Button>
            </div>
          </div>
        </div>
      )}

      {bulkDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setBulkDialog(null)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-3xl mx-4 p-6 max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-1">Buat Purchase Order</h3>
            <p className="text-sm text-muted-foreground mb-4">{bulkDialog.length} produk</p>

            {(() => {
              const flagged = bulkDialog.filter((i) => i.poPendingQty > 0);
              if (flagged.length === 0) return null;
              return (
                <div className="mb-4 rounded-lg border border-warning-border bg-warning-muted px-3 py-2 text-sm text-warning">
                  <p className="font-semibold">⚠️ {flagged.length} SKU sudah punya PO menunggu approval</p>
                  <p className="mt-0.5 text-warning">{flagged.map((i) => i.sku).join(", ")}</p>
                  <p className="mt-0.5 text-xs text-warning">Cek dulu sebelum ajukan biar nggak dobel beli.</p>
                </div>
              );
            })()}

            {/* Shared fields */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Sumber</Label>
                <Select value={buySource} onValueChange={(v) => setBuySource(v ?? "shopee")}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="shopee">Shopee</SelectItem>
                    <SelectItem value="wa">WA Langganan</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Supplier</Label>
                {showNewSupplier ? (
                  <div className="space-y-1.5">
                    <Input placeholder="Paste link Shopee atau ketik nama" value={newSupplierName} onChange={(e) => {
                      const val = e.target.value;
                      const username = extractShopeeUsername(val);
                      setNewSupplierName(username ?? val);
                    }} className="h-9 text-sm" />
                    <div className="flex gap-1">
                      <Button size="sm" onClick={handleCreateSupplier} disabled={!newSupplierName.trim()} className="h-9 px-3"><Check className="h-3.5 w-3.5 mr-1" />Tambah</Button>
                      <Button size="sm" variant="ghost" onClick={() => setShowNewSupplier(false)} className="h-9 px-2"><X className="h-3.5 w-3.5" /></Button>
                    </div>
                  </div>
                ) : (
                  <div className="relative">
                    <input
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      placeholder="Ketik nama supplier..."
                      value={buySupplierId ? (suppliers.find(s => s.id === buySupplierId)?.name ?? "") : (buySupplierSearch ?? "")}
                      onChange={(e) => { setBuySupplierSearch(e.target.value); setBuySupplierId(""); setShowSupplierDropdown(true); }}
                      onFocus={() => setShowSupplierDropdown(true)}
                      onBlur={() => setTimeout(() => setShowSupplierDropdown(false), 200)}
                    />
                    {showSupplierDropdown && (
                      <div className="absolute z-[60] mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-auto">
                        {suppliers
                          .filter(s => !buySupplierSearch || s.name.toLowerCase().includes(buySupplierSearch.toLowerCase()))
                          .map(s => (
                            <button key={s.id} className="w-full text-left px-3 py-2 text-sm hover:bg-muted/50 border-b border-border/20 last:border-0" onClick={() => { setBuySupplierId(s.id); setBuySupplierSearch(""); setShowSupplierDropdown(false); }}>
                              {s.name}
                            </button>
                          ))
                        }
                        <button className="w-full text-left px-3 py-2 text-sm text-primary font-medium hover:bg-primary/5" onClick={() => { setShowNewSupplier(true); setShowSupplierDropdown(false); }}>
                          + Tambah Supplier Baru
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Gudang Tujuan</Label>
                <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={buyWarehouseId} onChange={(e) => setBuyWarehouseId(e.target.value)}>
                  <option value="">Pilih gudang</option>
                  {warehouses.map((wh) => <option key={wh.id} value={wh.id}>{wh.name}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-2">
              {buySource === "shopee" && (
                <div className="space-y-1.5">
                  <Label className="text-xs">No. Pesanan Shopee</Label>
                  <Input placeholder="cth. 2506XXXXXXXX" value={buyShopeeNo} onChange={(e) => setBuyShopeeNo(e.target.value)} className="h-9 font-mono text-sm" />
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Total Invoice (Rp)</Label>
                <Input type="number" min={0} placeholder="Total bayar + ongkir" value={buyInvoice} onChange={(e) => setBuyInvoice(e.target.value)} className="h-9 text-right" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Catatan</Label>
                <Input placeholder="Opsional" value={buyNote} onChange={(e) => setBuyNote(e.target.value)} className="h-9" />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground rounded-md bg-muted/50 px-2.5 py-1.5 mb-4">
              Pesanan sudah di-CO di Shopee. Isi harga per SKU + total invoice (termasuk ongkir/diskon). Setelah di-approve head advertiser → langsung masuk Belum Bayar.
            </p>

            {/* Items */}
            <div className="flex-1 min-h-0 overflow-auto border border-border/40 rounded-lg mb-4">
              <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
                <TableHeader>
                  <TableRow className="hover:bg-transparent bg-muted/30">
                    <TableHead className="sticky top-0 bg-muted/80 text-xs">SKU</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs">Nama</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs text-right">
                      {buyWarehouseId ? `Stok ${warehouses.find(w => w.id === buyWarehouseId)?.name ?? ""}` : "Stok Total"}
                    </TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs text-right w-20">Qty</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs text-right w-28">Harga Beli</TableHead>
                    <TableHead className="sticky top-0 bg-muted/80 text-xs text-right w-24">Subtotal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bulkDialog.map((item) => (
                    <TableRow key={item.productId} className="hover:bg-muted/20">
                      <TableCell className="font-mono text-xs text-primary py-2">{item.sku}</TableCell>
                      <TableCell className="py-2">
                        <div className="flex items-center gap-1.5">
                          <button className="text-sm text-primary hover:underline text-left" onClick={() => openBuyLinks(item.productId, item.name)}>
                            {item.name}
                          </button>
                          {(buyLinksCount[item.productId] ?? 0) >= 1 ? (
                            <span className="text-[10px] bg-success-muted text-success px-1.5 py-0.5 rounded-full">{buyLinksCount[item.productId]} link</span>
                          ) : (
                            <span className="text-[10px] bg-danger-muted text-danger px-1.5 py-0.5 rounded-full">0 link</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right py-2">
                        {(() => {
                          if (buyWarehouseId) {
                            const whName = warehouses.find(w => w.id === buyWarehouseId)?.name;
                            const whStock = item.stockByWarehouse?.find(w => w.warehouseName === whName)?.quantity ?? 0;
                            return <span title={`Total: ${item.totalStock}`}>{whStock}</span>;
                          }
                          return item.totalStock;
                        })()}
                      </TableCell>
                      <TableCell className="text-right py-2">
                        <Input type="number" min={1} value={bulkQtys[item.productId] ?? ""} onChange={(e) => setBulkQtys((p) => ({ ...p, [item.productId]: e.target.value }))} className="h-8 w-16 text-sm text-right ml-auto" />
                      </TableCell>
                      <TableCell className="text-right py-2">
                        <Input type="number" min={0} placeholder="0" value={bulkPrices[item.productId] ?? ""} onChange={(e) => setBulkPrices((p) => ({ ...p, [item.productId]: e.target.value }))} className="h-8 w-24 text-sm text-right ml-auto" />
                      </TableCell>
                      <TableCell className="text-right py-2 font-mono text-xs text-muted-foreground">
                        Rp {formatRp((parseFloat(bulkPrices[item.productId] || "0") || 0) * (parseInt(bulkQtys[item.productId] || "0") || 0))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Validation messages */}
            {(() => {
              const activeItems = bulkDialog.filter(i => parseInt(bulkQtys[i.productId] || "0") > 0);
              const itemsSubtotal = activeItems.reduce((s, i) => s + (parseFloat(bulkPrices[i.productId] || "0") || 0) * (parseInt(bulkQtys[i.productId] || "0") || 0), 0);
              const invoiceNum = parseFloat(buyInvoice) || 0;
              const errors: string[] = [];
              if (!buySupplierId) errors.push("Supplier wajib dipilih");
              if (!buyWarehouseId) errors.push("Gudang tujuan wajib dipilih");
              if (activeItems.length === 0) errors.push("Minimal 1 produk dengan qty > 0");
              if (activeItems.some(i => !(parseFloat(bulkPrices[i.productId] || "0") > 0))) errors.push("Harga beli tiap SKU wajib diisi (> 0)");
              if (buySource === "shopee" && !buyShopeeNo.trim()) errors.push("No. Pesanan Shopee wajib diisi");
              if (!(invoiceNum > 0)) errors.push("Total invoice wajib diisi (> 0)");
              const canSubmit = errors.length === 0;

              return (
                <>
                  {itemsSubtotal > 0 && (
                    <div className="flex items-center justify-between gap-3 text-[11.5px] mb-2 rounded-md bg-muted/50 px-2.5 py-1.5">
                      <span className="text-muted-foreground">Subtotal item: <span className="font-mono text-foreground">Rp {formatRp(itemsSubtotal)}</span></span>
                      {invoiceNum > 0 && Math.abs(invoiceNum - itemsSubtotal) > 0.5 && (
                        <span className="text-muted-foreground">Selisih ongkir/diskon: <span className="font-mono text-warning">Rp {formatRp(invoiceNum - itemsSubtotal)}</span></span>
                      )}
                    </div>
                  )}
                  {errors.length > 0 && (
                    <div className="text-xs text-danger space-y-0.5 mb-2">
                      {errors.map((e, i) => <p key={i}>• {e}</p>)}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <Button onClick={handleBulkBuy} disabled={submitting || !canSubmit} className="flex-1">
                      {submitting ? "Menyimpan..." : `Ajukan Approval — ${activeItems.length || bulkDialog.length} SKU`}
                    </Button>
                    <Button variant="outline" onClick={() => setBulkDialog(null)}>Batal</Button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ===== DIALOG: TERIMA ===== */}
      {receiveDialog && (() => {
        const totalOrdered = receiveDialog.items.reduce((s, i) => s + i.quantity, 0);
        const totalReceived = receiveDialog.items.reduce((s, i) => s + (parseInt(receiveQtys[i.id] ?? String(i.quantity)) || 0), 0);
        const hasDifference = totalReceived !== totalOrdered;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setReceiveDialog(null)}>
            <div className="bg-card rounded-xl shadow-xl w-full max-w-lg mx-4 p-6 max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-bold mb-1">Terima Barang</h3>
              <p className="text-sm text-muted-foreground mb-4">PO: <span className="font-mono text-primary">{receiveDialog.poNumber}</span></p>

              {!receiveDialog.warehouseId && (
                <div className="space-y-1.5 mb-4">
                  <Label className="text-xs font-medium">Gudang Tujuan *</Label>
                  <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={receiveWarehouseId} onChange={(e) => setReceiveWarehouseId(e.target.value)}>
                    <option value="">Pilih gudang</option>
                    {warehouses.map((wh) => <option key={wh.id} value={wh.id}>{wh.name}</option>)}
                  </select>
                </div>
              )}
              {receiveDialog.warehouse && (
                <p className="text-sm mb-3">Gudang: <strong>{receiveDialog.warehouse.name}</strong></p>
              )}

              {/* Item list with editable qty */}
              <div className="flex-1 min-h-0 overflow-auto border border-border/40 rounded-lg mb-4">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30 text-xs text-muted-foreground">
                      <th className="text-left py-2 px-3 font-medium sticky top-0 bg-muted/80">SKU</th>
                      <th className="text-left py-2 px-3 font-medium sticky top-0 bg-muted/80">Nama</th>
                      <th className="text-right py-2 px-3 font-medium sticky top-0 bg-muted/80">Pesan</th>
                      <th className="text-right py-2 px-3 font-medium sticky top-0 bg-muted/80 w-24">Diterima</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receiveDialog.items.map((item) => {
                      const ordered = item.quantity;
                      const received = parseInt(receiveQtys[item.id] ?? String(ordered)) || 0;
                      const isDiff = received !== ordered;
                      return (
                        <tr key={item.id} className={`border-b ${isDiff ? "bg-warning-muted" : ""}`}>
                          <td className="py-2 px-3 font-mono text-xs text-primary">{item.product.sku}</td>
                          <td className="py-2 px-3">{item.product.name}</td>
                          <td className="py-2 px-3 text-right text-muted-foreground">{ordered}</td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              max={ordered}
                              value={receiveQtys[item.id] ?? String(ordered)}
                              onChange={(e) => setReceiveQtys(prev => ({ ...prev, [item.id]: e.target.value }))}
                              className={`w-20 h-7 text-right text-sm rounded border px-2 ml-auto block ${isDiff ? "border-warning bg-warning-muted" : "border-input"}`}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="text-xs font-semibold border-t">
                      <td colSpan={2} className="py-2 px-3 text-right">Total:</td>
                      <td className="py-2 px-3 text-right">{totalOrdered}</td>
                      <td className={`py-2 px-3 text-right ${hasDifference ? "text-warning" : "text-success"}`}>{totalReceived}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Difference warning */}
              {hasDifference && (
                <div className="bg-warning-muted border border-warning-border rounded-lg px-3 py-2 mb-3 text-xs text-warning">
                  Selisih: {totalReceived - totalOrdered} pcs dari pesanan. Hanya qty yang diterima yang masuk ke stok.
                </div>
              )}

              {/* Note */}
              <div className="space-y-1.5 mb-4">
                <Label className="text-xs">Catatan {hasDifference ? "(jelaskan selisih)" : "(opsional)"}</Label>
                <Input placeholder={hasDifference ? "Misal: 2 rusak, 3 kurang kirim" : "Opsional"} value={receiveNote} onChange={(e) => setReceiveNote(e.target.value)} className="h-9" />
              </div>

              <div className="flex gap-2">
                <Button onClick={handleReceive} disabled={submitting || (!receiveDialog.warehouseId && !receiveWarehouseId)} className="flex-1">
                  {submitting ? "Menyimpan..." : `Terima ${totalReceived} pcs`}
                </Button>
                <Button variant="outline" onClick={() => setReceiveDialog(null)}>Batal</Button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ===== DIALOG: INVOICE ===== */}
      {/* Order-details dialog (OWNER, APPROVED→ORDERED) */}
      {orderDialog && (() => {
        const totalHarga = orderDialog.items.reduce((s, i) => s + (parseFloat(orderPrices[i.id] || "0") || 0) * i.quantity, 0);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setOrderDialog(null)}>
            <div className="bg-card rounded-xl shadow-xl w-full max-w-lg mx-4 p-6 max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-bold mb-1">Detail Order</h3>
              <p className="text-sm text-muted-foreground">PO: <span className="font-mono text-primary">{orderDialog.poNumber}</span> · {orderDialog.source === "shopee" ? "Shopee" : "WA Langganan"}</p>
              <p className="text-sm text-muted-foreground mb-4">Gudang Tujuan: <span className="font-medium text-foreground">{orderDialog.warehouse?.name ?? "-"}</span></p>

              {orderDialog.source === "shopee" && (
                <div className="space-y-1.5 mb-3">
                  <Label className="text-xs">No. Pesanan Shopee *</Label>
                  <Input maxLength={14} value={orderShopeeNo} onChange={(e) => setOrderShopeeNo(e.target.value)} placeholder="14 karakter" className="h-9" />
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-auto border border-border/40 rounded-lg mb-3">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30 text-xs text-muted-foreground">
                      <th className="text-left py-2 px-3 font-medium sticky top-0 bg-muted/80">SKU</th>
                      <th className="text-right py-2 px-3 font-medium sticky top-0 bg-muted/80">Qty</th>
                      <th className="text-right py-2 px-3 font-medium sticky top-0 bg-muted/80 w-32">Harga Beli</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderDialog.items.map((it) => (
                      <tr key={it.id} className="border-b border-border/20">
                        <td className="py-1.5 px-3 font-mono text-xs">
                          {orderLinks[it.productId] ? (
                            <a href={orderLinks[it.productId]} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline inline-flex items-center gap-1" title="Buka halaman produk">
                              {it.product.sku}<ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-primary">{it.product.sku}</span>
                          )}
                        </td>
                        <td className="py-1.5 px-3 text-right">{it.quantity}</td>
                        <td className="py-1.5 px-3 text-right">
                          <Input type="number" min={0} value={orderPrices[it.id] ?? ""} onChange={(e) => setOrderPrices((p) => ({ ...p, [it.id]: e.target.value }))} placeholder="0" className="h-8 w-28 text-sm text-right ml-auto" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-between text-sm mb-3">
                <span className="text-muted-foreground">Total Harga Beli:</span>
                <span className="font-semibold">Rp {formatRp(totalHarga)}</span>
              </div>
              <div className="space-y-1.5 mb-4">
                <Label className="text-xs">Total Invoice <span className="text-muted-foreground font-normal">(dari supplier)</span></Label>
                <Input type="number" min={0} value={orderInvoice} onChange={(e) => setOrderInvoice(e.target.value)} placeholder="Total tagihan supplier" className="h-9" />
              </div>

              <div className="flex gap-2">
                <Button onClick={handleSubmitOrder} disabled={submitting} className="flex-1">
                  {submitting ? "Menyimpan..." : "Tandai Diorder → Belum Bayar"}
                </Button>
                <Button variant="outline" onClick={() => setOrderDialog(null)}>Batal</Button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Bayar dialog (FINANCE/OWNER, ORDERED→PAID) */}
      {payDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setPayDialog(null)}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-md mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-3">Bayar Pesanan</h3>
            <div className="rounded-lg border border-border/60 divide-y divide-border/40 mb-4 text-sm">
              <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">No. PO</span><span className="font-mono text-primary">{payDialog.poNumber}</span></div>
              <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">Sumber</span><span>{payDialog.source === "shopee" ? "Shopee" : "WA Langganan"}</span></div>
              <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">No. Pesanan</span><span className="font-mono">{payDialog.shopeeOrderNo ?? "-"}</span></div>
              <div className="flex justify-between gap-3 px-3 py-2"><span className="text-muted-foreground">Total Tagihan</span><span className="font-semibold">Rp {formatRp(payDialog.totalInvoice ?? poTotalBuy(payDialog))}</span></div>
            </div>

            {payDialog.source === "wa" ? (
              <div className="space-y-1.5 mb-4">
                <Label className="text-xs">Bukti Bayar ke StockPilot (wajib utk WA) *</Label>
                <Input
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,image/webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setPayProofFile(f);
                    if (payProofPreview) URL.revokeObjectURL(payProofPreview);
                    setPayProofPreview(f ? URL.createObjectURL(f) : null);
                  }}
                  className="h-9 text-xs"
                />
                {(payProofPreview || payDialog.paymentProofUrl) && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={payProofPreview ?? payDialog.paymentProofUrl!} alt="Bukti bayar" className="max-h-40 rounded border border-border/40 mt-1" />
                )}
                <p className="text-[10px] text-muted-foreground">JPG/PNG/WebP, maks 5MB.</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground mb-4">Pembayaran via Shopee — bukti gak wajib. Klik tandai lunas kalau pesanan sudah dibayar.</p>
            )}

            <div className="flex gap-2">
              <Button onClick={handlePay} disabled={submitting || (payDialog.source === "wa" && !payProofFile && !payDialog.paymentProofUrl)} className="flex-1">
                {submitting ? "Memproses..." : "Tandai Lunas"}
              </Button>
              <Button variant="outline" onClick={() => setPayDialog(null)}>Batal</Button>
            </div>
          </div>
        </div>
      )}

      {imagePreview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" onClick={() => setImagePreview(null)}>
          <div className="max-w-4xl w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2 text-white">
              <p className="text-sm font-medium">{imagePreview.title}</p>
              <button onClick={() => setImagePreview(null)} className="p-1 hover:bg-white/10 rounded" title="Tutup">
                <X className="h-5 w-5" />
              </button>
            </div>
            <img src={imagePreview.url} alt={imagePreview.title} className="w-full max-h-[80vh] object-contain rounded" />
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { toast } from "sonner";
import { useDebounce } from "@/hooks/use-debounce";
import {
  ActiveStatusFilter,
  EMPTY_PO_STATS,
  LastSupplierInfo,
  PoStats,
  PurchaseOrder,
  RopItem,
  SupplierType,
  Tab,
  WarehouseOption,
  fetchWithRetry,
  todayStr,
} from "./types";

import { canViewCost, pembelianInitialStatus } from "@/lib/roles";
import type { RoleLike } from "@/lib/permissions";

const PO_PAGE_SIZE = 50;

export function usePembelianData(role?: RoleLike) {
  const initialStatus = pembelianInitialStatus(role ?? null);
  const isFinance = initialStatus === "ORDERED";
  const canReadCost = canViewCost(role ?? null);
  const [tab, setTab] = useState<Tab>("perlu-beli");
  const [ropData, setRopData] = useState<RopItem[]>([]);
  const [hppMap, setHppMap] = useState<Record<string, number>>({});
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersTotalPages, setOrdersTotalPages] = useState(1);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [poStats, setPoStats] = useState<PoStats>(EMPTY_PO_STATS);
  const [poStatsFiltered, setPoStatsFiltered] = useState<PoStats>(EMPTY_PO_STATS);
  const [activeStatusFilter, setActiveStatusFilter] = useState<ActiveStatusFilter>("all");
  const [warehouseFilter, setWarehouseFilter] = useState("");
  const [poFrom, setPoFrom] = useState("");
  const [poTo, setPoTo] = useState("");
  const [recvFrom, setRecvFrom] = useState(todayStr);
  const [recvTo, setRecvTo] = useState(todayStr);
  const dateFrom = tab === "diterima" ? recvFrom : poFrom;
  const dateTo = tab === "diterima" ? recvTo : poTo;

  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 400);

  const [suppliers, setSuppliers] = useState<SupplierType[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [lastSuppliers, setLastSuppliers] = useState<Record<string, LastSupplierInfo>>({});

  const roleInitRef = useRef(false);
  useEffect(() => {
    if (initialStatus && !roleInitRef.current) {
      roleInitRef.current = true;
      setTab("sudah-beli");
      setActiveStatusFilter(initialStatus);
    }
  }, [initialStatus]);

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

  const fetchPoStatsFiltered = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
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

  const ordersSeqRef = useRef(0);

  const fetchOrders = useCallback(async () => {
    if (tab !== "sudah-beli" && tab !== "diterima") return;
    const reqId = ++ordersSeqRef.current;
    setOrdersLoading(true);
    try {
      const statuses =
        tab === "diterima"
          ? "RECEIVED"
          : activeStatusFilter === "all"
            ? "PENDING_APPROVAL,APPROVED,ORDERED,PAID"
            : activeStatusFilter;
      const params = new URLSearchParams({
        statuses,
        page: String(ordersPage),
        limit: String(PO_PAGE_SIZE),
      });
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (tab === "sudah-beli" && warehouseFilter) params.set("warehouseId", warehouseFilter);
      const res = await fetchWithRetry(`/api/purchase-orders?${params}`);
      const data = await res.json();
      if (reqId !== ordersSeqRef.current) return;
      if (data && Array.isArray(data.data)) {
        setOrders(data.data);
        setOrdersTotalPages(data.totalPages ?? 1);
        setOrdersTotal(typeof data.total === "number" ? data.total : data.data.length);
      }
    } catch {
      if (reqId === ordersSeqRef.current) toast.error("Gagal memuat PO");
    }
    if (reqId === ordersSeqRef.current) setOrdersLoading(false);
  }, [tab, ordersPage, dateFrom, dateTo, debouncedSearch, activeStatusFilter, warehouseFilter]);

  const fetchData = useCallback(async () => {
    if (!role) return;
    setLoading(true);
    try {
      const whRes = await fetchWithRetry("/api/warehouses");
      const whJson = await whRes.json();
      if (Array.isArray(whJson)) setWarehouses(whJson);

      if (canReadCost) {
        const suppRes = await fetchWithRetry("/api/suppliers");
        const suppJson = await suppRes.json();
        if (Array.isArray(suppJson)) setSuppliers(suppJson);
      }

      fetchPoStats();

      if (!isFinance && canReadCost) {
        const ropRes = await fetchWithRetry("/api/rop");
        const ropJson = await ropRes.json();
        if (ropJson && Array.isArray(ropJson.items)) setRopData(ropJson.items);
        if (ropJson?.hppMap && typeof ropJson.hppMap === "object") setHppMap(ropJson.hppMap);

        const lsRes = await fetchWithRetry("/api/products/last-suppliers");
        const lsJson = await lsRes.json();
        if (lsJson && typeof lsJson === "object" && !Array.isArray(lsJson)) {
          setLastSuppliers(lsJson);
        }
      }
    } catch {
      toast.error("Gagal memuat data");
    }
    setLoading(false);
  }, [role, fetchPoStats, canReadCost, isFinance]);

  useEffect(() => { void Promise.resolve().then(fetchData); }, [fetchData]);
  useEffect(() => { void Promise.resolve().then(fetchOrders); }, [fetchOrders]);
  useEffect(() => { void Promise.resolve().then(fetchPoStatsFiltered); }, [fetchPoStatsFiltered, poStats]);

  const isFirstFilterChange = useRef(true);
  useEffect(() => {
    if (isFirstFilterChange.current) {
      isFirstFilterChange.current = false;
      return;
    }
    void Promise.resolve().then(() => setOrdersPage(1));
  }, [tab, dateFrom, dateTo, debouncedSearch, activeStatusFilter, warehouseFilter]);

  const refreshRop = useCallback(() => {
    if (isFinance || !canReadCost) return;
    fetch("/api/rop?refresh=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.items)) setRopData(d.items);
        if (d?.hppMap && typeof d.hppMap === "object") setHppMap(d.hppMap);
      })
      .catch(() => {});
  }, [isFinance, canReadCost]);

  const needToBuyAll = useMemo(
    () => ropData.filter((r) => r.orderQty > 0).sort((a, b) => b.orderQty - a.orderQty),
    [ropData],
  );

  const needToBuy = useMemo(() => {
    if (!search) return needToBuyAll;
    const q = search.toLowerCase();
    return needToBuyAll.filter(
      (r) => r.sku.toLowerCase().includes(q) || r.name.toLowerCase().includes(q),
    );
  }, [needToBuyAll, search]);

  const groupedNeedToBuy = useMemo(() => {
    const groups = new Map<string, { supplierId: string | null; supplierName: string; items: RopItem[] }>();
    for (const item of needToBuy) {
      const last = lastSuppliers[item.productId];
      const key = last?.supplierId ?? "__none__";
      const name = last?.supplierName ?? "Belum ada supplier";
      if (!groups.has(key)) {
        groups.set(key, { supplierId: last?.supplierId ?? null, supplierName: name, items: [] });
      }
      groups.get(key)!.items.push(item);
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.supplierId === null && b.supplierId !== null) return 1;
      if (b.supplierId === null && a.supplierId !== null) return -1;
      return b.items.length - a.items.length;
    });
  }, [needToBuy, lastSuppliers]);

  return {
    tab, setTab,
    ropData, hppMap, needToBuy, needToBuyAll, groupedNeedToBuy,
    orders, ordersPage, setOrdersPage, ordersTotalPages, ordersTotal, ordersLoading,
    poStats, poStatsFiltered,
    activeStatusFilter, setActiveStatusFilter,
    warehouseFilter, setWarehouseFilter,
    poFrom, setPoFrom, poTo, setPoTo,
    recvFrom, setRecvFrom, recvTo, setRecvTo,
    loading, search, setSearch,
    suppliers, setSuppliers,
    warehouses, lastSuppliers,
    fetchOrders, fetchPoStats, refreshRop,
  };
}

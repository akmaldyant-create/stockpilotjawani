"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RefreshCw, Download } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@/lib/format";

interface ScalevStoreRow {
  id: string;
  scalevStoreId: number;
  businessId: number;
  name: string;
  customDomain: string | null;
  logoUrl: string | null;
  requireMapping: boolean;
  lastSyncedAt: string | null;
  counts: { mapped: number; unmapped: number; total: number };
}

export default function ScalevStoresSettingsPage() {
  const [stores, setStores] = useState<ScalevStoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingStores, setSyncingStores] = useState(false);
  const [syncingVariants, setSyncingVariants] = useState<Set<string>>(new Set());
  const [togglePending, setTogglePending] = useState<Set<string>>(new Set());

  const fetchStores = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/scalev-stores");
      if (!res.ok) throw new Error("Gagal load toko");
      const data: ScalevStoreRow[] = await res.json();
      setStores(data);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal load toko");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStores();
  }, [fetchStores]);

  const handleSyncStores = async () => {
    setSyncingStores(true);
    try {
      const res = await fetch("/api/scalev-stores/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Sync gagal");
      toast.success(`Sync stores: ${data.added} baru, ${data.updated} update`);
      await fetchStores();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync gagal");
    } finally {
      setSyncingStores(false);
    }
  };

  const handleToggle = async (store: ScalevStoreRow) => {
    setTogglePending((prev) => new Set(prev).add(store.id));
    const next = !store.requireMapping;
    try {
      const res = await fetch(`/api/scalev-stores/${store.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requireMapping: next }),
      });
      if (!res.ok) throw new Error("Toggle gagal");
      setStores((prev) =>
        prev.map((s) => (s.id === store.id ? { ...s, requireMapping: next } : s))
      );
      toast.success(`${store.name}: ${next ? "wajib mapping aktif" : "wajib mapping non-aktif"}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Toggle gagal");
    } finally {
      setTogglePending((prev) => {
        const n = new Set(prev);
        n.delete(store.id);
        return n;
      });
    }
  };

  const handleSyncVariants = async (store: ScalevStoreRow) => {
    setSyncingVariants((prev) => new Set(prev).add(store.id));
    try {
      const res = await fetch(`/api/scalev-stores/${store.id}/sync-variants`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Sync produk gagal");
      toast.success(
        `${store.name}: ${data.productCount} produk, ${data.variantCount} variant tersimpan`
      );
      await fetchStores();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync produk gagal");
    } finally {
      setSyncingVariants((prev) => {
        const n = new Set(prev);
        n.delete(store.id);
        return n;
      });
    }
  };

  const totalRequire = stores.filter((s) => s.requireMapping).length;
  const totalUnmapped = stores
    .filter((s) => s.requireMapping)
    .reduce((sum, s) => sum + s.counts.unmapped, 0);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Toko Scalev</h1>
          <p className="text-sm text-muted-foreground">
            Toggle On = cron harian akan pull order dari toko ini + item yang belum mapping muncul di halaman Mapping.
            Toggle Off = toko di-skip total (gak ke-fetch).
          </p>
        </div>
        <Button onClick={handleSyncStores} disabled={syncingStores}>
          <RefreshCw className={`mr-2 h-4 w-4 ${syncingStores ? "animate-spin" : ""}`} />
          Sync stores dari Scalev
        </Button>
      </div>

      <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
        <Badge variant="outline">{stores.length} toko terdaftar</Badge>
        <Badge variant="outline">{totalRequire} wajib mapping</Badge>
        {totalUnmapped > 0 && (
          <Badge variant="destructive">{totalUnmapped} variant belum mapping</Badge>
        )}
      </div>

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Loading…</div>
          ) : stores.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Belum ada toko. Klik &quot;Sync stores dari Scalev&quot; di atas.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nama Toko</TableHead>
                  <TableHead>Business</TableHead>
                  <TableHead className="text-right">Variant</TableHead>
                  <TableHead className="text-right">Mapped</TableHead>
                  <TableHead className="text-right">Belum</TableHead>
                  <TableHead>Wajib Mapping</TableHead>
                  <TableHead>Last Sync</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stores.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">
                      {s.name}
                      {s.customDomain && (
                        <div className="text-xs text-muted-foreground">{s.customDomain}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{s.businessId}</TableCell>
                    <TableCell className="text-right">{s.counts.total}</TableCell>
                    <TableCell className="text-right text-emerald-600">{s.counts.mapped}</TableCell>
                    <TableCell className="text-right">
                      {s.counts.unmapped > 0 ? (
                        <span className="text-red-600 font-medium">{s.counts.unmapped}</span>
                      ) : (
                        <span className="text-muted-foreground">0</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={s.requireMapping}
                        onClick={() => handleToggle(s)}
                        disabled={togglePending.has(s.id)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-50 ${
                          s.requireMapping ? "bg-emerald-600" : "bg-gray-300"
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            s.requireMapping ? "translate-x-6" : "translate-x-1"
                          }`}
                        />
                      </button>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {s.lastSyncedAt ? formatDate(s.lastSyncedAt) : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleSyncVariants(s)}
                        disabled={syncingVariants.has(s.id)}
                        className="h-7"
                      >
                        <Download
                          className={`mr-1 h-3 w-3 ${syncingVariants.has(s.id) ? "animate-pulse" : ""}`}
                        />
                        Sync produk
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

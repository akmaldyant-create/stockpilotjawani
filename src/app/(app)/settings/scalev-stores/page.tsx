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
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

interface ScalevStoreRow {
  id: string;
  scalevStoreId: number;
  businessId: number;
  name: string;
  customDomain: string | null;
  logoUrl: string | null;
  requireMapping: boolean;
}

export default function ScalevStoresSettingsPage() {
  const [stores, setStores] = useState<ScalevStoreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingStores, setSyncingStores] = useState(false);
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

  const totalRequire = stores.filter((s) => s.requireMapping).length;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Toko Scalev</h1>
          <p className="text-sm text-muted-foreground">
            Toggle On = cron harian pull order dari toko ini. Off = di-skip total.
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
                  <TableHead>Wajib Mapping</TableHead>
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

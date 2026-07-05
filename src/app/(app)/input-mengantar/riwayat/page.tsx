"use client";

import { useCallback, useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { History, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { BucketTable, TAB_META, type Bucket, type ListResp } from "@/components/input-mengantar/bucket-table";

const HISTORY_TABS: Bucket[] = ["sent", "failed", "excluded"];

export default function InputMengantarRiwayatPage() {
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Bucket>("sent");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/input-mengantar/list");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Gagal memuat");
      setData(json);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memuat data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const counts = data?.counts;
  const rows = data?.buckets[tab] ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight flex items-center gap-2">
            <History className="h-5 w-5 text-primary" /> Riwayat Input Mengantar
          </h1>
          <p className="text-[12px] text-muted-foreground">Order yang sudah terkirim, gagal, atau dihapus dari antrian kerja.</p>
        </div>
        <Link href="/input-mengantar" className={buttonVariants({ variant: "outline" })}>
          <ArrowLeft className="h-4 w-4" /> Kembali ke Antrian Kerja
        </Link>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {HISTORY_TABS.map((key) => {
          const meta = TAB_META[key];
          const Icon = meta.icon;
          const active = tab === key;
          return (
            <button key={key} onClick={() => setTab(key)} className="text-left">
              <Card className={`rounded-xl transition-colors ${active ? "ring-2 ring-primary" : "ring-1 ring-border"}`}>
                <CardContent className="py-3 px-3.5">
                  <Icon className={`h-4 w-4 ${meta.tone} mb-0.5`} />
                  <p className="text-[22px] font-semibold tabular-nums leading-tight">{counts?.[key] ?? 0}</p>
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{meta.label}</p>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>

      <Card className="ring-1 ring-border">
        <CardContent className="p-0">
          {loading ? (
            <div className="py-12 text-center text-muted-foreground">Memuat data...</div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <History className="h-10 w-10 mx-auto mb-3 opacity-40" />
              <p className="font-medium">Belum ada order di keranjang ini</p>
            </div>
          ) : (
            <BucketTable bucket={tab} rows={rows} onFixed={load} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

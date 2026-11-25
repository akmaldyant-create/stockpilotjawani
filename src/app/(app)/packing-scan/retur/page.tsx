"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Undo2, Keyboard, Camera, CheckCircle, Package, Info, RefreshCw, Loader2, Volume2, VolumeX,
} from "lucide-react";
import { PendingReturView } from "@/features/packing-scan/pending-retur-view";
import { ReturPreviewCard } from "@/features/packing-scan/retur-preview-card";
import { ScanFeedbackCard } from "@/features/packing-scan/scan-feedback-card";
import { useReturScan } from "@/features/packing-scan/use-retur-scan";

const BarcodeScanner = dynamic(
  () => import("@/components/packing/barcode-scanner").then((m) => m.BarcodeScanner),
  { ssr: false, loading: () => <div className="bg-black rounded-lg min-h-[200px] flex items-center justify-center text-white/60 text-sm">Memuat scanner…</div> }
);

export default function ReturScanPage() {
  const { data: session } = useSession();
  const accountName = session?.user?.name?.trim() || "";

  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualResi, setManualResi] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [showPendingRts, setShowPendingRts] = useState(false);

  const retur = useReturScan({ accountName, soundOn });

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (manualResi.trim()) {
      void retur.lookupResi(manualResi.trim());
      setManualResi("");
    }
  }

  if (showPendingRts) {
    return (
      <PendingReturView
        warehouses={retur.warehouses}
        onBack={() => setShowPendingRts(false)}
        onSelectResi={(resi) => {
          setShowPendingRts(false);
          void retur.lookupResi(resi);
        }}
      />
    );
  }

  return (
    <div className="space-y-2.5 max-w-2xl mx-auto">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-[20px] font-semibold tracking-tight flex items-center gap-1.5">
          <Undo2 className="h-5 w-5" />
          Scan Retur
        </h1>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-8 p-0"
            aria-label={guideOpen ? "Tutup panduan" : "Buka panduan"}
            aria-expanded={guideOpen}
            title="Cara pakai"
            onClick={() => setGuideOpen((prev) => !prev)}
          >
            <Info className={`h-3.5 w-3.5 ${guideOpen ? "text-info" : ""}`} />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-8 p-0"
            aria-label={soundOn ? "Matikan suara scan" : "Nyalakan suara scan"}
            title={soundOn ? "Suara aktif" : "Suara mati"}
            onClick={() => setSoundOn((prev) => !prev)}
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5 text-muted-foreground" />}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-2.5 text-[11px]"
            onClick={() => { void retur.syncRTS(); }}
            disabled={retur.syncing}
          >
            <RefreshCw className={`mr-1 h-3.5 w-3.5 ${retur.syncing ? "animate-spin" : ""}`} />
            {retur.syncing ? "Sync…" : "Sync RTS"}
          </Button>
        </div>
      </div>

      {/* Panduan ringkas (hanya muncul saat ikon ? diklik) */}
      {guideOpen && (
        <Card className="rounded-xl border-info-border bg-info-muted/50">
          <CardContent className="py-2.5 px-3 space-y-1.5 text-[11px] text-foreground">
            <p className="font-semibold text-info">Cara pakai Scan Retur</p>
            <ol className="list-decimal list-inside space-y-0.5">
              <li>Scan/ketik nomor resi paket retur (atau pilih dari <b>Belum di-scan (RTS)</b>).</li>
              <li>Pilih kondisi: <b>Baik (+stok)</b> untuk barang layak jual, <b>Rusak (log saja)</b> jika rusak, atau <b>Beda (input SKU)</b> jika isi paket berbeda dari resi.</li>
              <li>Cek jumlah per SKU, lalu klik <b>Simpan Retur</b>.</li>
            </ol>
          </CardContent>
        </Card>
      )}

      {/* Ringkasan antrian RTS & progres hari ini */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setShowPendingRts(true)}
          className="w-full rounded-xl bg-transparent p-0 text-left"
        >
          <Card className="rounded-xl border border-border/60 cursor-pointer hover:border-primary/50">
            <CardContent className="py-2 px-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-muted-foreground">Belum di-scan (RTS)</p>
                <p className="text-[20px] font-semibold tabular-nums leading-tight">{retur.stats?.pendingRts ?? 0}</p>
              </div>
              <Package className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
            </CardContent>
          </Card>
        </button>
        <Card className="rounded-xl border border-border/60">
          <CardContent className="py-2 px-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">Retur hari ini</p>
              <p className="text-[20px] font-semibold tabular-nums leading-tight">{retur.stats?.returnedToday ?? 0}</p>
            </div>
            <CheckCircle className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
          </CardContent>
        </Card>
      </div>

      {/* Mode segmented */}
      <div className="flex gap-0.5 bg-muted/80 rounded-lg p-0.5 w-fit">
        <button
          type="button"
          aria-pressed={mode === "camera"}
          onClick={() => setMode("camera")}
          className={`px-3 py-1 text-[11px] rounded-md transition-colors inline-flex items-center ${
            mode === "camera" ? "bg-card font-semibold text-foreground shadow-sm" : "font-medium text-muted-foreground"
          }`}
        >
          <Camera className="mr-1 h-3 w-3" />
          Kamera
        </button>
        <button
          type="button"
          aria-pressed={mode === "manual"}
          onClick={() => setMode("manual")}
          className={`px-3 py-1 text-[11px] rounded-md transition-colors inline-flex items-center ${
            mode === "manual" ? "bg-card font-semibold text-foreground shadow-sm" : "font-medium text-muted-foreground"
          }`}
        >
          <Keyboard className="mr-1 h-3 w-3" />
          Ketik Manual
        </button>
      </div>

      {/* Scanner */}
      {!retur.preview && (
        mode === "camera" ? (
          <BarcodeScanner onScan={retur.lookupResi} enabled={!retur.loading && !retur.preview} />
        ) : (
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <Input
              aria-label="Nomor resi retur"
              placeholder="Ketik nomor resi retur…"
              value={manualResi}
              onChange={(e) => setManualResi(e.target.value)}
              className="flex-1 h-12 text-lg font-mono"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="characters"
              autoFocus
            />
            <Button type="submit" disabled={retur.loading || !manualResi.trim()} className="h-12 px-6">
              {retur.loading && <Loader2 className="mr-1 h-4 w-4 animate-spin motion-reduce:animate-none" />}
              {retur.loading ? "Mencari…" : "Lookup"}
            </Button>
          </form>
        )
      )}

      {/* Preview retur sebelum simpan */}
      {retur.preview && (
        <ReturPreviewCard
          preview={retur.preview}
          condition={retur.condition}
          notes={retur.notes}
          submitting={retur.submitting}
          displayedItems={retur.displayedItems}
          warehouses={retur.warehouses}
          productSearch={retur.productSearch}
          productResults={retur.productResults}
          searchLoading={retur.searchLoading}
          onConditionChange={retur.setCondition}
          onWarehouseChange={(id) => {
            const wh = retur.warehouses.find((w) => w.id === id);
            if (retur.preview) retur.setPreview({ ...retur.preview, warehouseId: id, warehouse: wh?.name ?? "" });
          }}
          onChannelChange={(channel) => {
            if (retur.preview) retur.setPreview({ ...retur.preview, channel });
          }}
          onQtyChange={retur.updateQty}
          onRemoveProduct={retur.removeProduct}
          onProductSearchChange={retur.setProductSearch}
          onAddProduct={retur.addProduct}
          onNotesChange={retur.setNotes}
          onSubmit={() => { void retur.submitReturn(); }}
          onCancel={retur.cancelPreview}
        />
      )}

      {/* Konfirmasi hasil terakhir / error */}
      {!retur.preview && <ScanFeedbackCard success={retur.lastSuccess} error={retur.lastError} />}
    </div>
  );
}

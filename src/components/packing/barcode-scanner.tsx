"use client";

import { useEffect, useRef, useState, useCallback } from "react";

interface BarcodeScannerProps {
  onScan: (result: string) => void;
  enabled: boolean;
}

export function BarcodeScanner({ onScan, enabled }: BarcodeScannerProps) {
  const scannerRef = useRef<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const lastScanRef = useRef<string>("");
  const lastScanTimeRef = useRef<number>(0);

  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const handleDecode = useCallback((decodedText: string) => {
    const now = Date.now();
    if (decodedText === lastScanRef.current && now - lastScanTimeRef.current < 3000) return;
    lastScanRef.current = decodedText;
    lastScanTimeRef.current = now;
    onScanRef.current(decodedText.replace(/^'/, "").trim());
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let scanner: any = null;

    async function init() {
      try {
        const mod = await import("html5-qrcode");
        if (cancelled) return;

        const { Html5Qrcode, Html5QrcodeSupportedFormats } = mod;

        // Only formats used by shipping barcodes — fewer = faster decode
        const formatsToSupport = [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.QR_CODE,
        ];

        scanner = new Html5Qrcode("barcode-scanner", {
          formatsToSupport,
          verbose: false,
          // Use native BarcodeDetector API when available (Chrome/Edge) — hardware accelerated, much faster
          useBarCodeDetectorIfSupported: true,
        });
        scannerRef.current = scanner;

        const cameras = await Html5Qrcode.getCameras();
        if (cameras.length === 0) throw new Error("NotFoundError: no camera available");
        const rear = cameras.find((c) => /back|rear|environment/i.test(c.label));
        const cameraId = (rear ?? cameras[0]).id;

        const startConfig = {
          fps: 30,
          qrbox: { width: 300, height: 150 },
          disableFlip: true,
        };

        try {
          await scanner.start(cameraId, startConfig, handleDecode, () => {});
        } catch (startErr: unknown) {
          const msg = startErr instanceof Error ? startErr.message : String(startErr);
          // Some browsers reject `deviceId: exact` — fall back to facingMode.
          if (/OverconstrainedError|Invalid constraint|Requested device not found/i.test(msg)) {
            await scanner.start({ facingMode: "environment" }, startConfig, handleDecode, () => {});
          } else {
            throw startErr;
          }
        }

        // Unmounted while the camera was still opening — stop it now so it
        // doesn't stay on (cleanup ran too early to call stop() safely).
        if (cancelled) {
          try { await scanner.stop(); } catch { /* ignore */ }
          try { scanner.clear(); } catch { /* ignore */ }
          return;
        }

        setReady(true);
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("Permission") || msg.includes("NotAllowedError")) {
          setError("Izin kamera ditolak. Buka pengaturan browser untuk mengizinkan akses kamera.");
        } else if (msg.includes("NotFoundError") || msg.includes("Requested device not found")) {
          setError("Kamera tidak ditemukan. Pastikan perangkat memiliki kamera.");
        } else {
          setError("Gagal membuka kamera: " + msg);
        }
      }
    }

    init();

    return () => {
      cancelled = true;
      if (scanner) {
        // stop() throws SYNCHRONOUSLY (not rejects) if the scanner isn't
        // actively scanning/paused, so .catch() can't guard it — check state
        // first. 2 = SCANNING, 3 = PAUSED (Html5QrcodeScannerState).
        try {
          const state = typeof scanner.getState === "function" ? scanner.getState() : 0;
          if (state === 2 || state === 3) {
            scanner
              .stop()
              .then(() => { try { scanner.clear(); } catch { /* ignore */ } })
              .catch(() => {});
          } else {
            try { scanner.clear(); } catch { /* ignore */ }
          }
        } catch { /* ignore */ }
      }
      setReady(false);
    };
  }, [enabled, handleDecode]);

  if (error) {
    return (
      <div className="flex items-center justify-center bg-zinc-900 rounded-lg p-6 min-h-[250px]">
        <p className="text-danger/70 text-sm text-center">{error}</p>
      </div>
    );
  }

  return (
    <div className="relative bg-black rounded-lg overflow-hidden">
      {!ready && (
        <div className="flex items-center justify-center min-h-[250px] text-white/60 text-sm">
          Membuka kamera...
        </div>
      )}
      <div id="barcode-scanner" className="w-full" />
      {ready && (
        <p className="text-center text-white/50 text-xs py-2 bg-black">
          Arahkan barcode ke area kotak di tengah kamera
        </p>
      )}
    </div>
  );
}

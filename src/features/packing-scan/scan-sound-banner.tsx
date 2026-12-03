"use client";

import { Volume2 } from "lucide-react";

export function ScanSoundBanner({ onActivate }: { onActivate: () => void }) {
  return (
    <button
      type="button"
      onClick={onActivate}
      className="w-full min-h-11 rounded-xl border border-warning-border bg-warning-muted/60 px-3 py-2 text-left text-[12px] text-warning flex items-center gap-2 transition-colors hover:bg-warning-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Suara scan belum aktif di browser ini. Ketuk di sini untuk aktifkan &amp; tes bunyi.</span>
    </button>
  );
}

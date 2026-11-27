export function formatInputMengantarPullToast(result: {
  pulled?: unknown;
  counts?: unknown;
}): string {
  const counts = result.counts && typeof result.counts === "object"
    ? result.counts as { stok_kurang?: number; bad_kodepos?: number; needs_review?: number; ready?: number }
    : {};
  return `Ditarik ${result.pulled} order — Masalah stok ${counts.stok_kurang ?? 0}, Kodepos bermasalah ${counts.bad_kodepos ?? 0}, Perlu dicek ${counts.needs_review ?? 0}, Siap ${counts.ready ?? 0}`;
}

export function formatScalevSyncToast(result: {
  processed?: unknown;
  wibDate?: unknown;
  fetchStrategy?: unknown;
}): string {
  const salesCount = typeof result.processed === "number" ? result.processed : 0;
  const dateLabel = typeof result.wibDate === "string" ? ` (${result.wibDate})` : "";
  const fallbackLabel = result.fetchStrategy === "verified_unfiltered_cursor_fallback" ? " • fallback terverifikasi" : "";
  return `Sync berhasil${dateLabel} — ${salesCount} record${fallbackLabel}`;
}

export function formatScalevClosingToast(result: {
  wibDate?: unknown;
  fetched?: unknown;
  unmapped?: unknown;
}): string {
  const unmappedCount = Array.isArray(result.unmapped) ? result.unmapped.length : 0;
  const fetched = typeof result.fetched === "number" ? result.fetched : 0;
  const dateLabel = result.wibDate ? ` ${result.wibDate}` : "";
  return `Closing hari ini${dateLabel} ditarik — ${fetched} order, ${unmappedCount} item belum mapping`;
}

export function formatMengantarPickupToast(result: {
  upserted?: unknown;
  deleted?: unknown;
  fetched?: unknown;
}): string {
  return `Sinkron Mengantar selesai — ${result.upserted} baru, ${result.deleted} dihapus, ${result.fetched} total`;
}

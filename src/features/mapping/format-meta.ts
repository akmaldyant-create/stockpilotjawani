import type { UnmappedUrgency } from "./types";

const DATE_FMT = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function formatMappingDate(value?: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const diffDays = Math.floor((Date.now() - parsed.getTime()) / 86_400_000);
  if (diffDays === 0) return "Hari ini";
  if (diffDays === 1) return "Kemarin";
  if (diffDays > 1 && diffDays <= 14) return `${diffDays} hari lalu`;
  return DATE_FMT.format(parsed);
}

export function urgencyMeta(
  urgency: UnmappedUrgency | undefined,
  pendingRows = 0,
): {
  label: string;
  variant: "danger" | "warning" | "neutral";
  hint?: string;
} {
  if (urgency === "junk") {
    return {
      label: "Indikasi data rusak",
      variant: "warning",
      hint: "Kemungkinan salah kolom CSV — aman diabaikan",
    };
  }
  if (urgency === "active" || pendingRows > 0) {
    return {
      label: "Aktif",
      variant: "danger",
    };
  }
  return {
    label: "Data lama",
    variant: "neutral",
  };
}

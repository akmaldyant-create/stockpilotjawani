import { getMengantarClaimStatusLabel } from "@/lib/mengantar-claim-status";

export const SLA_DAYS = 7;

export const CHANNEL_DISPLAY_LABELS: Record<string, string> = {
  mengantar: "Mengantar",
  shopee: "Shopee",
  tiktok: "TikTok",
  scalev: "Scalev",
};

export type ReturnCondition = "GOOD" | "DAMAGED" | "DIFFERENT";

export function formatChannelLabel(channel: string): string {
  const key = channel.trim().toLowerCase();
  if (!key) return "—";
  if (CHANNEL_DISPLAY_LABELS[key]) return CHANNEL_DISPLAY_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function formatHistoryDateTime(iso: string | null): {
  date: string;
  time: string;
  full: string;
} {
  if (!iso) return { date: "—", time: "", full: "—" };
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return { date: "—", time: "", full: "—" };
  const date = parsed.toLocaleDateString("id-ID", { dateStyle: "short" });
  const time = parsed.toLocaleTimeString("id-ID", { timeStyle: "short" });
  const full = parsed.toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" });
  return { date, time, full };
}

export type ReturnSlaTone = "success" | "warning" | "orange" | "danger";

export function getReturnSlaInfo(
  createdAt: string,
  now = new Date(),
): { daysRemaining: number; label: string; tone: ReturnSlaTone } {
  const arrived = new Date(createdAt);
  arrived.setHours(0, 0, 0, 0);
  const deadline = new Date(arrived);
  deadline.setDate(deadline.getDate() + SLA_DAYS);

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  const days = Math.round((deadline.getTime() - today.getTime()) / 86400000);
  if (days > 3) return { daysRemaining: days, label: `${days} hari lagi`, tone: "success" };
  if (days > 0) return { daysRemaining: days, label: `${days} hari lagi`, tone: "warning" };
  if (days === 0) return { daysRemaining: 0, label: "Hari terakhir", tone: "orange" };
  return { daysRemaining: days, label: `Lewat ${Math.abs(days)} hari`, tone: "danger" };
}

export function getReturnReceiptMeta(
  kind: "received" | "pending",
  condition: ReturnCondition | null,
): { label: string; variant: "success" | "warning" | "danger" | "orange" } {
  if (kind === "pending") {
    return { label: "Belum diterima", variant: "warning" };
  }
  if (condition === "GOOD") {
    return { label: "Diterima · Baik", variant: "success" };
  }
  if (condition === "DAMAGED") {
    return { label: "Diterima · Rusak", variant: "danger" };
  }
  if (condition === "DIFFERENT") {
    return { label: "Diterima · Beda", variant: "orange" };
  }
  return { label: "Diterima", variant: "success" };
}

export type ClaimBadgeVariant = "warning" | "info" | "success" | "danger" | "violet" | "neutral";

const CLAIM_BADGE_VARIANT_MAP: Record<string, ClaimBadgeVariant> = {
  statusPending: "warning",
  statusChecking: "info",
  statusApproved: "success",
  statusDisapproved: "danger",
  statusAppeal: "violet",
};

export type ClaimDisplayMeta =
  | { kind: "none"; label: string; variant: null }
  | { kind: "plain"; label: string; variant: null }
  | { kind: "badge"; label: string; variant: ClaimBadgeVariant };

export function getClaimDisplayMeta(
  channel: string,
  claimStatus: string | null,
): ClaimDisplayMeta {
  if (channel.trim().toLowerCase() !== "mengantar") {
    return { kind: "none", label: "—", variant: null };
  }
  const normalized = typeof claimStatus === "string" ? claimStatus.trim() : "";
  if (!normalized) {
    return { kind: "plain", label: "Belum diajukan", variant: null };
  }
  return {
    kind: "badge",
    label: getMengantarClaimStatusLabel(normalized),
    variant: CLAIM_BADGE_VARIANT_MAP[normalized] ?? "neutral",
  };
}

export function summarizeHistoryItems<T extends { quantity: number }>(
  items: T[],
  maxVisible = 2,
): { visible: T[]; hiddenCount: number; totalQty: number } {
  const safeMax = Math.max(0, maxVisible);
  const visible = items.slice(0, safeMax);
  const hiddenCount = Math.max(0, items.length - visible.length);
  const totalQty = items.reduce((sum, item) => sum + item.quantity, 0);
  return { visible, hiddenCount, totalQty };
}

import { prisma } from "@/lib/prisma";
import type { AutoRestockSyncState } from "./types";

export const AUTO_RESTOCK_STATE_KEY = "auto_restock_sync_state";

function isValidStateShape(raw: unknown): raw is AutoRestockSyncState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const c = raw as Record<string, unknown>;
  return (
    typeof c.lastRunAt === "string"
    && (c.asOfDate === null || typeof c.asOfDate === "string")
    && (c.trigger === "CRON" || c.trigger === "MANUAL")
    && (c.status === "SUCCEEDED" || c.status === "SKIPPED" || c.status === "FAILED")
    && (c.reason === null || typeof c.reason === "string")
    && typeof c.checkedCount === "number"
    && typeof c.stoppedCount === "number"
    && typeof c.resumedCount === "number"
    && typeof c.totalStoppedAdProducts === "number"
    && typeof c.totalActiveAdProducts === "number"
    && (c.totalSpendToday === null || typeof c.totalSpendToday === "number")
  );
}

export async function readAutoRestockSyncState(): Promise<AutoRestockSyncState | null> {
  const row = await prisma.mengantarSyncState.findUnique({
    where: { key: AUTO_RESTOCK_STATE_KEY },
  });
  if (!row?.value) return null;
  try {
    const parsed: unknown = JSON.parse(row.value);
    return isValidStateShape(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveAutoRestockSyncState(state: AutoRestockSyncState): Promise<void> {
  const value = JSON.stringify(state);
  await prisma.mengantarSyncState.upsert({
    where: { key: AUTO_RESTOCK_STATE_KEY },
    create: { key: AUTO_RESTOCK_STATE_KEY, value },
    update: { value },
  });
}

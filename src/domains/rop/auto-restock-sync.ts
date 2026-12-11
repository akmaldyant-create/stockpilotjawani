import type { R2ContextLike } from "@/lib/cloudflare/r2-json-cache";
import { sanitizeJobError } from "@/lib/jobs/types";
import { prisma } from "@/lib/prisma";
import { saveAutoRestockSyncState } from "./auto-restock-state";
import { fetchGacorRopSignals, resolveGacorAdKeyForProduct } from "./gacor-signals";
import { invalidateRopCache } from "./rop-cache";
import type { AutoRestockSyncState, GacorSignalsResponse } from "./types";

export { AUTO_RESTOCK_STATE_KEY, readAutoRestockSyncState, saveAutoRestockSyncState } from "./auto-restock-state";
const UPDATE_CHUNK_SIZE = 500;

export interface AutoRestockProductRow {
  id: string;
  sku: string;
  parentSku: string | null;
  reorderEnabled: boolean;
  isConsumable?: boolean;
}

export interface AutoRestockPlan {
  status: "SUCCEEDED" | "SKIPPED";
  reason: string | null;
  toDisableIds: string[];
  toEnableIds: string[];
  checkedCount: number;
  totalStoppedAdProducts: number;
  totalActiveAdProducts: number;
  totalSpendToday: number;
}

/**
 * Menentukan produk ber-riwayat iklan yang perlu di-Stop atau diaktifkan ulang
 * berdasarkan spending hari ini dari Gacor. Produk Non-Ads tidak disentuh.
 */
export function planAutoRestockUpdates(
  products: readonly AutoRestockProductRow[],
  gacor: GacorSignalsResponse,
): AutoRestockPlan {
  if (!gacor.available) {
    return {
      status: "SKIPPED",
      reason: "GACOR_UNAVAILABLE",
      toDisableIds: [],
      toEnableIds: [],
      checkedCount: 0,
      totalStoppedAdProducts: 0,
      totalActiveAdProducts: 0,
      totalSpendToday: 0,
    };
  }

  const totalSpendToday = Number.isFinite(gacor.totalSpendToday) ? gacor.totalSpendToday : 0;
  if (totalSpendToday <= 0) {
    return {
      status: "SKIPPED",
      reason: "NO_TODAY_SPEND_YET",
      toDisableIds: [],
      toEnableIds: [],
      checkedCount: 0,
      totalStoppedAdProducts: 0,
      totalActiveAdProducts: 0,
      totalSpendToday: 0,
    };
  }

  // Hanya proses SKU yang muncul di sinyal 30 hari terakhir (bukan adParentSkus historis)
  // agar produk eks-ads yang kini berjalan organik tidak membeku.
  const adKeySet = new Set<string>(
    Object.keys(gacor.signals)
      .map((k) => k.trim().toUpperCase())
      .filter(Boolean),
  );

  const toDisableIds: string[] = [];
  const toEnableIds: string[] = [];
  let checkedCount = 0;
  let totalStoppedAdProducts = 0;
  let totalActiveAdProducts = 0;

  for (const product of products) {
    if (product.isConsumable) continue;
    const adKey = resolveGacorAdKeyForProduct(product, adKeySet);
    if (!adKey) continue;

    checkedCount += 1;
    const signal = gacor.signals[adKey];
    const spendToday = signal?.spendToday ?? 0;
    const isManualChannel = signal?.hasManualSpend7d === true;

    if (spendToday > 0) {
      totalActiveAdProducts += 1;
      if (!product.reorderEnabled) toEnableIds.push(product.id);
    } else if (isManualChannel) {
      // Channel manual (TikTok, Google, SnackVideo) di-upload berkala via CSV sehingga spendToday
      // jam 10:00/13:00 sering masih 0 — jangan matikan otomatis jika aktif 7 hari terakhir,
      // dan aktifkan kembali bila sempat stop namun ada spendRecent3d > 0.
      if (!product.reorderEnabled && (signal?.spendRecent3d ?? 0) > 0) {
        toEnableIds.push(product.id);
        totalActiveAdProducts += 1;
      } else if (product.reorderEnabled) {
        totalActiveAdProducts += 1;
      } else {
        totalStoppedAdProducts += 1;
      }
    } else {
      totalStoppedAdProducts += 1;
      if (product.reorderEnabled) toDisableIds.push(product.id);
    }
  }

  return {
    status: "SUCCEEDED",
    reason: null,
    toDisableIds,
    toEnableIds,
    checkedCount,
    totalStoppedAdProducts,
    totalActiveAdProducts,
    totalSpendToday,
  };
}

async function updateReorderInChunks(ids: readonly string[], reorderEnabled: boolean): Promise<void> {
  for (let i = 0; i < ids.length; i += UPDATE_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + UPDATE_CHUNK_SIZE);
    await prisma.product.updateMany({
      where: { id: { in: chunk } },
      data: { reorderEnabled },
    });
  }
}

export async function runAutoRestockSync(options: {
  trigger: "CRON" | "MANUAL";
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  r2Context?: R2ContextLike | null;
  now?: Date;
}): Promise<AutoRestockSyncState> {
  const now = options.now ?? new Date();

  try {
    const [gacor, products] = await Promise.all([
      fetchGacorRopSignals({
        bypassCache: true,
        allowStaleFallback: false,
        baseUrl: options.baseUrl,
        token: options.token,
        fetchImpl: options.fetchImpl,
        now: now.getTime(),
      }),
      prisma.product.findMany({
        where: { isActive: true, isConsumable: false },
        select: { id: true, sku: true, parentSku: true, reorderEnabled: true },
      }),
    ]);

    const plan = planAutoRestockUpdates(products, gacor);

    if (plan.status === "SUCCEEDED") {
      await updateReorderInChunks(plan.toDisableIds, false);
      await updateReorderInChunks(plan.toEnableIds, true);
    }

    const state: AutoRestockSyncState = {
      lastRunAt: now.toISOString(),
      asOfDate: gacor.asOfDate,
      trigger: options.trigger,
      status: plan.status,
      reason: plan.reason,
      checkedCount: plan.checkedCount,
      stoppedCount: plan.toDisableIds.length,
      resumedCount: plan.toEnableIds.length,
      totalStoppedAdProducts: plan.totalStoppedAdProducts,
      totalActiveAdProducts: plan.totalActiveAdProducts,
      totalSpendToday: plan.totalSpendToday,
    };

    await saveAutoRestockSyncState(state);
    invalidateRopCache(options.r2Context);
    return state;
  } catch (error) {
    const failedState: AutoRestockSyncState = {
      lastRunAt: now.toISOString(),
      asOfDate: null,
      trigger: options.trigger,
      status: "FAILED",
      reason: sanitizeJobError(error),
      checkedCount: 0,
      stoppedCount: 0,
      resumedCount: 0,
      totalStoppedAdProducts: 0,
      totalActiveAdProducts: 0,
      totalSpendToday: null,
    };
    await saveAutoRestockSyncState(failedState).catch(() => undefined);
    invalidateRopCache(options.r2Context);
    throw error;
  }
}

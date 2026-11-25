import type { AccessSession } from "@/lib/access";
import { canAccessWarehouse } from "@/lib/access";
import { INTERNAL_JOB_PROGRESS_KEY } from "@/lib/jobs/internal-progress";
import type { SyncJobRecord } from "@/lib/jobs/types";

const RESI_LIST_TO_SCOPE = {
  toCreateResis: "toCreateResiScopes",
  wouldDeleteResis: "wouldDeleteResiScopes",
} as const;

type ResiScope = { resi: string; warehouseId: string };

function readScopes(value: unknown): ResiScope[] | null {
  if (!Array.isArray(value)) return null;
  const rows: ResiScope[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const record = item as Record<string, unknown>;
    if (typeof record.resi !== "string" || typeof record.warehouseId !== "string") return null;
    rows.push({ resi: record.resi, warehouseId: record.warehouseId });
  }
  return rows;
}

/**
 * Daftar resi dry-run tidak boleh keluar utuh.
 * Yang punya gudang disaring menurut akses user. Daftar tanpa gudang dihapus.
 */
export function redactSyncJobRecord(
  record: Record<string, unknown>,
  access: Pick<AccessSession, "role" | "warehouseId">,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...record };
  delete next[INTERNAL_JOB_PROGRESS_KEY];
  for (const [listKey, scopeKey] of Object.entries(RESI_LIST_TO_SCOPE)) {
    const scopes = readScopes(next[scopeKey]);
    delete next[scopeKey];
    if (!scopes) {
      delete next[listKey];
      continue;
    }
    next[listKey] = scopes
      .filter((row) => canAccessWarehouse(access as AccessSession, row.warehouseId))
      .map((row) => row.resi);
  }
  return next;
}

export function toSyncJobDto(
  job: SyncJobRecord,
  access: Pick<AccessSession, "role" | "warehouseId">,
) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    trigger: job.trigger,
    progress: redactSyncJobRecord(job.progress, access),
    result: job.result ? redactSyncJobRecord(job.result, access) : null,
    error: job.error,
    startedAt: job.startedAt.toISOString(),
    finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
    heartbeatAt: job.heartbeatAt.toISOString(),
  };
}

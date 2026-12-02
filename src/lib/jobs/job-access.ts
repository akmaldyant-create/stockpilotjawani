import { can, type RoleLike } from "@/lib/permissions";
import type { SyncJobKind } from "@/lib/jobs/types";

/** Cek izin baca status SyncJob per jenis job (tidak mengimpor Prisma). */
export function canViewSyncJobKind(access: RoleLike, kind: SyncJobKind): boolean {
  if (can(access, "roles.manage") || can(access, "master.manage") || can(access, "warehouse.all")) {
    return true;
  }
  if (kind === "RTS_SYNC" || kind === "MENGANTAR_PICKUP_SYNC") {
    return can(access, "packing.scan") || can(access, "po.receive");
  }
  if (kind === "INPUT_MENGANTAR_PULL") {
    return can(access, "mengantar.input");
  }
  if (kind === "SCALEV_SYNC") {
    return can(access, "catalog.view");
  }
  return false;
}

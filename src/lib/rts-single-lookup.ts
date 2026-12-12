import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canAccessWarehouse, type AccessSession } from "@/lib/access";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";
import {
  buildRtsDraft,
  findStoredResi,
  foldedResiEquals,
  indexScalevMappings,
  isReturnAtWarehouse,
  normalizeResi,
} from "@/lib/rts-courier-rules";
import {
  lookupShopeeKilatReturn,
  type ShopeeKilatReturnLookupDb,
} from "@/lib/shopee-kilat-return-lookup";

const LOOKUP_TIMEOUT_MS = 8_000;

const PENDING_INCLUDE = {
  items: { include: { product: { select: { id: true, sku: true, name: true } } } },
  warehouse: { select: { id: true, name: true } },
} as const;

export interface PendingLookupRow {
  resi: string;
  channel: string;
  warehouseId: string;
  receivedAt: Date | null;
  warehouse: { name: string };
  items: { productId: string; quantity: number; product: { sku: string; name: string } }[];
}

export interface OutboundLookupRow {
  resi: string;
  channel: string;
  status: string;
  warehouseId: string | null;
  scannedAt: Date | null;
  warehouse: { name: string } | null;
  items: { productId: string; quantity: number; product: { sku: string; name: string } }[];
}

interface MengantarTrackedOrder {
  cnote_no?: string;
  GOODS_DESC?: string;
  SHIPPER_NAME?: string;
  courier?: string;
  pod_code?: string;
  status?: string;
  lastStatusChange?: string | null;
  claimStatus?: unknown;
}

export interface ReturnLookupDb {
  returnLog: {
    findUnique: (args: { where: { resi: string }; select: { id: true } }) => Promise<{ id: string } | null>;
    findFirst?: (args: { where: { resi: { equals: string; mode: "insensitive" } }; select: { id: true } }) => Promise<{ id: string } | null>;
  };
  pendingReturn: {
    findUnique: (args: {
      where: { resi: string };
      include: typeof PENDING_INCLUDE;
    }) => Promise<PendingLookupRow | null>;
    findFirst?: (args: {
      where: { resi: { equals: string; mode: "insensitive" } };
      include: typeof PENDING_INCLUDE;
    }) => Promise<PendingLookupRow | null>;
    create: (args: unknown) => Promise<PendingLookupRow>;
  };
  outboundOrder: {
    findUnique: (args: {
      where: { resi: string };
      include: typeof PENDING_INCLUDE;
    }) => Promise<OutboundLookupRow | null>;
    findFirst?: (args: {
      where: { resi: { equals: string; mode: "insensitive" } };
      include: typeof PENDING_INCLUDE;
    }) => Promise<OutboundLookupRow | null>;
  };
  inputMengantarOrder: {
    findFirst: (args: {
      where: { resi: string | { equals: string; mode: "insensitive" } };
      select: { id: true };
    }) => Promise<{ id: string } | null>;
  };
  scalevMapping: {
    findMany: (args: unknown) => Promise<{ itemName: string; qtyPerOrder: number; product: { id: string } }[]>;
  };
  warehouse: {
    findMany: (args: unknown) => Promise<{ id: string; name: string }[]>;
  };
  shopeeKilatParcel?: ShopeeKilatReturnLookupDb["shopeeKilatParcel"];
}

export type LookupResult = { status: number; body: Record<string, unknown> };

export type IngestResult =
  | { type: "pending"; body: Record<string, unknown> }
  | { type: "not_rts"; error: string }
  | { type: "empty" }
  | { type: "unreachable"; httpStatus: 502 | 504 }
  | { type: "forbidden" }
  | { type: "already_received" }
  | { type: "unmapped_warehouse"; error: string };

function pendingBody(row: PendingLookupRow): Record<string, unknown> {
  return {
    source: "pending_return",
    resi: row.resi,
    channel: row.channel,
    warehouseId: row.warehouseId,
    warehouse: row.warehouse.name,
    items: row.items.map((item) => ({
      productId: item.productId,
      sku: item.product.sku,
      name: item.product.name,
      quantity: item.quantity,
    })),
  };
}

function isUniqueResi(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function findPending(db: ReturnLookupDb, resi: string): Promise<PendingLookupRow | null> {
  return findStoredResi(
    resi,
    () => db.pendingReturn.findUnique({ where: { resi }, include: PENDING_INCLUDE }),
    () => db.pendingReturn.findFirst?.({
      where: { resi: foldedResiEquals(resi) },
      include: PENDING_INCLUDE,
    }) ?? Promise.resolve(null),
  );
}

function outboundResult(order: OutboundLookupRow, access: AccessSession): LookupResult {
  if (order.status !== "SCANNED") {
    return {
      status: 409,
      body: { error: `Resi ini belum di-pack (status: ${order.status}). Retur hanya untuk order yang sudah keluar.` },
    };
  }
  if (!order.warehouseId || !order.warehouse || !canAccessWarehouse(access, order.warehouseId)) {
    return { status: 404, body: { error: "Resi tidak ditemukan" } };
  }
  return {
    status: 200,
    body: {
      source: "outbound",
      resi: order.resi,
      channel: order.channel,
      warehouseId: order.warehouseId,
      warehouse: order.warehouse.name,
      scannedAt: order.scannedAt,
      items: order.items.map((item) => ({
        productId: item.productId,
        sku: item.product.sku,
        name: item.product.name,
        quantity: item.quantity,
      })),
    },
  };
}

export async function lookupAndIngestMengantarReturn(
  resi: string,
  access: AccessSession,
  deps?: {
    db?: ReturnLookupDb;
    fetchImpl?: typeof fetch;
    env?: { apiKey?: string; baseUrl?: string };
    timeoutMs?: number;
  },
): Promise<IngestResult> {
  const db = deps?.db ?? (prisma as unknown as ReturnLookupDb);
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const apiKey = deps?.env?.apiKey ?? process.env.MENGANTAR_API_KEY;
  const baseUrl = deps?.env?.baseUrl ?? process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) return { type: "empty" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps?.timeoutMs ?? LOOKUP_TIMEOUT_MS);
  let order: MengantarTrackedOrder | undefined;
  try {
    const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
    url.searchParams.set("tracking_id", resi);
    const res = await fetchImpl(url, { method: "GET", cache: "no-store", signal: controller.signal });
    if (!res.ok) {
      console.error(`[returns/lookup] mengantar fetch gagal status=${res.status}`);
      return { type: "unreachable", httpStatus: 502 };
    }
    const payload = (await res.json()) as { data?: MengantarTrackedOrder[] } | null;
    order = payload?.data?.[0];
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    console.error(`[returns/lookup] mengantar fetch gagal${timedOut ? " timeout" : ""}`);
    return { type: "unreachable", httpStatus: timedOut ? 504 : 502 };
  } finally {
    clearTimeout(timer);
  }

  if (!order) return { type: "empty" };

  const warehouseName = parseOriginToWarehouse(order.SHIPPER_NAME ?? "");
  const warehouses = await db.warehouse.findMany({ where: { isActive: true } });
  const warehouseId = warehouseName ? warehouses.find((row) => row.name === warehouseName)?.id : undefined;
  // Status/pod kurir hanya untuk gudang yang boleh diakses. Gudang lain tetap 404 generik.
  if (warehouseId && !canAccessWarehouse(access, warehouseId)) return { type: "forbidden" };

  if (!isReturnAtWarehouse(order)) {
    if (!warehouseId) {
      return { type: "not_rts", error: "Status Mengantar untuk resi ini belum tercatat retur sampai gudang." };
    }
    return {
      type: "not_rts",
      error: `Status Mengantar untuk resi ini masih '${order.status ?? "-"}' (pod: ${order.pod_code ?? "-"}), belum tercatat retur sampai gudang.`,
    };
  }

  if (!warehouseId) {
    return {
      type: "unmapped_warehouse",
      error: "Gudang asal Mengantar untuk resi ini tidak dikenali. Retur belum dicatat.",
    };
  }

  const mappings = await db.scalevMapping.findMany({
    include: { product: { select: { id: true, sku: true } } },
  });
  const built = buildRtsDraft(order, warehouseId, indexScalevMappings(mappings));
  if (!built) return { type: "empty" };
  if (built.unmappedNames.length > 0) {
    await bulkUpsertUnmappedItems(built.unmappedNames, "mengantar");
  }

  // Scan satu resi tidak memakai CREATE_MAX_RTS_AGE_DAYS: paket fisik sudah di tangan,
  // termasuk order >30 hari dan arsip >140 hari.
  const data = {
    resi: built.draft.resi,
    channel: "mengantar",
    warehouseId: built.draft.warehouseId,
    rawItemName: built.draft.rawItemName || null,
    claimStatus: built.draft.claimStatus,
    arrivedAt: built.draft.arrivedAt,
    items: { create: built.draft.items },
  };
  let row: PendingLookupRow;
  try {
    row = await db.pendingReturn.create({ data, include: PENDING_INCLUDE });
  } catch (error) {
    if (!isUniqueResi(error)) throw error;
    const existing = await findPending(db, built.draft.resi);
    if (!existing) throw error;
    if (existing.receivedAt) return { type: "already_received" };
    if (!canAccessWarehouse(access, existing.warehouseId)) return { type: "forbidden" };
    return { type: "pending", body: pendingBody(existing) };
  }
  return { type: "pending", body: pendingBody(row) };
}

export async function resolveReturnLookup(args: {
  resiRaw: string;
  access: AccessSession;
  db?: ReturnLookupDb;
  fetchImpl?: typeof fetch;
  env?: { apiKey?: string; baseUrl?: string };
  timeoutMs?: number;
}): Promise<LookupResult> {
  const db = args.db ?? (prisma as unknown as ReturnLookupDb);
  const resi = normalizeResi(args.resiRaw);
  if (!resi) return { status: 400, body: { error: "Resi kosong" } };

  const existingLog = await findStoredResi(
    resi,
    () => db.returnLog.findUnique({ where: { resi }, select: { id: true } }),
    () => db.returnLog.findFirst?.({
      where: { resi: foldedResiEquals(resi) },
      select: { id: true },
    }) ?? Promise.resolve(null),
  );
  if (existingLog) {
    return { status: 409, body: { error: "Resi ini sudah pernah di-scan retur sebelumnya." } };
  }

  if (db.shopeeKilatParcel) {
    const kilatResult = await lookupShopeeKilatReturn(
      resi,
      args.access,
      db as ReturnLookupDb & ShopeeKilatReturnLookupDb,
    );
    if (kilatResult) return kilatResult;
  }

  const pending = await findPending(db, resi);
  if (pending && !pending.receivedAt) {
    if (!canAccessWarehouse(args.access, pending.warehouseId)) {
      return { status: 404, body: { error: "Resi tidak ditemukan" } };
    }
    return { status: 200, body: pendingBody(pending) };
  }
  if (pending?.receivedAt) {
    return { status: 409, body: { error: "Resi ini sudah pernah di-scan retur sebelumnya." } };
  }

  const order = await findStoredResi(
    resi,
    () => db.outboundOrder.findUnique({ where: { resi }, include: PENDING_INCLUDE }),
    () => db.outboundOrder.findFirst?.({
      where: { resi: foldedResiEquals(resi) },
      include: PENDING_INCLUDE,
    }) ?? Promise.resolve(null),
  );
  if (order && order.channel !== "mengantar") return outboundResult(order, args.access);
  if (order?.channel === "mengantar" && (!order.warehouseId || !canAccessWarehouse(args.access, order.warehouseId))) {
    return { status: 404, body: { error: "Resi tidak ditemukan" } };
  }

  const inputMengantar = order
    ? null
    : await findStoredResi(
      resi,
      () => db.inputMengantarOrder.findFirst({ where: { resi }, select: { id: true } }),
      () => db.inputMengantarOrder.findFirst({
        where: { resi: foldedResiEquals(resi) },
        select: { id: true },
      }),
    );
  const mengantarCandidate = order?.channel === "mengantar" || inputMengantar != null || !order;
  const apiKey = args.env?.apiKey ?? process.env.MENGANTAR_API_KEY;
  const baseUrl = args.env?.baseUrl ?? process.env.MENGANTAR_BASE_URL;
  if (mengantarCandidate && apiKey && baseUrl) {
    const live = await lookupAndIngestMengantarReturn(resi, args.access, {
      db,
      fetchImpl: args.fetchImpl,
      env: { apiKey, baseUrl },
      timeoutMs: args.timeoutMs,
    });
    if (live.type === "pending") return { status: 200, body: live.body };
    if (live.type === "not_rts" || live.type === "unmapped_warehouse") {
      return { status: 409, body: { error: live.error } };
    }
    if (live.type === "already_received") {
      return { status: 409, body: { error: "Resi ini sudah pernah di-scan retur sebelumnya." } };
    }
    if (live.type === "forbidden") return { status: 404, body: { error: "Resi tidak ditemukan" } };
    const knownMengantar = order?.channel === "mengantar" || inputMengantar != null;
    if (live.type === "empty" && knownMengantar) {
      return { status: 409, body: { error: "Resi ini tidak ditemukan di Mengantar. Jangan catat sebagai Shopee." } };
    }
    if (live.type === "unreachable") {
      // 409 kalau resi sudah dikenal sebagai Mengantar, supaya UI tidak jatuh ke form manual Shopee.
      if (knownMengantar) {
        return {
          status: 409,
          body: { error: "Mengantar tidak bisa dihubungi, coba lagi." },
        };
      }
      return { status: live.httpStatus, body: { error: "Mengantar tidak bisa dihubungi, coba lagi." } };
    }
  }

  if (!order) return { status: 404, body: { error: "Resi tidak ditemukan" } };
  return outboundResult(order, args.access);
}

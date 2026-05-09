import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";

export const maxDuration = 300;

// Window: ambil RTS dengan createdAt 60 hari terakhir (atau dari BACKFILL_CUTOFF kalau lebih awal).
// Sebelum BACKFILL_CUTOFF dianggap irrelevant — paket retur yang dibuat sebelum tanggal ini
// asumsinya sudah ditangani manual atau tidak relevan dengan operasional saat ini.
// 60 hari biar paket yang createdAt-nya lama tapi baru RTS sekarang masih ke-catch
// (API Mengantar cuma support filter dateRange by createdAt, bukan lastStatusChange).
const RTS_RANGE_DAYS = 60;
const BACKFILL_CUTOFF = new Date("2026-04-08T00:00:00.000Z");

// Window untuk daily incremental: hanya upsert resi dengan lastStatusChange dalam 48 jam terakhir.
// Resi yang masih di pipeline RTS tapi tidak update >48h hanya disentuh syncedAt-nya (cheap update).
// Bisa di-override via query param ?freshHours=N.
const DEFAULT_FRESH_HOURS = 48;

const PAGE_TIMEOUT_MS = 20_000;

// Filter "sampai gudang shipper" per ekspedisi — hasil verifikasi via tracking_id.history:
//
//   J&T:        pod_code "402"                      — last event "[RTS] Package returned to seller"
//   SiCepat:    pod_code "RETURN TO SHIPPER"        — last event "Paket di kembalikan di [gudang]"
//   iDexpress:  pod_code "Return POD Scan"          — last event "Return package has been received by HAVANA STORE"
//   Ninja:      pod_code "Returned to Sender"       — last event "[RTS] Returned to Sender"
//   JNE:        pod_code "R10"                      — masih di pipeline retur, dianggap = bakal sampai (per keputusan user)
//   Lion:       pod_code "POD" AND status "RTS"     — last event "Paketmu telah sampai di tujuan & diterima oleh [Nama] (KAR)"
//                                                     (Lion pakai "POD" buat semua paket, butuh combo filter)
//
// Yang di-skip: CR1, POD (DELIVERED ke buyer), 401 (DELIVERY RETURN gateway), dst.
function isReturnAtWarehouse(o: { courier?: string; pod_code?: string; status?: string }): boolean {
  const c = o.courier ?? "";
  const p = o.pod_code ?? "";
  const s = o.status ?? "";
  if (c === "JT" && p === "402") return true;
  if (c === "SiCepat" && p === "RETURN TO SHIPPER") return true;
  if (c === "iDexpress" && p === "Return POD Scan") return true;
  if (c === "Ninja" && p === "Returned to Sender") return true;
  if (c === "JNE" && p === "R10") return true;
  if (c === "lion" && p === "POD" && s === "RTS") return true;
  return false;
}

// Bearer auth untuk cron dari Vercel (CRON_SECRET). Manual trigger UI pakai POST tanpa auth check.
function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const auth = req.headers.get("authorization");
  return auth === `Bearer ${secret}`;
}

function parseSingleProduct(desc: string): { name: string; qty: number } {
  const match = desc.match(/\((\d+)\s*Pcs\)\s*$/i);
  if (match) {
    const name = desc.slice(0, match.index!).trim();
    return { name, qty: parseInt(match[1]) };
  }
  return { name: desc.trim(), qty: 1 };
}

function parseGoodsDescription(desc: string): { name: string; qty: number }[] {
  if (!desc.trim()) return [];
  const segments: string[] = [];
  let remaining = desc;
  while (remaining.length > 0) {
    const match = remaining.match(/\(\d+\s*Pcs\)\s*,\s*/i);
    if (match && match.index !== undefined) {
      const endIdx = match.index + match[0].length;
      const segment = remaining.slice(0, match.index + match[0].trimEnd().length).replace(/,\s*$/, "").trim();
      segments.push(segment);
      remaining = remaining.slice(endIdx).trim();
    } else {
      segments.push(remaining.trim());
      break;
    }
  }
  return segments.filter(Boolean).map(parseSingleProduct);
}

interface MengantarOrder {
  _id: string;
  ORDER_ID: string;
  cnote_no: string;
  GOODS_DESC: string;
  SHIPPER_NAME: string;
  createdAt: string;
  courier?: string;
  pod_code?: string;
  status?: string;
  lastStatusChange?: string;
}

interface MengantarResponse {
  success: boolean;
  data: MengantarOrder[];
}

async function fetchPage(baseUrl: string, apiKey: string, page: number, startDate: Date, endDate: Date): Promise<MengantarOrder[]> {
  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("category", "rts");
  url.searchParams.set("page", String(page));
  url.searchParams.set("size", "50");
  url.searchParams.set("dateRange", JSON.stringify({
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  }));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const res = await fetch(url.toString(), { method: "GET", cache: "no-store", signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Mengantar API ${res.status}: ${await res.text().catch(() => "")}`);
    }
    const json = await res.json() as MengantarResponse;
    if (!json.success) throw new Error("Mengantar API returned success=false");
    return json.data ?? [];
  } finally {
    clearTimeout(timeout);
  }
}

interface PendingReturnDraft {
  resi: string;
  warehouseId: string;
  rawItemName: string;
  arrivedAt: Date;
  items: { productId: string; quantity: number }[];
}

interface SyncOpts {
  /** Backfill mode: upsert SEMUA resi tanpa filter freshHours. Default false (incremental). */
  backfill?: boolean;
  /** Window jam untuk dianggap "fresh" (perlu re-upsert). Default 48 jam. Diabaikan kalau backfill=true. */
  freshHours?: number;
}

async function doSync(opts: SyncOpts = {}) {
  const apiKey = process.env.MENGANTAR_API_KEY;
  const baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) {
    throw new Error("Mengantar API key/base URL belum di-set di env");
  }

  const isBackfill = !!opts.backfill;
  const freshHours = opts.freshHours ?? DEFAULT_FRESH_HOURS;
  const freshCutoffMs = isBackfill ? 0 : Date.now() - freshHours * 3600 * 1000;

  const t0 = Date.now();
  const now = new Date();
  const endDate = new Date(now);
  const startDate = new Date(now);
  startDate.setDate(startDate.getDate() - RTS_RANGE_DAYS);
  // Clamp ke BACKFILL_CUTOFF — jangan tarik lebih awal dari cutoff.
  if (startDate < BACKFILL_CUTOFF) startDate.setTime(BACKFILL_CUTOFF.getTime());

  const allOrders: MengantarOrder[] = [];
  const MAX_PAGES = 200;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const pageStart = Date.now();
    const pageData = await fetchPage(baseUrl, apiKey, page, startDate, endDate);
    console.log(`[rts-sync] page ${page}: ${pageData.length} orders (${Date.now() - pageStart}ms)`);
    if (pageData.length === 0) break;
    allOrders.push(...pageData);
  }
  console.log(`[rts-sync] fetched ${allOrders.length} orders in ${Date.now() - t0}ms`);

  const [savedMappings, warehouses] = await Promise.all([
    prisma.scalevMapping.findMany({
      include: { product: { select: { id: true, sku: true } } },
    }),
    prisma.warehouse.findMany({ where: { isActive: true } }),
  ]);

  const mappingLookup = new Map<string, { id: string; qtyPerOrder: number }[]>();
  for (const m of savedMappings) {
    const key = m.itemName.toLowerCase().trim();
    const entry = { id: m.product.id, qtyPerOrder: m.qtyPerOrder };
    const existing = mappingLookup.get(key);
    if (existing) existing.push(entry);
    else mappingLookup.set(key, [entry]);
  }
  const warehouseByName = new Map(warehouses.map((w) => [w.name, w.id]));

  const draftMap = new Map<string, PendingReturnDraft>();
  const stats = {
    fetched: allOrders.length,
    mode: isBackfill ? "backfill" : "incremental",
    freshHours,
    created: 0,
    fullUpdated: 0,
    touched: 0,
    deleted: 0,
    skippedNotArrived: 0,
    skippedNoResi: 0,
    skippedNoWarehouse: 0,
    skippedNoMapping: 0,
    unmappedItems: [] as string[],
  };
  const unmappedNames = new Set<string>();

  for (const order of allOrders) {
    // Filter: cuma resi yang sudah/akan sampai gudang shipper per ekspedisi (lihat isReturnAtWarehouse).
    if (!isReturnAtWarehouse(order)) { stats.skippedNotArrived++; continue; }

    const resi = (order.cnote_no ?? "").replace(/^'/, "").trim();
    if (!resi) { stats.skippedNoResi++; continue; }

    const warehouseName = parseOriginToWarehouse(order.SHIPPER_NAME ?? "");
    const warehouseId = warehouseName ? warehouseByName.get(warehouseName) : null;
    if (!warehouseId) { stats.skippedNoWarehouse++; continue; }

    // Mengantar API tag waktu pakai marker "Z" (UTC) tapi nilainya sebenarnya WIB.
    // Geser -7 jam supaya Date object benar-benar UTC, dan display toLocaleString("id")
    // balik ke WIB persis cocok dengan dashboard Mengantar.
    const arrivedAtRaw = order.lastStatusChange ? new Date(order.lastStatusChange) : null;
    const arrivedAt = arrivedAtRaw && !isNaN(arrivedAtRaw.getTime())
      ? new Date(arrivedAtRaw.getTime() - 7 * 3600 * 1000)
      : new Date();

    const goodsDesc = (order.GOODS_DESC ?? "").trim();
    const parsedProducts = goodsDesc ? parseGoodsDescription(goodsDesc) : [];

    const draft: PendingReturnDraft = {
      resi,
      warehouseId,
      rawItemName: goodsDesc,
      arrivedAt,
      items: [],
    };

    for (const { name: productName, qty } of parsedProducts) {
      if (!productName) continue;
      const products = mappingLookup.get(productName.toLowerCase().trim());
      if (!products) {
        if (!unmappedNames.has(productName)) {
          unmappedNames.add(productName);
          stats.unmappedItems.push(productName);
        }
        continue;
      }
      for (const product of products) {
        const actualQty = qty * product.qtyPerOrder;
        const existingItem = draft.items.find((i) => i.productId === product.id);
        if (existingItem) existingItem.quantity += actualQty;
        else draft.items.push({ productId: product.id, quantity: actualQty });
      }
    }

    if (draft.items.length === 0) stats.skippedNoMapping++;
    draftMap.set(resi, draft);
  }

  // Bulk upsert unmapped items
  if (unmappedNames.size > 0) {
    await Promise.all(
      Array.from(unmappedNames).map((name) =>
        prisma.unmappedItem.upsert({
          where: { itemName_source: { itemName: name, source: "mengantar" } },
          create: { itemName: name, source: "mengantar", orderCount: 1 },
          update: { orderCount: { increment: 1 }, lastSeen: new Date() },
        })
      )
    );
  }

  // Batch fetch:
  //  - existingInRange: pending dalam scope syncedAt >= startDate (untuk cleanup)
  //  - existingByResi: pending matched by resi dari API (untuk partition logic)
  //  - existingReturnLogs: ReturnLog yang sudah ada untuk resi-resi dari API.
  //    Kalau ResturnLog ada, artinya resi sudah pernah di-scan → PendingReturn baru
  //    yang dibuat (atau di-update) harus langsung di-mark received biar tidak muncul
  //    sebagai duplikat di Riwayat Retur.
  const apiResiList = Array.from(draftMap.keys());
  const [existingInRange, existingByResi, existingReturnLogs] = await Promise.all([
    prisma.pendingReturn.findMany({
      where: {
        channel: "mengantar",
        receivedAt: null,
        syncedAt: { gte: startDate },
      },
      select: { id: true, resi: true },
    }),
    apiResiList.length > 0
      ? prisma.pendingReturn.findMany({
          where: { resi: { in: apiResiList } },
          select: {
            id: true,
            resi: true,
            receivedAt: true,
            _count: { select: { items: true } },
          },
        })
      : Promise.resolve([]),
    apiResiList.length > 0
      ? prisma.returnLog.findMany({
          where: { resi: { in: apiResiList } },
          select: { id: true, resi: true, createdAt: true },
        })
      : Promise.resolve([]),
  ]);

  const existingByResiMap = new Map(existingByResi.map((p) => [p.resi, p]));
  const returnLogByResi = new Map(existingReturnLogs.map((l) => [l.resi, l]));

  // Partition drafts:
  //  - toCreate: resi baru (belum ada di DB) — kalau ada ReturnLog, langsung mark received
  //  - toFullUpdate: existing + (arrivedAt fresh ATAU items existing kosong tapi draft punya items
  //    [self-heal: mapping baru ditambah, rebuild items lama] ATAU markReceivedFrom)
  //  - toTouch: existing dengan items sudah lengkap dan arrivedAt lama (cuma update syncedAt)
  //  - skip: existing dengan receivedAt set (jejak — jangan ganggu)
  type CreateEntry = { draft: PendingReturnDraft; markReceivedFrom?: { id: string; createdAt: Date } };
  type UpdateEntry = { id: string; draft: PendingReturnDraft; markReceivedFrom?: { id: string; createdAt: Date } };
  const toCreate: CreateEntry[] = [];
  const toFullUpdate: UpdateEntry[] = [];
  const toTouchIds: string[] = [];
  for (const draft of draftMap.values()) {
    const existing = existingByResiMap.get(draft.resi);
    if (existing?.receivedAt) continue; // jejak — jangan ganggu
    const log = returnLogByResi.get(draft.resi);
    const markReceivedFrom = log ? { id: log.id, createdAt: log.createdAt } : undefined;
    if (!existing) {
      toCreate.push({ draft, markReceivedFrom });
    } else {
      const isFresh = draft.arrivedAt.getTime() >= freshCutoffMs;
      const itemsIncomplete = existing._count.items === 0 && draft.items.length > 0;
      if (isFresh || markReceivedFrom || itemsIncomplete) {
        toFullUpdate.push({ id: existing.id, draft, markReceivedFrom });
      } else {
        toTouchIds.push(existing.id);
      }
    }
  }

  // Eksekusi paling penting dulu: create row baru. Kalau sync timeout di tengah
  // jalan, data baru sudah masuk DB — sisanya tinggal next-cron.
  if (toCreate.length > 0) {
    const CHUNK = 10;
    for (let i = 0; i < toCreate.length; i += CHUNK) {
      const chunk = toCreate.slice(i, i + CHUNK);
      await Promise.all(
        chunk.map(({ draft, markReceivedFrom }) =>
          prisma.pendingReturn.create({
            data: {
              resi: draft.resi,
              channel: "mengantar",
              warehouseId: draft.warehouseId,
              rawItemName: draft.rawItemName || null,
              arrivedAt: draft.arrivedAt,
              ...(markReceivedFrom
                ? { receivedAt: markReceivedFrom.createdAt, receivedReturnLogId: markReceivedFrom.id }
                : {}),
              items: { create: draft.items },
            },
          })
        )
      );
    }
    stats.created = toCreate.length;
  }

  // Full update: rebuild items + arrivedAt + rawItemName untuk resi yang fresh updates (≤ freshHours).
  // Kalau ReturnLog ada untuk resi ini, sekalian mark received di update yang sama.
  if (toFullUpdate.length > 0) {
    await prisma.pendingReturnItem.deleteMany({
      where: { pendingReturnId: { in: toFullUpdate.map((u) => u.id) } },
    });
    const CHUNK = 10;
    for (let i = 0; i < toFullUpdate.length; i += CHUNK) {
      const chunk = toFullUpdate.slice(i, i + CHUNK);
      await Promise.all(
        chunk.map(({ id, draft, markReceivedFrom }) =>
          prisma.pendingReturn.update({
            where: { id },
            data: {
              channel: "mengantar",
              warehouseId: draft.warehouseId,
              rawItemName: draft.rawItemName || null,
              syncedAt: new Date(),
              arrivedAt: draft.arrivedAt,
              ...(markReceivedFrom
                ? { receivedAt: markReceivedFrom.createdAt, receivedReturnLogId: markReceivedFrom.id }
                : {}),
              items: { create: draft.items },
            },
          })
        )
      );
    }
    stats.fullUpdated = toFullUpdate.length;
  }

  // Light touch: cuma update syncedAt buat resi lama yang masih di pipeline RTS API tapi
  // tidak ada update status terbaru. Tujuan: keep existingInRange comprehensive untuk
  // cleanup logic (kalau syncedAt jadi stale > 30 hari, resi-nya jadi tidak terlacak).
  if (toTouchIds.length > 0) {
    await prisma.pendingReturn.updateMany({
      where: { id: { in: toTouchIds } },
      data: { syncedAt: new Date() },
    });
    stats.touched = toTouchIds.length;
  }

  // Cleanup terakhir: delete row stale (resi hilang dari API). Prioritas paling
  // rendah — kalau timeout sebelum ini, cleanup di-skip (cuma noise di pending list).
  const apiResiSet = new Set(apiResiList);
  const toDelete = existingInRange.filter((p) => !apiResiSet.has(p.resi));
  if (toDelete.length > 0) {
    await prisma.pendingReturn.deleteMany({
      where: { id: { in: toDelete.map((p) => p.id) } },
    });
    stats.deleted = toDelete.length;
  }

  console.log(`[rts-sync] done in ${Date.now() - t0}ms — mode=${stats.mode} fetched=${stats.fetched} created=${stats.created} fullUpdated=${stats.fullUpdated} touched=${stats.touched} deleted=${stats.deleted}`);
  return stats;
}

function parseSyncOpts(req: NextRequest): SyncOpts {
  const { searchParams } = new URL(req.url);
  const backfill = searchParams.get("backfill") === "1";
  const freshHoursRaw = searchParams.get("freshHours");
  const freshHours = freshHoursRaw ? Math.max(1, parseInt(freshHoursRaw)) : undefined;
  return { backfill, freshHours };
}

export async function POST(request: NextRequest) {
  try {
    const stats = await doSync(parseSyncOpts(request));
    return NextResponse.json({ success: true, ...stats });
  } catch (error) {
    console.error("Mengantar RTS sync error:", error);
    return NextResponse.json(
      { error: "Sync gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

// GET handler dipakai sama Vercel Cron (default trigger pake GET). Auth via CRON_SECRET.
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const stats = await doSync(parseSyncOpts(request));
    return NextResponse.json({ success: true, ...stats });
  } catch (error) {
    console.error("Mengantar RTS sync error:", error);
    return NextResponse.json(
      { error: "Sync gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

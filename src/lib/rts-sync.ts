import { prisma } from "@/lib/prisma";
import { parseOriginToWarehouse } from "@/lib/stock-mutation";
import { bulkUpsertUnmappedItems } from "@/lib/bulk-unmapped";
import { fetchAllMengantarPages, MENGANTAR_MAX_PAGE_SIZE } from "@/lib/mengantar-fetch";
import { normalizeMengantarClaimStatus } from "@/lib/mengantar-claim-status";

// Window: scan SELURUH antrian RTS yang masih aktif — bukan cuma createdAt baru.
// API Mengantar cuma bisa filter dateRange by createdAt (BUKAN tanggal jadi RTS) DAN
// antriannya di-sort createdAt desc. Jadi paket yang baru RTS sekarang tapi createdAt
// lama nyangkut di tengah antrian dan KEBUANG kalau window-nya sempit (root cause resi
// yang createdAt > window tapi baru retur). Window harus selebar kedalaman realistis
// siklus create->RTS (per audit antrian: max ~176 hari) biar kebawa semua.
// Tetap di-clamp ke backfillCutoff (floor: sebelum itu dianggap ditangani manual).
// NB: Mengantar menolak size > 100. Full-scan pakai size=100 (~5× halaman vs size=500
// lama). Deadline fetch dinaikkan ke 270s; route maxDuration=300 menyisakan headroom tulis DB.
const RTS_RANGE_DAYS = 240;
export const DEFAULT_BACKFILL_CUTOFF = new Date("2026-03-01T00:00:00.000Z");

// Window untuk daily incremental: hanya upsert resi dengan lastStatusChange dalam 48 jam terakhir.
// Resi yang masih di pipeline RTS tapi tidak update >48h hanya disentuh syncedAt-nya (cheap update).
export const DEFAULT_FRESH_HOURS = 48;

// Anti-flood backlog: full-scan antrian RTS narik RIBUAN paket — per audit antrian, ~87%
// di antaranya jadi RTS > 60 hari lalu (kemungkinan besar sudah ditangani manual di gudang,
// cuma tidak pernah di-scan di StockPilot). Cuma BIKIN PendingReturn baru buat paket yang
// jadi RTS dalam window ini — yang beneran masih actionable buat di-scan. Gate di TANGGAL RTS
// (arrivedAt), bukan createdAt (createdAt = sumbu yang salah, itu root cause bug aslinya).
// Berlaku di semua mode (termasuk backfill) — discovery tetap full, create-nya yang dijaga.
// Row yang SUDAH ada di DB tidak terpengaruh gate ini (lifecycle-nya jalan seperti biasa).
export const CREATE_MAX_RTS_AGE_DAYS = 30;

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
  claimStatus?: unknown;
}

interface PendingReturnDraft {
  resi: string;
  warehouseId: string;
  rawItemName: string;
  claimStatus: string | null;
  arrivedAt: Date | null;
  items: { productId: string; quantity: number }[];
}

export interface SyncOpts {
  /** Backfill mode: upsert SEMUA resi tanpa filter freshHours. Default false (incremental). */
  backfill?: boolean;
  /** Window jam untuk dianggap "fresh" (perlu re-upsert). Default 48 jam. Diabaikan kalau backfill=true. */
  freshHours?: number;
  /** Tanggal paling awal yang ditarik dari API. Default 2026-04-08 (lihat DEFAULT_BACKFILL_CUTOFF).
   *  Mac Mini lewatin override untuk include orders historis. */
  backfillCutoff?: Date;
  /** Dry run: fetch + hitung partition tapi TIDAK menulis/menghapus apa pun. Buat verifikasi read-only. */
  dryRun?: boolean;
}

export async function doSync(opts: SyncOpts = {}) {
  const apiKey = process.env.MENGANTAR_API_KEY;
  const baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) {
    throw new Error("Mengantar API key/base URL belum di-set di env");
  }

  const isBackfill = !!opts.backfill;
  const freshHours = opts.freshHours ?? DEFAULT_FRESH_HOURS;
  const freshCutoffMs = isBackfill ? 0 : Date.now() - freshHours * 3600 * 1000;
  const backfillCutoff = opts.backfillCutoff ?? DEFAULT_BACKFILL_CUTOFF;

  const t0 = Date.now();
  const now = new Date();
  const endDate = new Date(now);
  const startDate = new Date(now);
  startDate.setDate(startDate.getDate() - RTS_RANGE_DAYS);
  // Clamp ke backfillCutoff — jangan tarik lebih awal dari cutoff.
  if (startDate < backfillCutoff) startDate.setTime(backfillCutoff.getTime());

  const { orders: allOrders, fetchComplete, stats: fetchStats } = await fetchAllMengantarPages<MengantarOrder>({
    baseUrl,
    apiKey,
    category: "rts",
    startDate,
    endDate,
    size: MENGANTAR_MAX_PAGE_SIZE,
    // size 100 ≈ 5× halaman dibanding size=500 lama; beri ruang sebelum maxDuration=300.
    deadlineMs: 270_000,
    maxPages: 2000,
  });
  console.log(`[rts-sync] fetched ${allOrders.length} unique orders in ${fetchStats.pages} pages (${fetchStats.elapsedMs}ms, stoppedBy=${fetchStats.stoppedBy}, complete=${fetchComplete})`);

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
    fetchComplete,
    pages: fetchStats.pages,
    unique: fetchStats.unique,
    stoppedBy: fetchStats.stoppedBy,
    mode: isBackfill ? "backfill" : "incremental",
    freshHours,
    created: 0,
    fullUpdated: 0,
    claimUpdated: 0,
    touched: 0,
    deleted: 0,
    deleteSkipped: null as null | { reason: string; candidates: number },
    skippedNotArrived: 0,
    skippedNoResi: 0,
    skippedNoWarehouse: 0,
    skippedNoMapping: 0,
    skippedStaleRts: 0,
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
    // Kalau lastStatusChange kosong/invalid, JANGAN fallback ke new Date() — itu bikin
    // arrivedAt = waktu sync (tanggal retur palsu) yang lalu nyangkut karena gate freshness
    // di bawah ga pernah nganggep tanggal lama "fresh". Biarkan null: display pakai
    // `arrivedAt ?? syncedAt`, dan self-heal di bawah mengoreksi begitu API ngasih tanggal asli.
    const arrivedAtRaw = order.lastStatusChange ? new Date(order.lastStatusChange) : null;
    const arrivedAt = arrivedAtRaw && !isNaN(arrivedAtRaw.getTime())
      ? new Date(arrivedAtRaw.getTime() - 7 * 3600 * 1000)
      : null;

    const goodsDesc = (order.GOODS_DESC ?? "").trim();
    const parsedProducts = goodsDesc ? parseGoodsDescription(goodsDesc) : [];

    const draft: PendingReturnDraft = {
      resi,
      warehouseId,
      rawItemName: goodsDesc,
      claimStatus: normalizeMengantarClaimStatus(order.claimStatus),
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

  // Bulk upsert unmapped items (3 queries total, not N)
  await bulkUpsertUnmappedItems(unmappedNames, "mengantar");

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
            arrivedAt: true,
            claimStatus: true,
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
  //  - toClaimUpdate: existing yang cuma berubah claimStatus; termasuk row yang sudah diterima
  //  - toTouch: existing pending dengan items lengkap, arrivedAt lama, claimStatus tetap
  type CreateEntry = { draft: PendingReturnDraft; markReceivedFrom?: { id: string; createdAt: Date } };
  type UpdateEntry = { id: string; draft: PendingReturnDraft; markReceivedFrom?: { id: string; createdAt: Date } };
  type ClaimUpdateEntry = { id: string; claimStatus: string | null };
  const toCreate: CreateEntry[] = [];
  const toFullUpdate: UpdateEntry[] = [];
  const toClaimUpdate: ClaimUpdateEntry[] = [];
  const toTouchIds: string[] = [];
  for (const draft of draftMap.values()) {
    const existing = existingByResiMap.get(draft.resi);
    const claimStatusChanged = existing != null && existing.claimStatus !== draft.claimStatus;
    // Row received tetap jejak final untuk data penerimaan. Hanya claimStatus yang boleh
    // ikut bergerak mengikuti Mengantar setelah paket selesai di-scan.
    if (existing?.receivedAt) {
      if (claimStatusChanged) {
        toClaimUpdate.push({ id: existing.id, claimStatus: draft.claimStatus });
      }
      continue;
    }
    const log = returnLogByResi.get(draft.resi);
    const markReceivedFrom = log ? { id: log.id, createdAt: log.createdAt } : undefined;
    if (!existing) {
      // Gate anti-flood: skip create kalau RTS-nya udah lama (stale backlog). Tetap create
      // kalau sudah ada ReturnLog (markReceivedFrom) biar jejak konsisten.
      const rtsRecent = draft.arrivedAt != null
        && Date.now() - draft.arrivedAt.getTime() <= CREATE_MAX_RTS_AGE_DAYS * 86400 * 1000;
      if (!rtsRecent && !markReceivedFrom) { stats.skippedStaleRts++; continue; }
      toCreate.push({ draft, markReceivedFrom });
    } else {
      const isFresh = draft.arrivedAt != null && draft.arrivedAt.getTime() >= freshCutoffMs;
      const itemsIncomplete = existing._count.items === 0 && draft.items.length > 0;
      // Self-heal arrivedAt: koreksi row yang tanggalnya beda dari API (mis. dulu kena
      // fallback new Date(), atau status di Mengantar berubah). draft.arrivedAt non-null
      // & beda dari yang tersimpan → full update. Tanggal stabil = ga ada update massal.
      const arrivedAtChanged = draft.arrivedAt != null && existing.arrivedAt?.getTime() !== draft.arrivedAt.getTime();
      if (isFresh || markReceivedFrom || itemsIncomplete || arrivedAtChanged) {
        toFullUpdate.push({ id: existing.id, draft, markReceivedFrom });
        if (claimStatusChanged) stats.claimUpdated++;
      } else if (claimStatusChanged) {
        toClaimUpdate.push({ id: existing.id, claimStatus: draft.claimStatus });
      } else {
        toTouchIds.push(existing.id);
      }
    }
  }

  // toDelete dihitung di sini (sebelum tulisan apa pun) supaya dryRun bisa lapor &
  // cleanup bisa di-gate fetchComplete.
  const apiResiSet = new Set(apiResiList);
  const toDelete = existingInRange.filter((p) => !apiResiSet.has(p.resi));

  if (opts.dryRun) {
    console.log(`[rts-sync] DRY RUN (no writes) — complete=${fetchComplete} create=${toCreate.length} fullUpdate=${toFullUpdate.length} claimUpdate=${stats.claimUpdated + toClaimUpdate.length} touch=${toTouchIds.length} delete=${toDelete.length}`);
    return {
      ...stats,
      dryRun: true,
      wouldCreate: toCreate.length,
      wouldFullUpdate: toFullUpdate.length,
      wouldClaimUpdate: stats.claimUpdated + toClaimUpdate.length,
      wouldTouch: toTouchIds.length,
      wouldDelete: toDelete.length,
      wouldDeleteResis: toDelete.map((p) => p.resi).slice(0, 100),
      toCreateResis: toCreate.map((c) => c.draft.resi),
    };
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
              claimStatus: draft.claimStatus,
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
              claimStatus: draft.claimStatus,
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

  // Update ringan khusus status klaim. Ini sengaja terpisah dari full update supaya
  // row yang sudah diterima tidak kehilangan item/kondisi/data penerimaannya.
  if (toClaimUpdate.length > 0) {
    const CHUNK = 25;
    for (let i = 0; i < toClaimUpdate.length; i += CHUNK) {
      const chunk = toClaimUpdate.slice(i, i + CHUNK);
      await Promise.all(
        chunk.map(({ id, claimStatus }) =>
          prisma.pendingReturn.update({
            where: { id },
            data: { claimStatus, syncedAt: new Date() },
          })
        )
      );
    }
    stats.claimUpdated += toClaimUpdate.length;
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

  // Cleanup terakhir: delete row stale (resi hilang dari API). HANYA kalau fetch LENGKAP
  // (berhenti di empty page) DAN bukan backfill — fetch parsial/cap-truncated TIDAK boleh
  // ngizinin mass-delete (resi yang kebetulan ga muncul ≠ udah bukan retur).
  if (!fetchComplete || isBackfill) {
    if (toDelete.length > 0) {
      stats.deleteSkipped = { reason: isBackfill ? "backfill" : fetchStats.stoppedBy, candidates: toDelete.length };
    }
  } else if (toDelete.length > 0) {
    await prisma.pendingReturn.deleteMany({
      where: { id: { in: toDelete.map((p) => p.id) } },
    });
    stats.deleted = toDelete.length;
  }

  // Marker run terakhir (buat heartbeat/deteksi eksternal). Tabel KV existing → no schema change.
  await prisma.mengantarSyncState.upsert({
    where: { key: "returns_sync_last_run" },
    create: { key: "returns_sync_last_run", value: JSON.stringify(stats) },
    update: { value: JSON.stringify(stats) },
  }).catch((e) => console.error("[rts-sync] gagal tulis marker:", e));

  console.log(`[rts-sync] done in ${Date.now() - t0}ms — mode=${stats.mode} complete=${stats.fetchComplete} fetched=${stats.fetched} created=${stats.created} fullUpdated=${stats.fullUpdated} claimUpdated=${stats.claimUpdated} touched=${stats.touched} deleted=${stats.deleted} deleteSkipped=${JSON.stringify(stats.deleteSkipped)}`);
  return stats;
}

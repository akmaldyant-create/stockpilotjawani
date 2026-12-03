import { prisma as realPrisma } from "@/lib/prisma";
import { listInProcessForInput as realListInProcess, type ScalevInputOrderRaw } from "@/lib/scalev-client";
import { validateKodeposBatch as realValidateKodepos } from "@/lib/kodepos";
import { recordUnmappedItems as realRecordUnmapped } from "@/lib/mengantar-stock-check";
import { classifyWithAutoScoreDetailed as realClassify, finalizeBucket, hasPendingNotes, type PriorityOrder } from "@/lib/mengantar-prioritize";
import {
  closeActiveInputMengantarRun as realCloseRun,
  getAwaitingPackingStock as realAwaitingPacking,
  saveRunAllocation as realSaveAllocation,
  startInputMengantarRun as realStartRun,
} from "@/lib/input-mengantar-cycle";
import { canonicalMengantarOrigin } from "@/lib/stock-mutation";
import { listMengantarAssignees as realListAssignees } from "@/lib/mengantar-create";
import { resolveMengantarAssignee } from "@/lib/mengantar-assignee";
import type { PrismaClient } from "@prisma/client";

export type PullProgress = {
  ordersProcessed: number;
  ordersTotal: number;
  scoresChecked: number;
  scoresTotal: number;
};

export type PullResult = {
  success: true;
  pulled: number;
  skipped: number;
  counts: { ready: number; needs_review: number; bad_kodepos: number; stok_kurang: number };
  removedStale: number;
} & PullProgress;

export type PullPorts = {
  prisma?: PrismaClient;
  listInProcessForInput?: typeof realListInProcess;
  listMengantarAssignees?: typeof realListAssignees;
  classifyWithAutoScoreDetailed?: typeof realClassify;
  validateKodeposBatch?: typeof realValidateKodepos;
  getAwaitingPackingStock?: typeof realAwaitingPacking;
  startInputMengantarRun?: typeof realStartRun;
  saveRunAllocation?: typeof realSaveAllocation;
  recordUnmappedItems?: typeof realRecordUnmapped;
  closeActiveInputMengantarRun?: typeof realCloseRun;
  onProgress?: (progress: PullProgress) => Promise<void> | void;
};

// Tarik order Scalev status in_process, klasifikasi 3 tahap BERURUTAN: cek stok/gudang
// dulu, baru kodepos, notes, dan mapping CS — order berhenti di tahap pertama yang gagal (gak lanjut
// ke tahap berikutnya), lalu upsert ke staging InputMengantarOrder. TERPISAH dari sync
// sales (scalev/sync). Dipicu manual dari tombol di halaman Input Mengantar.
//
// Cek stok/gudang yang sama diulang lagi di send/route.ts sebagai gerbang terakhir (stok
// bisa berubah di antara waktu tarik & kirim).

function courierMengantar(o: ScalevInputOrderRaw): string | null {
  const cs = o.courier_service;
  return cs?.code_mengantar ?? cs?.courier?.code_mengantar ?? null;
}
function serviceCode(o: ScalevInputOrderRaw): string | null {
  return o.courier_service?.code ?? o.courier_service?.name ?? null;
}
function goods(o: ScalevInputOrderRaw): { desc: string | null; qty: number; lineItems: { name: string; qty: number }[] } {
  const fv = o.final_variants ?? {};
  // Simpan rincian per barang (cek stok saat "Kirim") plus teks nama gabungan + total qty
  // (tampilan staging). Teks Isi Paket Mengantar disusun ulang dari lineItems saat kirim.
  const entries = Object.entries(fv).map(([name, v]) => ({ name, qty: Number(v) || 0 }));
  const names = entries.map((e) => e.name);
  const qty = entries.reduce((a, e) => a + e.qty, 0);
  return { desc: names.length ? names.join(", ") : null, qty, lineItems: entries };
}

export async function pullInputMengantar(ports: PullPorts = {}): Promise<PullResult> {
  const prisma = ports.prisma ?? realPrisma;
  const listInProcessForInput = ports.listInProcessForInput ?? realListInProcess;
  const listMengantarAssignees = ports.listMengantarAssignees ?? realListAssignees;
  const classifyWithAutoScoreDetailed = ports.classifyWithAutoScoreDetailed ?? realClassify;
  const validateKodeposBatch = ports.validateKodeposBatch ?? realValidateKodepos;
  const getAwaitingPackingStock = ports.getAwaitingPackingStock ?? realAwaitingPacking;
  const startInputMengantarRun = ports.startInputMengantarRun ?? realStartRun;
  const saveRunAllocation = ports.saveRunAllocation ?? realSaveAllocation;
  const recordUnmappedItems = ports.recordUnmappedItems ?? realRecordUnmapped;
  const closeActiveInputMengantarRun = ports.closeActiveInputMengantarRun ?? realCloseRun;
  let ordersProcessed = 0;
  let ordersTotal = 0;
  let scoresChecked = 0;
  let scoresTotal = 0;
  let openedRun = false;
  const report = async () => {
    if (!ports.onProgress) return;
    await ports.onProgress({ ordersProcessed, ordersTotal, scoresChecked, scoresTotal });
  };

  try {
    const orders = await listInProcessForInput();
    const currentIds = orders.map((o) => o.id);

    // Muat state lama untuk menjaga persetujuan notes yang isinya belum berubah. Order yang
    // sudah terkirim atau hasil kirimnya belum pasti dilindungi lintas siklus. "Dihapus"
    // cuma berlaku pada satu run dan boleh dievaluasi lagi pada tarikan berikutnya.
    const existingRows = await prisma.inputMengantarOrder.findMany({
      where: { scalevOrderId: { in: currentIds } },
      select: { scalevOrderId: true, bucket: true, reviewedNotes: true },
    });
    const existingById = new Map(existingRows.map((x) => [x.scalevOrderId, x]));
    const skipIds = new Set(existingRows.filter((x) => ["sent", "send_uncertain"].includes(x.bucket)).map((x) => x.scalevOrderId));

    const toProcess = orders.filter((o) => !skipIds.has(o.id));
    ordersTotal = toProcess.length;
    await report();

    // Scalev dan Mengantar memakai ID user yang berbeda. Resolusi order hanya lewat mapping
    // ID permanen; daftar user Mengantar tetap dibaca sekali untuk memastikan target mapping
    // belum dihapus/nonaktif sebelum run lama ditutup.
    const scalevHandlerIds = [...new Set(
      toProcess
        .map((order) => String(order.handler?.id ?? "").trim())
        .filter(Boolean),
    )];
    const [handlerMappings, mengantarAssignees] = toProcess.length > 0
      ? await Promise.all([
          prisma.inputMengantarHandlerMapping.findMany({
            where: { scalevHandlerId: { in: scalevHandlerIds } },
            select: { scalevHandlerId: true, mengantarAssigneeId: true },
          }),
          listMengantarAssignees(),
        ])
      : [[], []];
    const assigneeByIdx = toProcess.map((order) =>
      resolveMengantarAssignee(order.handler, handlerMappings, mengantarAssignees),
    );

    // Resolve store.id Scalev tiap order ke ScalevStore internal (dipakai cek stok buat
    // nentuin barang belum ke-mapping ditandai source "scalev" atau "mengantar").
    const scalevStoreIds = [...new Set(toProcess.map((o) => o.store?.id).filter((x): x is number => x != null))];
    const stores = scalevStoreIds.length
      ? await prisma.scalevStore.findMany({ where: { scalevStoreId: { in: scalevStoreIds } }, select: { id: true, scalevStoreId: true } })
      : [];
    const storeIdByScalevId = new Map(stores.map((s) => [s.scalevStoreId, s.id]));

    const goodsByIdx = toProcess.map((o) => goods(o));
    const storeIdByIdx = toProcess.map((o) => (o.store?.id != null ? (storeIdByScalevId.get(o.store.id) ?? null) : null));

    // TAHAP 1: stok/gudang — dicek DULUAN untuk SEMUA order, SEKALIGUS memprioritaskan
    // (tanggal konfirmasi → COD → skor penerima) saat stok rebutan + cek skor semua calon
    // order yang dapat lolos stok. Order-nya sendiri belum ada di InputMengantarOrder jadi
    // classify dipanggil langsung.
    const stockInputs: PriorityOrder[] = toProcess.map((o, i) => ({
      scalevOrderId: o.id,
      orderId: o.order_id,
      origin: canonicalMengantarOrigin(o.warehouse?.name),
      goodsDesc: goodsByIdx[i].desc,
      quantity: goodsByIdx[i].qty || null,
      lineItems: goodsByIdx[i].lineItems,
      storeId: storeIdByIdx[i],
      confirmedAt: o.confirmed_time ? new Date(o.confirmed_time) : null,
      paymentMethod: o.payment_method ?? null,
      receiverScoreRate: null, // fresh dari Scalev
      receiverPhone: o.destination_address?.phone ?? null,
      courier: courierMengantar(o),
      receiverScoreCheckedAt: null,
      receiverScoreTotal: null,
      receiverScoreRts: null,
      receiverScoreUndelivered: null,
    }));
    // Dua lintasan di dalam fungsi ini memastikan API skor dipanggil saat Tarik Order saja:
    // semua calon order siap memperoleh skor, lalu pembagian stok final diulang. Skor
    // non-COD disimpan untuk pengecekan tampilan dan tidak memengaruhi pembagian stok.
    const awaitingPacking = await getAwaitingPackingStock(prisma);
    const stockResult = await classifyWithAutoScoreDetailed(prisma, stockInputs, {
      stock: { reservedStock: awaitingPacking },
      onScoreProgress: async (checked, total) => {
        scoresChecked = checked;
        scoresTotal = total;
        await report();
      },
    });
    const stockClassification = stockResult.classification;

    // TAHAP 2: kodepos — cuma untuk order yang lolos tahap stok.
    const passedStockIdx: number[] = [];
    toProcess.forEach((o, i) => {
      if (stockClassification.get(o.id)?.status === "proceed") passedStockIdx.push(i);
    });
    const validation = await validateKodeposBatch(
      prisma,
      passedStockIdx.map((i) => {
        const d = toProcess[i].destination_address ?? {};
        return { province: d.province, city: d.city, kecamatan: d.subdistrict, postalCode: d.postal_code };
      }),
    );
    const validByIdx = new Map<number, (typeof validation)[number]>();
    passedStockIdx.forEach((origIdx, k) => validByIdx.set(origIdx, validation[k]));

    // Baru tutup run lama setelah seluruh fetch/klasifikasi eksternal berhasil. Kalau Scalev,
    // skor, atau validasi kodepos gagal, siklus yang sedang dikerjakan staf tetap utuh.
    const run = await startInputMengantarRun(prisma);
    openedRun = true;

    const counts = { ready: 0, needs_review: 0, bad_kodepos: 0, stok_kurang: 0 };
    const unmappedEntries: { name: string; storeId: string | null }[] = [];

    // Upsert per-order (chunked concurrency).
    const CHUNK = 20;
    for (let i = 0; i < toProcess.length; i += CHUNK) {
      const slice = toProcess.slice(i, i + CHUNK);
      await Promise.all(
        slice.map((o, j) => {
          const idx = i + j;
          const d = o.destination_address ?? {};
          const stockC = stockClassification.get(o.id)!;

          // Rekam barang belum ke-mapping (efek samping yang tidak ditangani finalizeBucket).
          if (stockC.status === "stok_kurang" && stockC.reason === "unmapped_item") {
            stockC.unmappedNames.forEach((n) => unmappedEntries.push({ name: n, storeId: storeIdByIdx[idx] }));
          }

          // Bucket akhir lewat gerbang bersama: stok → kodepos → notes → mapping CS.
          const pendingNotes = hasPendingNotes(o.notes, existingById.get(o.id)?.reviewedNotes);
          const { bucket, suggestedKodepos, validationNote, needsReviewReason, suggestedWarehouse } = finalizeBucket(
            stockC,
            validByIdx.get(idx),
            pendingNotes,
            assigneeByIdx[idx].issue,
          );
          counts[bucket]++;

          const g = goodsByIdx[idx];
          const data = {
            orderId: o.order_id,
            bucket,
            runId: run.id,
            receiverName: d.name ?? null,
            receiverPhone: d.phone ?? null,
            address: d.address ?? null,
            province: d.province ?? null,
            city: d.city ?? null,
            kecamatan: d.subdistrict ?? null,
            postalCode: d.postal_code ?? null,
            notes: o.notes ?? null,
            courier: courierMengantar(o),
            courierService: serviceCode(o),
            origin: canonicalMengantarOrigin(o.warehouse?.name), // nama gudang = PICKUP_NAME Mengantar
            weight: o.total_weight ?? null,
            quantity: g.qty || null,
            goodsDesc: g.desc,
            // Nama kolom `codAmount` dipertahankan untuk kompatibilitas database lama,
            // tetapi nilainya adalah TOTAL BAYAR Scalev untuk COD maupun non-COD.
            // Ke Mengantar, nilai ini dikirim sebagai `COD` atau `goodsValue` sesuai metode.
            codAmount: Math.round(Number(o.gross_revenue) || 0),
            paymentMethod: o.payment_method ?? null,
            scalevHandlerId: o.handler?.id == null ? null : String(o.handler.id),
            scalevHandlerName: o.handler?.fullname?.trim() || null,
            scalevHandlerEmail: o.handler?.email?.trim() || null,
            mengantarAssigneeId: assigneeByIdx[idx].assigneeId,
            confirmedAt: o.confirmed_time ? new Date(o.confirmed_time) : null,
            lineItems: g.lineItems,
            storeId: storeIdByIdx[idx],
            suggestedKodepos,
            validationNote,
            needsReviewReason,
            suggestedWarehouse,
            ...(stockInputs[idx].receiverScoreCheckedAt
              ? {
                  receiverScoreRate: stockInputs[idx].receiverScoreRate,
                  receiverScoreTotal: stockInputs[idx].receiverScoreTotal,
                  receiverScoreRts: stockInputs[idx].receiverScoreRts,
                  receiverScoreUndelivered: stockInputs[idx].receiverScoreUndelivered,
                  receiverScoreCheckedAt: stockInputs[idx].receiverScoreCheckedAt,
                }
              : {}),
          };

          return prisma.inputMengantarOrder.upsert({
            where: { scalevOrderId: o.id },
            create: { scalevOrderId: o.id, ...data },
            update: data,
          });
        }),
      );
      ordersProcessed = Math.min(ordersTotal, i + slice.length);
      await report();
    }

    // Simpan snapshot SKU+qty pemenang stok. Ini alokasi lunak: Inventory tidak berubah.
    // Snapshot akan beralih menjadi AWAITING_PACKING setelah Mengantar mengembalikan resi.
    const allocatable = toProcess.flatMap((o) => {
      const allocation = stockResult.allocations.get(o.id);
      return allocation ? [{ order: o, allocation }] : [];
    });
    const ALLOC_CHUNK = 10;
    for (let i = 0; i < allocatable.length; i += ALLOC_CHUNK) {
      const slice = allocatable.slice(i, i + ALLOC_CHUNK);
      await Promise.all(
        slice.map(({ order, allocation }) =>
          saveRunAllocation(prisma, run.id, { scalevOrderId: order.id, orderId: order.order_id }, allocation),
        ),
      );
    }

    if (unmappedEntries.length > 0) await recordUnmappedItems(prisma, unmappedEntries);

    // Bersihkan entri lama non-terminal yang sudah tidak in_process lagi.
    const del = await prisma.inputMengantarOrder.deleteMany({
      where: {
        bucket: { in: ["ready", "needs_review", "bad_kodepos", "stok_kurang"] },
        scalevOrderId: { notIn: currentIds },
      },
    });

    ordersProcessed = ordersTotal;
    await report();
    return {
      success: true,
      pulled: orders.length,
      skipped: skipIds.size,
      counts,
      removedStale: del.count,
      ordersProcessed,
      ordersTotal,
      scoresChecked,
      scoresTotal,
    };
  } catch (error) {
    if (openedRun) {
      try {
        await closeActiveInputMengantarRun(prisma, "pull_failed");
      } catch {
        // Error asli yang menutup job. Penutupan run yang gagal tidak menggantinya.
      }
    }
    throw error;
  }
}

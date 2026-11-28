// Orkestrasi prioritas fulfillment Input Mengantar. Menyatukan 3 hal yang butuh EFEK
// SAMPING (jadi dipisah dari mengantar-stock-check.ts yang murni):
//  1. classifyWithAutoScore  — khusus proses Tarik Order: klasifikasi awal untuk menemukan
//     seluruh calon yang bisa lolos stok, ambil skor penerimanya, lalu klasifikasi ulang.
//  2. finalizeBucket         — tentukan bucket akhir dari stok → kodepos → notes → CS
//     (dipakai bareng oleh pull/route.ts dan reprioritizeInputMengantar biar konsisten).
//  3. reprioritizeInputMengantar — hitung ulang SEMUA gerbang memakai skor yang sudah di-cache
//     saat Tarik Order. Fungsi ini tidak pernah memanggil API skor.
import type { InputMengantarOrder, PrismaClient } from "@prisma/client";
import {
  classifyOrdersForSendDetailed,
  comparePriority,
  type ClassifyDetailed,
  type OrderForStockCheck,
  type StockCheckOptions,
  type StockClassification,
} from "@/lib/mengantar-stock-check";
import { getReceiverScore } from "@/lib/mengantar-create";
import { validateKodeposBatch, type KodeposResult } from "@/lib/kodepos";
import { refillInputMengantarRun } from "@/lib/input-mengantar-cycle";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";

export type ActiveBucket = "ready" | "needs_review" | "bad_kodepos" | "stok_kurang";
export const ACTIVE_INPUT_BUCKETS: ActiveBucket[] = ["stok_kurang", "bad_kodepos", "needs_review", "ready"];

// Input klasifikasi + data yang diperlukan buat auto-cek skor (no HP + kurir + status cek).
export type PriorityOrder = OrderForStockCheck & {
  receiverPhone: string | null;
  courier: string | null;
  // Sudah pernah dicek skornya? Pakai ini (BUKAN receiverScoreRate) buat nentuin kandidat
  // auto-cek — biar order "tanpa histori" (rate null tapi sudah dicek) TIDAK dicek ulang terus.
  receiverScoreCheckedAt: Date | null;
  receiverScoreTotal: number | null;
  receiverScoreRts: number | null;
  receiverScoreUndelivered: number | null;
};

/**
 * Klasifikasi stok berprioritas dengan cek skor untuk seluruh calon yang bisa lolos
 * gerbang stok. Fungsi ini HANYA boleh dipanggil dari proses Tarik Order.
 *
 * Kenapa dua lintasan: klasifikasi pertama memisahkan order yang secara struktur mustahil
 * lolos (mapping/gudang/stok benar-benar tidak tersedia) dari calon yang perlu dicek.
 * Skor lalu diambil untuk order yang lolos lintasan pertama DAN semua order yang sedang
 * berebut stok, agar hasil akhir Siap Input selalu punya skor tanpa membuang request untuk
 * masalah struktural. Skor non-COD hanya disimpan untuk tampilan dan tidak memengaruhi
 * alokasi. Hasil akhirnya diklasifikasi ulang agar tiebreak COD memakai skor terbaru.
 */
export async function classifyWithAutoScore(
  prisma: PrismaClient,
  orders: PriorityOrder[],
  opts: {
    maxScoreFetch?: number;
    stock?: StockCheckOptions;
    onScoreProgress?: (checked: number, total: number) => Promise<void> | void;
  } = {},
): Promise<Map<string, StockClassification>> {
  return (await classifyWithAutoScoreDetailed(prisma, orders, opts)).classification;
}

export async function classifyWithAutoScoreDetailed(
  prisma: PrismaClient,
  orders: PriorityOrder[],
  opts: {
    maxScoreFetch?: number;
    stock?: StockCheckOptions;
    onScoreProgress?: (checked: number, total: number) => Promise<void> | void;
  } = {},
): Promise<ClassifyDetailed> {
  const maxScoreFetch = opts.maxScoreFetch ?? Number.POSITIVE_INFINITY;
  const first = await classifyOrdersForSendDetailed(prisma, orders, opts.stock);
  if (maxScoreFetch <= 0) {
    if (opts.onScoreProgress) await opts.onScoreProgress(0, 0);
    return first;
  }

  // Kandidat auto-cek: seluruh order yang lolos stok pada lintasan pertama, ditambah semua
  // order yang bersaing (calon pemenangnya bisa berubah setelah skor COD diketahui).
  const eligibleIds = new Set(
    orders
      .filter((o) => first.classification.get(o.scalevOrderId)?.status === "proceed")
      .map((o) => o.scalevOrderId),
  );
  const needScore = orders
    .filter(
      (o) =>
        (eligibleIds.has(o.scalevOrderId) || first.contendedOrderIds.has(o.scalevOrderId)) &&
        !o.receiverScoreCheckedAt &&
        o.receiverPhone &&
        o.courier,
    )
    .sort(comparePriority);
  if (needScore.length === 0) {
    if (opts.onScoreProgress) await opts.onScoreProgress(0, 0);
    return first;
  }

  // Dedup per no HP (1 no HP bisa punya beberapa order), lalu batasi jumlah no HP per run.
  const byPhone = new Map<string, PriorityOrder[]>();
  for (const o of needScore) {
    const list = byPhone.get(o.receiverPhone!) ?? [];
    list.push(o);
    byPhone.set(o.receiverPhone!, list);
  }

  const allPhones = [...byPhone.keys()];
  const phones = allPhones.slice(0, maxScoreFetch);
  if (allPhones.length > phones.length) {
    console.log(`[prioritize] cek skor dibatasi: ${phones.length}/${allPhones.length} no HP run ini, sisanya menyusul.`);
  }
  const CONCURRENCY = 6;
  let checkedPhones = 0;
  if (opts.onScoreProgress) await opts.onScoreProgress(0, phones.length);
  for (let i = 0; i < phones.length; i += CONCURRENCY) {
    const slice = phones.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async (phone) => {
        const list = byPhone.get(phone)!;
        try {
          const score = await getReceiverScore(phone);
          const checkedAt = new Date();
          await Promise.all(
            list.map((o) => {
              const c = o.courier ? score[o.courier] : undefined;
              o.receiverScoreRate = c?.rate ?? null; // mutasi in-memory → dipakai lintasan ke-2
              o.receiverScoreTotal = c?.total ?? null;
              o.receiverScoreRts = c?.rts ?? null;
              o.receiverScoreUndelivered = c?.undelivered ?? null;
              o.receiverScoreCheckedAt = checkedAt;
              // Cache ke DB (updateMany = tidak error walau row belum ada, mis. saat Tarik Order).
              return prisma.inputMengantarOrder.updateMany({
                where: { scalevOrderId: o.scalevOrderId },
                data: {
                  receiverScoreRate: c?.rate ?? null,
                  receiverScoreTotal: o.receiverScoreTotal,
                  receiverScoreRts: o.receiverScoreRts,
                  receiverScoreUndelivered: o.receiverScoreUndelivered,
                  receiverScoreCheckedAt: checkedAt,
                },
              });
            }),
          );
        } catch (e) {
          console.error(`[prioritize] gagal cek skor ${phone}:`, e instanceof Error ? e.message : e);
        }
      }),
    );
    checkedPhones += slice.length;
    if (opts.onScoreProgress) await opts.onScoreProgress(checkedPhones, phones.length);
  }

  // Lintasan ke-2: klasifikasi ulang dengan skor yang sudah lengkap (mutasi in-memory di atas).
  return classifyOrdersForSendDetailed(prisma, orders, opts.stock);
}

export type FinalizedBucket = {
  bucket: ActiveBucket;
  suggestedKodepos: string | null;
  validationNote: string | null;
  needsReviewReason: string | null;
  suggestedWarehouse: string | null;
};

function normalizedNotes(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

/** Notes hanya dianggap lolos kalau kosong atau isinya persis sama dengan yang sudah disetujui. */
export function hasPendingNotes(notes: unknown, reviewedNotes: unknown): boolean {
  const current = normalizedNotes(notes);
  return current !== "" && current !== normalizedNotes(reviewedNotes);
}

/**
 * Tentukan bucket akhir mengikuti urutan gerbang yang SAMA seperti pull/route.ts:
 * stok → kodepos → notes → mapping CS. Dipakai bareng oleh Tarik Order dan Reprioritas biar tidak
 * pernah ada order yang "promosi" ke Siap Input tanpa lewat cek kodepos.
 */
export function finalizeBucket(
  stockC: StockClassification | undefined,
  kodepos: KodeposResult | undefined,
  pendingNotes: boolean,
  assigneeIssue: string | null = null,
): FinalizedBucket {
  if (stockC?.status === "stok_kurang") {
    return {
      bucket: "stok_kurang",
      suggestedKodepos: null,
      validationNote: stockC.note,
      needsReviewReason: stockC.reason,
      suggestedWarehouse: stockC.reason === "gudang_mismatch" ? stockC.suggestedWarehouse : null,
    };
  }
  // Lolos stok → cek kodepos.
  if (!kodepos?.valid) {
    return { bucket: "bad_kodepos", suggestedKodepos: kodepos?.suggestion ?? null, validationNote: kodepos?.note ?? null, needsReviewReason: null, suggestedWarehouse: null };
  }
  // Lolos kodepos → cek notes.
  if (pendingNotes) {
    return { bucket: "needs_review", suggestedKodepos: null, validationNote: null, needsReviewReason: null, suggestedWarehouse: null };
  }
  // Lolos notes → handler Scalev wajib sudah terpetakan ke `_id` user Mengantar.
  if (assigneeIssue) {
    return {
      bucket: "needs_review",
      suggestedKodepos: null,
      validationNote: assigneeIssue,
      needsReviewReason: "assignee_unmapped",
      suggestedWarehouse: null,
    };
  }
  return { bucket: "ready", suggestedKodepos: null, validationNote: null, needsReviewReason: null, suggestedWarehouse: null };
}

export type ReprioritizeResult = {
  considered: number;
  changed: number;
  counts: Record<ActiveBucket, number>;
};

export type GateEvaluationResult = ReprioritizeResult & {
  finalizedById: Map<string, FinalizedBucket>;
};

/**
 * Evaluasi state machine atas sekumpulan row. `persist=false` dipakai dry-run agar seluruh
 * gerbang tetap diperiksa tanpa mengubah database.
 */
export async function evaluateInputMengantarRows(
  prisma: PrismaClient,
  rows: InputMengantarOrder[],
  opts: { persist?: boolean } = {},
): Promise<GateEvaluationResult> {
  const counts: Record<ActiveBucket, number> = { ready: 0, needs_review: 0, bad_kodepos: 0, stok_kurang: 0 };
  const finalizedById = new Map<string, FinalizedBucket>();
  if (rows.length === 0) return { considered: 0, changed: 0, counts, finalizedById };

  const inputs: PriorityOrder[] = rows.map((r) => ({
    scalevOrderId: r.scalevOrderId,
    orderId: r.orderId,
    origin: r.origin,
    goodsDesc: r.goodsDesc,
    quantity: r.quantity,
    lineItems: r.lineItems,
    storeId: r.storeId,
    confirmedAt: r.confirmedAt,
    paymentMethod: r.paymentMethod,
    receiverScoreRate: r.receiverScoreRate,
    receiverPhone: r.receiverPhone,
    courier: r.courier,
    receiverScoreCheckedAt: r.receiverScoreCheckedAt,
    receiverScoreTotal: r.receiverScoreTotal,
    receiverScoreRts: r.receiverScoreRts,
    receiverScoreUndelivered: r.receiverScoreUndelivered,
  }));

  // Penting: evaluator ini hanya memakai skor cache. API skor cuma dipanggil saat Tarik Order.
  const classification = (await classifyOrdersForSendDetailed(prisma, inputs)).classification;
  const proceedRows = rows.filter((r) => classification.get(r.scalevOrderId)?.status === "proceed");
  const kodeposResults = await validateKodeposBatch(
    prisma,
    proceedRows.map((r) => ({ province: r.province, city: r.city, kecamatan: r.kecamatan, postalCode: r.postalCode })),
  );
  const kodeposById = new Map<string, KodeposResult>();
  proceedRows.forEach((r, i) => kodeposById.set(r.scalevOrderId, kodeposResults[i]));

  let changed = 0;
  const updates: Promise<unknown>[] = [];
  for (const r of rows) {
    const stockC = classification.get(r.scalevOrderId);
    const f = finalizeBucket(
      stockC,
      kodeposById.get(r.scalevOrderId),
      hasPendingNotes(r.notes, r.reviewedNotes),
      getStoredAssigneeIssue(r),
    );
    finalizedById.set(r.scalevOrderId, f);
    counts[f.bucket]++;

    const dirty =
      f.bucket !== r.bucket ||
      f.validationNote !== r.validationNote ||
      f.needsReviewReason !== r.needsReviewReason ||
      f.suggestedWarehouse !== r.suggestedWarehouse ||
      f.suggestedKodepos !== r.suggestedKodepos;
    if (!dirty) continue;
    changed++;
    if (opts.persist === false) continue;
    updates.push(
      prisma.inputMengantarOrder.update({
        where: { scalevOrderId: r.scalevOrderId },
        data: {
          bucket: f.bucket,
          validationNote: f.validationNote,
          needsReviewReason: f.needsReviewReason,
          suggestedWarehouse: f.suggestedWarehouse,
          suggestedKodepos: f.suggestedKodepos,
        },
      }),
    );
  }
  await Promise.all(updates);

  return { considered: rows.length, changed, counts, finalizedById };
}

/**
 * Isi slot kosong pada siklus aktif tanpa mengacak order yang sudah menang stok. Gerbang
 * downstream tidak pernah kembali ke stok hanya karena kodepos/notes/mapping CS diperbaiki.
 */
export async function reprioritizeInputMengantar(
  prisma: PrismaClient,
  _opts: { additionalOrderIds?: string[] } = {},
): Promise<ReprioritizeResult> {
  void _opts;
  const refill = await refillInputMengantarRun(prisma);
  const counts: Record<ActiveBucket, number> = { ready: 0, needs_review: 0, bad_kodepos: 0, stok_kurang: 0 };
  if (refill.runId) {
    const grouped = await prisma.inputMengantarOrder.groupBy({
      by: ["bucket"],
      where: { runId: refill.runId, bucket: { in: ACTIVE_INPUT_BUCKETS } },
      _count: { _all: true },
    });
    for (const row of grouped) {
      if ((ACTIVE_INPUT_BUCKETS as string[]).includes(row.bucket)) counts[row.bucket as ActiveBucket] = row._count._all;
    }
  }
  return { considered: refill.considered, changed: refill.promoted.length, counts };
}

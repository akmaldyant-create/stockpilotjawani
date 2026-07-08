// Orkestrasi prioritas fulfillment Input Mengantar. Menyatukan 3 hal yang butuh EFEK
// SAMPING (jadi dipisah dari mengantar-stock-check.ts yang murni):
//  1. classifyWithAutoScore  — klasifikasi stok berprioritas + AUTO-CEK skor penerima untuk
//     kandidat COD yang bersaing (dua-lintasan: klasifikasi pakai skor cache → kalau ada
//     COD bersaing tanpa skor, ambil skornya → klasifikasi ulang dengan skor lengkap).
//  2. finalizeBucket         — tentukan bucket akhir dari hasil stok → kodepos → notes
//     (dipakai bareng oleh pull/route.ts dan reprioritizeInputMengantar biar konsisten).
//  3. reprioritizeInputMengantar — HITUNG ULANG prioritas atas order yang tersimpan (tanpa
//     narik ulang dari Scalev). Dipicu otomatis tiap stok BERTAMBAH (PO diterima / upload
//     stok) supaya order backlog otomatis "naik" ke Siap Input begitu barang datang.
import type { PrismaClient } from "@prisma/client";
import {
  classifyOrdersForSendDetailed,
  comparePriority,
  type OrderForStockCheck,
  type StockClassification,
} from "@/lib/mengantar-stock-check";
import { getReceiverScore } from "@/lib/mengantar-create";
import { validateKodeposBatch, type KodeposResult } from "@/lib/kodepos";

export type ActiveBucket = "ready" | "needs_review" | "bad_kodepos" | "stok_kurang";

// Batas jumlah no HP yang di-auto-cek skornya per satu kali jalan. API skor Mengantar ~2 dtk
// per panggilan (185 order pernah makan ~62s) → harus dibatasi biar muat di 60s Vercel.
// Kandidat yang belum kebagian giliran tetap "belum dicek" dan akan dicek di run berikutnya
// (mis. saat halaman dibuka lagi) — jadi backlog terkuras bertahap, tidak sekaligus.
const DEFAULT_MAX_SCORE_FETCH = 80;

// Input klasifikasi + data yang diperlukan buat auto-cek skor (no HP + kurir + status cek).
export type PriorityOrder = OrderForStockCheck & {
  receiverPhone: string | null;
  courier: string | null;
  // Sudah pernah dicek skornya? Pakai ini (BUKAN receiverScoreRate) buat nentuin kandidat
  // auto-cek — biar order "tanpa histori" (rate null tapi sudah dicek) TIDAK dicek ulang terus.
  receiverScoreCheckedAt: Date | null;
};

/**
 * Klasifikasi stok berprioritas DENGAN auto-cek skor penerima untuk kandidat COD yang
 * bersaing. Mengembalikan map bucket per order.
 *
 * Kenapa dua lintasan: skor cuma menentukan tiebreak antar COD tanggal sama yang REBUTAN
 * stok. Kita baru tahu siapa yang rebutan SETELAH klasifikasi pertama. Jadi: klasifikasi
 * dulu pakai skor yang sudah ada → ambil skor HANYA untuk COD bersaing yang belum punya
 * skor (jumlahnya sedikit, aman < 60 dtk) → klasifikasi lagi. Ini juga men-cache skor ke
 * kolom row (kalau row-nya sudah ada; saat "Tarik Order" row belum dibuat jadi write-nya
 * no-op — tidak apa, skor tetap dipakai buat bucketing lewat mutasi in-memory).
 */
export async function classifyWithAutoScore(
  prisma: PrismaClient,
  orders: PriorityOrder[],
  opts: { maxScoreFetch?: number } = {},
): Promise<Map<string, StockClassification>> {
  const maxScoreFetch = opts.maxScoreFetch ?? DEFAULT_MAX_SCORE_FETCH;
  const first = await classifyOrdersForSendDetailed(prisma, orders);
  if (maxScoreFetch <= 0) return first.classification;

  // Kandidat auto-cek: COD yang BERSAING, PUNYA no HP + kurir, dan BELUM pernah dicek skornya.
  // Didahulukan yang prioritasnya tinggi (paling dekat cutoff menang/kalah) supaya kalaupun
  // kena batas, yang paling menentukan sudah dapat skor duluan.
  const needScore = orders
    .filter(
      (o) =>
        first.contendedOrderIds.has(o.scalevOrderId) &&
        o.paymentMethod === "cod" &&
        !o.receiverScoreCheckedAt &&
        o.receiverPhone &&
        o.courier,
    )
    .sort(comparePriority);
  if (needScore.length === 0) return first.classification;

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
    console.log(`[prioritize] auto-cek skor dibatasi: ${phones.length}/${allPhones.length} no HP run ini, sisanya menyusul.`);
  }
  const CONCURRENCY = 6;
  for (let i = 0; i < phones.length; i += CONCURRENCY) {
    const slice = phones.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async (phone) => {
        const list = byPhone.get(phone)!;
        try {
          const score = await getReceiverScore(phone);
          await Promise.all(
            list.map((o) => {
              const c = o.courier ? score[o.courier] : undefined;
              o.receiverScoreRate = c?.rate ?? null; // mutasi in-memory → dipakai lintasan ke-2
              // Cache ke DB (updateMany = tidak error walau row belum ada, mis. saat Tarik Order).
              return prisma.inputMengantarOrder.updateMany({
                where: { scalevOrderId: o.scalevOrderId },
                data: {
                  receiverScoreRate: c?.rate ?? null,
                  receiverScoreTotal: c?.total ?? null,
                  receiverScoreRts: c?.rts ?? null,
                  receiverScoreUndelivered: c?.undelivered ?? null,
                  receiverScoreCheckedAt: new Date(),
                },
              });
            }),
          );
        } catch (e) {
          console.error(`[prioritize] gagal cek skor ${phone}:`, e instanceof Error ? e.message : e);
        }
      }),
    );
  }

  // Lintasan ke-2: klasifikasi ulang dengan skor yang sudah lengkap (mutasi in-memory di atas).
  return (await classifyOrdersForSendDetailed(prisma, orders)).classification;
}

export type FinalizedBucket = {
  bucket: ActiveBucket;
  suggestedKodepos: string | null;
  validationNote: string | null;
  needsReviewReason: string | null;
  suggestedWarehouse: string | null;
};

/**
 * Tentukan bucket akhir mengikuti urutan gerbang yang SAMA seperti pull/route.ts:
 * stok → kodepos → notes. Dipakai bareng oleh Tarik Order dan Reprioritas biar tidak
 * pernah ada order yang "promosi" ke Siap Input tanpa lewat cek kodepos.
 */
export function finalizeBucket(
  stockC: StockClassification | undefined,
  kodepos: KodeposResult | undefined,
  hasNotes: boolean,
): FinalizedBucket {
  if (stockC?.status === "stok_kurang") {
    return { bucket: "stok_kurang", suggestedKodepos: null, validationNote: stockC.note, needsReviewReason: null, suggestedWarehouse: null };
  }
  if (stockC?.status === "needs_review") {
    return {
      bucket: "needs_review",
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
  return { bucket: hasNotes ? "needs_review" : "ready", suggestedKodepos: null, validationNote: null, needsReviewReason: null, suggestedWarehouse: null };
}

export type ReprioritizeResult = {
  considered: number;
  changed: number;
  counts: Record<ActiveBucket, number>;
};

/**
 * Hitung ulang prioritas atas order yang MURNI stock-gated (bucket "ready" & "stok_kurang")
 * memakai stok terkini, TANPA narik ulang dari Scalev. Order pemenang yang lolos stok
 * dijalankan lagi lewat gerbang kodepos → notes sebelum mendarat di bucket final (jadi bisa
 * saja malah ke "bad_kodepos"/"needs_review", bukan langsung "ready"). Dipicu otomatis
 * setelah stok bertambah (PO diterima / upload stok).
 *
 * Sengaja TIDAK menyentuh bucket "needs_review"/"bad_kodepos": order di sana nyangkut karena
 * masalah non-stok (kodepos/pemetaan/gudang) yang butuh keputusan manusia, bukan stok.
 */
export async function reprioritizeInputMengantar(prisma: PrismaClient): Promise<ReprioritizeResult> {
  const counts: Record<ActiveBucket, number> = { ready: 0, needs_review: 0, bad_kodepos: 0, stok_kurang: 0 };
  const rows = await prisma.inputMengantarOrder.findMany({
    where: { bucket: { in: ["ready", "stok_kurang"] } },
  });
  if (rows.length === 0) return { considered: 0, changed: 0, counts };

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
  }));

  const classification = await classifyWithAutoScore(prisma, inputs);

  // Kodepos hanya untuk order yang lolos stok.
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
    const hasNotes = !!(r.notes && String(r.notes).trim());

    let f: FinalizedBucket;
    if (r.bucket === "ready") {
      // Order yang SUDAH di keranjang Siap Input = sudah disetujui (lolos gerbang saat ditarik
      // ATAU di-override manual lewat tombol "→ Siap"/perbaiki kodepos). Reprioritas HANYA boleh
      // menurunkannya kalau stok benar-benar habis — JANGAN cek ulang kodepos/notes, biar
      // keputusan manual tidak ke-reset diam-diam.
      f =
        stockC?.status === "stok_kurang"
          ? { bucket: "stok_kurang", suggestedKodepos: null, validationNote: stockC.note, needsReviewReason: null, suggestedWarehouse: null }
          : {
              bucket: "ready",
              suggestedKodepos: r.suggestedKodepos,
              validationNote: r.validationNote,
              needsReviewReason: r.needsReviewReason,
              suggestedWarehouse: r.suggestedWarehouse,
            };
    } else {
      // r.bucket === "stok_kurang": belum pernah lolos gerbang. Kalau sekarang stoknya cukup,
      // jalankan gerbang penuh (stok → kodepos → notes) — bisa jadi malah ke bad_kodepos/review,
      // bukan langsung ready.
      f = finalizeBucket(stockC, kodeposById.get(r.scalevOrderId), hasNotes);
    }
    counts[f.bucket]++;

    // Hanya tulis kalau ada yang berubah (hemat write).
    const dirty =
      f.bucket !== r.bucket ||
      f.validationNote !== r.validationNote ||
      f.needsReviewReason !== r.needsReviewReason ||
      f.suggestedWarehouse !== r.suggestedWarehouse ||
      f.suggestedKodepos !== r.suggestedKodepos;
    if (!dirty) continue;
    changed++;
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

  return { considered: rows.length, changed, counts };
}

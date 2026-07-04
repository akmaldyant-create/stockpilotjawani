import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { suggestKodeposCandidates } from "@/lib/kodepos";

export const maxDuration = 30;

const BUCKETS = ["ready", "needs_review", "bad_kodepos", "stok_kurang", "sent", "failed", "excluded"] as const;
type Bucket = (typeof BUCKETS)[number];

// Kembalikan isi staging dikelompokkan per keranjang untuk halaman Input Mengantar.
export async function GET() {
  try {
    const rows = await prisma.inputMengantarOrder.findMany({ orderBy: { pulledAt: "desc" } });

    const buckets = Object.fromEntries(BUCKETS.map((b) => [b, [] as typeof rows])) as Record<Bucket, typeof rows>;
    for (const r of rows) {
      const b = (BUCKETS as readonly string[]).includes(r.bucket) ? (r.bucket as Bucket) : "failed";
      buckets[b].push(r);
    }
    const counts = Object.fromEntries(BUCKETS.map((b) => [b, buckets[b].length])) as Record<Bucket, number>;
    const lastPulledAt = rows[0]?.pulledAt ?? null;

    // Order yang perlu isian kodepos manual: "bad_kodepos" (semua) + "needs_review" legacy
    // (tanpa needsReviewReason) yang kodeposnya masih kosong. Dihitung 1 query batch (lihat
    // suggestKodeposCandidates) supaya isian kodeposnya langsung ada saran begitu tampil, bukan
    // nunggu fetch tambahan per baris.
    const needsSuggestion = [
      ...buckets.bad_kodepos,
      ...buckets.needs_review.filter((r) => !r.needsReviewReason && !r.postalCode),
    ];
    const candidatesList = await suggestKodeposCandidates(
      prisma,
      needsSuggestion.map((r) => ({ city: r.city, kecamatan: r.kecamatan })),
    );
    const candidatesByOrderId = new Map(needsSuggestion.map((r, i) => [r.scalevOrderId, candidatesList[i]]));

    const bucketsWithCandidates = Object.fromEntries(
      BUCKETS.map((b) => [
        b,
        buckets[b].map((r) => ({ ...r, kodeposCandidates: candidatesByOrderId.get(r.scalevOrderId) ?? [] })),
      ]),
    ) as Record<Bucket, unknown[]>;

    return NextResponse.json({ buckets: bucketsWithCandidates, counts, lastPulledAt });
  } catch (error) {
    console.error("Input Mengantar list error:", error);
    return NextResponse.json(
      { error: "Gagal memuat data: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

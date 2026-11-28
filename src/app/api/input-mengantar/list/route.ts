import { NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { suggestKodeposCandidates } from "@/lib/kodepos";
import { canonicalMengantarOrigin } from "@/lib/stock-mutation";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

const BUCKETS = ["ready", "needs_review", "bad_kodepos", "stok_kurang", "sent", "failed", "excluded"] as const;
type Bucket = (typeof BUCKETS)[number];
const ACTIVE_BUCKETS = new Set<Bucket>(["ready", "needs_review", "bad_kodepos", "stok_kurang"]);

// Kembalikan isi staging dikelompokkan per keranjang untuk halaman Input Mengantar.
export async function GET() {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;
    const [rows, activeRun] = await Promise.all([
      prisma.inputMengantarOrder.findMany({ orderBy: { pulledAt: "desc" } }),
      prisma.inputMengantarRun.findFirst({ where: { status: "ACTIVE" }, orderBy: { startedAt: "desc" } }),
    ]);

    const buckets = Object.fromEntries(BUCKETS.map((b) => [b, [] as typeof rows])) as Record<Bucket, typeof rows>;
    for (const r of rows) {
      const b = (BUCKETS as readonly string[]).includes(r.bucket) ? (r.bucket as Bucket) : "failed";
      // Keranjang empat gerbang hanya menampilkan satu siklus aktif. Riwayat sent/failed/
      // excluded tetap tersedia walau run-nya sudah ditutup.
      if (ACTIVE_BUCKETS.has(b) && r.runId !== activeRun?.id) continue;
      buckets[b].push(r);
    }
    const counts = Object.fromEntries(BUCKETS.map((b) => [b, buckets[b].length])) as Record<Bucket, number>;
    const activeRows = activeRun ? rows.filter((row) => row.runId === activeRun.id) : [];
    const lastPulledAt = activeRows[0]?.pulledAt ?? null;

    // Hanya gerbang kodepos yang memperoleh saran. Bucket needs_review sudah pasti lolos kodepos
    // dan berisi order dengan notes atau mapping CS yang belum valid.
    const needsSuggestion = [...buckets.bad_kodepos];
    const candidatesList = await suggestKodeposCandidates(
      prisma,
      needsSuggestion.map((r) => ({ city: r.city, kecamatan: r.kecamatan })),
    );
    const candidatesByOrderId = new Map(needsSuggestion.map((r, i) => [r.scalevOrderId, candidatesList[i]]));

    const bucketsWithCandidates = Object.fromEntries(
      BUCKETS.map((b) => [
        b,
        buckets[b].map((r) => ({
          ...r,
          origin: canonicalMengantarOrigin(r.origin),
          kodeposCandidates: candidatesByOrderId.get(r.scalevOrderId) ?? [],
        })),
      ]),
    ) as Record<Bucket, unknown[]>;

    return NextResponse.json({ buckets: bucketsWithCandidates, counts, lastPulledAt, activeRunId: activeRun?.id ?? null });
  } catch (error) {
    console.error("Input Mengantar list error:", error);
    return NextResponse.json(
      { error: "Gagal memuat data: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

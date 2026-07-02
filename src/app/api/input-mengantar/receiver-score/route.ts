import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getReceiverScore } from "@/lib/mengantar-create";
import { isJavaBaliProvince } from "@/lib/region";

export const maxDuration = 60;

// Cek skor penerima (Mengantar getReceiverScoreByNumberUser) untuk order di keranjang
// "ready" YANG LUAR JAWA-BALI SAJA — itu satu-satunya yang relevan buat keputusan hapus
// (ongkir/RTS luar pulau lebih mahal). Diukur: 185 order (semua provinsi) makan ~62s,
// di atas batas function Vercel Hobby (60s) — nyaring ke luar Jawa-Bali motong beban
// ~40% dan sekalian pas dengan kebutuhan fitur. Di-cache ke kolom receiverScore* biar
// tabel gak fetch live tiap render. Dedup per no. HP (1 no. HP bisa punya beberapa order).
export async function POST() {
  try {
    const rows = await prisma.inputMengantarOrder.findMany({
      where: { bucket: "ready" },
      select: { id: true, receiverPhone: true, courier: true, province: true },
    });
    const withPhone = rows.filter((r) => r.receiverPhone && !isJavaBaliProvince(r.province));

    const byPhone = new Map<string, typeof withPhone>();
    for (const r of withPhone) {
      const list = byPhone.get(r.receiverPhone!) ?? [];
      list.push(r);
      byPhone.set(r.receiverPhone!, list);
    }

    let checked = 0;
    let failed = 0;
    const phones = [...byPhone.keys()];
    const CONCURRENCY = 6;
    for (let i = 0; i < phones.length; i += CONCURRENCY) {
      const slice = phones.slice(i, i + CONCURRENCY);
      await Promise.all(
        slice.map(async (phone) => {
          const orders = byPhone.get(phone)!;
          try {
            const score = await getReceiverScore(phone);
            await Promise.all(
              orders.map((o) => {
                const c = o.courier ? score[o.courier] : undefined;
                return prisma.inputMengantarOrder.update({
                  where: { id: o.id },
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
            checked += orders.length;
          } catch (e) {
            failed += orders.length;
            console.error(`[receiver-score] gagal cek ${phone}:`, e instanceof Error ? e.message : e);
          }
        }),
      );
    }

    return NextResponse.json({ success: true, checked, failed, uniquePhones: phones.length });
  } catch (error) {
    console.error("Receiver score error:", error);
    return NextResponse.json(
      { error: "Gagal cek skor penerima: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

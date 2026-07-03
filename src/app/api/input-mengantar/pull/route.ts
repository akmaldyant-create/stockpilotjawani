import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listInProcessForInput, type ScalevInputOrderRaw } from "@/lib/scalev-client";
import { validateKodeposBatch } from "@/lib/kodepos";
import { applyStockGate } from "@/lib/mengantar-stock-check";

export const maxDuration = 300;

// Tarik order Scalev status in_process, saring notes, validasi kodepos, lalu
// upsert ke staging InputMengantarOrder. TERPISAH dari sync sales (scalev/sync).
// Dipicu manual dari tombol di halaman Input Mengantar.
//
// Setelah bucket kodepos-based selesai, SEMUA order yang jadi "ready" (baik baru
// maupun yang sudah ready dari pull sebelumnya) direvalidasi lagi lewat cek gudang/stok
// (applyStockGate) — biar tab "Siap Input" selalu mencerminkan kondisi stok terkini,
// bukan cuma dicek pas mau "Kirim". Cek yang sama diulang lagi di send/route.ts sebagai
// gerbang terakhir (stok bisa berubah di antara waktu tarik & kirim).

function courierMengantar(o: ScalevInputOrderRaw): string | null {
  const cs = o.courier_service;
  return cs?.code_mengantar ?? cs?.courier?.code_mengantar ?? null;
}
function serviceCode(o: ScalevInputOrderRaw): string | null {
  return o.courier_service?.code ?? o.courier_service?.name ?? null;
}
function goods(o: ScalevInputOrderRaw): { desc: string | null; qty: number; lineItems: { name: string; qty: number }[] } {
  const fv = o.final_variants ?? {};
  // Simpan rincian per barang (dipakai cek stok/gudang saat "Kirim") SEKALIGUS teks
  // gabungan + total qty (dipakai tampilan/parcelContent Mengantar seperti sebelumnya).
  const entries = Object.entries(fv).map(([name, v]) => ({ name, qty: Number(v) || 0 }));
  const names = entries.map((e) => e.name);
  const qty = entries.reduce((a, e) => a + e.qty, 0);
  return { desc: names.length ? names.join(", ") : null, qty, lineItems: entries };
}

export async function POST() {
  try {
    const orders = await listInProcessForInput();
    const currentIds = orders.map((o) => o.id);

    // Jangan proses ulang order yang SUDAH terkirim ATAU sengaja di-hapus user (idempotensi
    // + biar order yg di-exclude gak balik lagi ke "ready" selama masih in_process di Scalev).
    const skipIds = new Set(
      (
        await prisma.inputMengantarOrder.findMany({
          where: { scalevOrderId: { in: currentIds }, bucket: { in: ["sent", "excluded"] } },
          select: { scalevOrderId: true },
        })
      ).map((x) => x.scalevOrderId),
    );

    const toProcess = orders.filter((o) => !skipIds.has(o.id));

    // Resolve store.id Scalev tiap order ke ScalevStore internal (dipakai cek stok buat
    // nentuin barang belum ke-mapping ditandai source "scalev" atau "mengantar").
    const scalevStoreIds = [...new Set(toProcess.map((o) => o.store?.id).filter((x): x is number => x != null))];
    const stores = scalevStoreIds.length
      ? await prisma.scalevStore.findMany({ where: { scalevStoreId: { in: scalevStoreIds } }, select: { id: true, scalevStoreId: true } })
      : [];
    const storeIdByScalevId = new Map(stores.map((s) => [s.scalevStoreId, s.id]));

    // Validasi kodepos untuk order tanpa notes (1 query batch).
    const noNotesIdx: number[] = [];
    toProcess.forEach((o, i) => {
      if (!(o.notes && String(o.notes).trim())) noNotesIdx.push(i);
    });
    const validation = await validateKodeposBatch(
      prisma,
      noNotesIdx.map((i) => {
        const d = toProcess[i].destination_address ?? {};
        return { province: d.province, city: d.city, kecamatan: d.subdistrict, postalCode: d.postal_code };
      }),
    );
    const validByIdx = new Map<number, (typeof validation)[number]>();
    noNotesIdx.forEach((origIdx, k) => validByIdx.set(origIdx, validation[k]));

    const counts = { ready: 0, needs_review: 0, bad_kodepos: 0, stok_kurang: 0 };

    // Upsert per-order (chunked concurrency).
    const CHUNK = 20;
    for (let i = 0; i < toProcess.length; i += CHUNK) {
      const slice = toProcess.slice(i, i + CHUNK);
      await Promise.all(
        slice.map((o, j) => {
          const idx = i + j;
          const d = o.destination_address ?? {};
          const hasNotes = !!(o.notes && String(o.notes).trim());
          const v = validByIdx.get(idx);

          let bucket: "ready" | "needs_review" | "bad_kodepos";
          let suggestedKodepos: string | null = null;
          let validationNote: string | null = null;
          if (hasNotes) {
            bucket = "needs_review";
          } else if (v?.valid) {
            bucket = "ready";
          } else {
            bucket = "bad_kodepos";
            suggestedKodepos = v?.suggestion ?? null;
            validationNote = v?.note ?? null;
          }
          counts[bucket]++;

          const g = goods(o);
          const data = {
            orderId: o.order_id,
            bucket,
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
            origin: o.warehouse?.name ?? null, // nama gudang = PICKUP_NAME Mengantar
            weight: o.total_weight ?? null,
            quantity: g.qty || null,
            goodsDesc: g.desc,
            codAmount: o.payment_method === "cod" ? Math.round(Number(o.gross_revenue) || 0) : 0,
            paymentMethod: o.payment_method ?? null,
            lineItems: g.lineItems,
            storeId: o.store?.id != null ? (storeIdByScalevId.get(o.store.id) ?? null) : null,
            suggestedKodepos,
            validationNote,
          };

          return prisma.inputMengantarOrder.upsert({
            where: { scalevOrderId: o.id },
            create: { scalevOrderId: o.id, ...data },
            update: data,
          });
        }),
      );
    }

    // Bersihkan entri lama non-terminal yang sudah tidak in_process lagi.
    const del = await prisma.inputMengantarOrder.deleteMany({
      where: {
        bucket: { in: ["ready", "needs_review", "bad_kodepos", "stok_kurang"] },
        scalevOrderId: { notIn: currentIds },
      },
    });

    // Revalidasi gudang/stok untuk semua order yang sekarang bucket-nya "ready" (baru
    // maupun lama) — order yang gagal dipindah ke needs_review/stok_kurang, mengurangi
    // counts.ready dan menambah counts lainnya sesuai hasil.
    const readyRows = await prisma.inputMengantarOrder.findMany({ where: { bucket: "ready" } });
    if (readyRows.length > 0) {
      const gate = await applyStockGate(prisma, readyRows);
      counts.ready = gate.proceedRows.length;
      counts.needs_review += gate.diverted.needsReview;
      counts.stok_kurang += gate.diverted.stokKurang;
    }

    return NextResponse.json({
      success: true,
      pulled: orders.length,
      skipped: skipIds.size,
      counts,
      removedStale: del.count,
    });
  } catch (error) {
    console.error("Input Mengantar pull error:", error);
    return NextResponse.json(
      { error: "Tarik order gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

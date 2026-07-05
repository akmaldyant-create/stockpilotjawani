import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listInProcessForInput, type ScalevInputOrderRaw } from "@/lib/scalev-client";
import { validateKodeposBatch } from "@/lib/kodepos";
import { classifyOrdersForSend, recordUnmappedItems, type OrderForStockCheck } from "@/lib/mengantar-stock-check";

export const maxDuration = 300;

// Tarik order Scalev status in_process, klasifikasi 3 tahap BERURUTAN: cek stok/gudang
// dulu, baru kodepos, baru notes — order berhenti di tahap pertama yang gagal (gak lanjut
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

    const goodsByIdx = toProcess.map((o) => goods(o));
    const storeIdByIdx = toProcess.map((o) => (o.store?.id != null ? (storeIdByScalevId.get(o.store.id) ?? null) : null));

    // TAHAP 1: stok/gudang — dicek DULUAN untuk SEMUA order (fungsi murni, belum nulis DB;
    // order-nya sendiri belum ada di InputMengantarOrder jadi applyStockGate/update gak bisa
    // dipakai di sini, makanya classifyOrdersForSend dipanggil langsung).
    const stockInputs: OrderForStockCheck[] = toProcess.map((o, i) => ({
      scalevOrderId: o.id,
      orderId: o.order_id,
      origin: o.warehouse?.name ?? null,
      goodsDesc: goodsByIdx[i].desc,
      quantity: goodsByIdx[i].qty || null,
      lineItems: goodsByIdx[i].lineItems,
      storeId: storeIdByIdx[i],
    }));
    const stockClassification = await classifyOrdersForSend(prisma, stockInputs);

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

          let bucket: "ready" | "needs_review" | "bad_kodepos" | "stok_kurang";
          let suggestedKodepos: string | null = null;
          let validationNote: string | null = null;
          let needsReviewReason: string | null = null;
          let suggestedWarehouse: string | null = null;

          if (stockC.status === "stok_kurang") {
            bucket = "stok_kurang";
            validationNote = stockC.note;
          } else if (stockC.status === "needs_review") {
            bucket = "needs_review";
            validationNote = stockC.note;
            needsReviewReason = stockC.reason;
            if (stockC.reason === "gudang_mismatch") suggestedWarehouse = stockC.suggestedWarehouse;
            if (stockC.reason === "unmapped_item") {
              stockC.unmappedNames.forEach((n) => unmappedEntries.push({ name: n, storeId: storeIdByIdx[idx] }));
            }
          } else {
            // Lolos stok → TAHAP 2: kodepos.
            const v = validByIdx.get(idx);
            if (!v?.valid) {
              bucket = "bad_kodepos";
              suggestedKodepos = v?.suggestion ?? null;
              validationNote = v?.note ?? null;
            } else {
              // Lolos kodepos → TAHAP 3: notes.
              const hasNotes = !!(o.notes && String(o.notes).trim());
              bucket = hasNotes ? "needs_review" : "ready";
            }
          }
          counts[bucket]++;

          const g = goodsByIdx[idx];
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
            storeId: storeIdByIdx[idx],
            suggestedKodepos,
            validationNote,
            needsReviewReason,
            suggestedWarehouse,
          };

          return prisma.inputMengantarOrder.upsert({
            where: { scalevOrderId: o.id },
            create: { scalevOrderId: o.id, ...data },
            update: data,
          });
        }),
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

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  listPickupAddresses,
  pickPickupByName,
  resolveReceiver,
  buildCreatePayload,
  createOrder,
} from "@/lib/mengantar-create";

export const maxDuration = 300;

// Kirim order (bucket "ready") ke Mengantar. Idempoten: order yang sudah "sent"
// dilewati. Mode dryRun = validasi resolusi (address search + pickup + payload)
// TANPA benar-benar membuat order — untuk tes aman sebelum kirim sungguhan.

type SendResult = {
  scalevOrderId: number;
  orderId: string;
  ok: boolean;
  resi?: string | null;
  destinationCode?: string;
  pickup?: string | null;
  error?: string;
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const ids: number[] = Array.isArray(body.scalevOrderIds) ? body.scalevOrderIds.map(Number) : [];
    // GERBANG KEAMANAN: create order sungguhan hanya aktif kalau env di-set eksplisit.
    // Tanpa itu, paksa dryRun — mencegah order berbayar terbuat sebelum tes 1-order.
    const sendEnabled = process.env.INPUT_MENGANTAR_SEND_ENABLED === "1";
    const dryRun = body.dryRun === true || !sendEnabled;
    if (ids.length === 0) return NextResponse.json({ error: "scalevOrderIds kosong" }, { status: 400 });

    // Hanya proses yang belum terkirim (idempotensi). Boleh retry yang "failed".
    const rows = await prisma.inputMengantarOrder.findMany({
      where: { scalevOrderId: { in: ids }, bucket: { in: ["ready", "failed"] } },
    });
    if (rows.length === 0) {
      return NextResponse.json({ success: true, sent: 0, failed: 0, dryRun, results: [], note: "Tidak ada order ready/failed" });
    }

    const pickups = await listPickupAddresses();
    const results: SendResult[] = [];

    const CHUNK = 5;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      await Promise.all(
        slice.map(async (r) => {
          const base: SendResult = { scalevOrderId: r.scalevOrderId, orderId: r.orderId, ok: false };
          try {
            if (!r.postalCode) throw new Error("kodepos kosong");
            const receiver = await resolveReceiver({ postalCode: r.postalCode, kecamatan: r.kecamatan });
            if (!receiver) throw new Error("alamat tujuan tidak ketemu di Mengantar");
            const pickup = pickPickupByName(pickups, r.origin);
            if (!pickup) throw new Error(`pickup untuk gudang "${r.origin ?? "-"}" tidak ketemu`);

            const payload = buildCreatePayload({
              receiverAutofillId: receiver.autofillId,
              receiverName: r.receiverName ?? "-",
              receiverPhone: r.receiverPhone ?? "-",
              receiverAddr1: r.address ?? "-",
              destinationCode: receiver.destinationCode,
              shipperAutofillId: pickup._id,
              courier: r.courier ?? "",
              serviceCode: r.courierService ?? "",
              weight: r.weight ?? 1000,
              qty: r.quantity ?? 1,
              goodsDesc: r.goodsDesc ?? "-",
              goodsAmount: r.codAmount ?? 0, // nilai barang; utk COD = nominal tagihan
              codAmount: r.codAmount ?? 0,
            });

            base.destinationCode = receiver.destinationCode;
            base.pickup = pickup.PICKUP_NAME ?? pickup._id;

            if (dryRun) {
              results.push({ ...base, ok: true, error: `DRYRUN payload: ${JSON.stringify(payload)}` });
              return;
            }

            const { resi } = await createOrder(payload);
            await prisma.inputMengantarOrder.update({
              where: { scalevOrderId: r.scalevOrderId },
              data: { bucket: "sent", resi, sentAt: new Date(), sendError: null, destinationCode: receiver.destinationCode },
            });
            results.push({ ...base, ok: true, resi });
          } catch (e) {
            const msg = e instanceof Error ? e.message : "Unknown";
            if (!dryRun) {
              await prisma.inputMengantarOrder
                .update({ where: { scalevOrderId: r.scalevOrderId }, data: { bucket: "failed", sendError: msg } })
                .catch(() => {});
            }
            results.push({ ...base, ok: false, error: msg });
          }
        }),
      );
    }

    const sent = results.filter((x) => x.ok).length;
    const failed = results.filter((x) => !x.ok).length;
    const note =
      dryRun && body.dryRun !== true
        ? "MODE UJI: order TIDAK dibuat. Aktifkan env INPUT_MENGANTAR_SEND_ENABLED=1 untuk kirim sungguhan."
        : undefined;
    return NextResponse.json({ success: true, dryRun, sent, failed, results, note });
  } catch (error) {
    console.error("Input Mengantar send error:", error);
    return NextResponse.json(
      { error: "Kirim gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

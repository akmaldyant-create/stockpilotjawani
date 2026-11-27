import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import {
  listPickupAddresses,
  listPickupTimeSlots,
  ensurePickupTimeSlot,
  planMengantarPickup,
  listMengantarAssignees,
  pickPickupByName,
  resolveReceiver,
  createBatchOrder,
  buildMengantarPayment,
  formatMengantarParcelContent,
  normalizeMengantarPhone, type MengantarOrderPayload, type PickupTimeSlot,
} from "@/lib/mengantar-create";
import { hasPendingNotes } from "@/lib/mengantar-prioritize";
import { canonicalMengantarOrigin } from "@/lib/stock-mutation";
import { validateKodeposBatch } from "@/lib/kodepos";
import { closeActiveInputMengantarRun, getActiveInputMengantarRun, markAllocationAwaitingPacking, markAllocationUncertain } from "@/lib/input-mengantar-cycle";
import { getStoredAssigneeIssue } from "@/lib/mengantar-assignee";
import { scalevOrderIdsEligibleForShipped } from "@/lib/input-mengantar-shipping";
import { changeScalevOrdersToShipped } from "@/lib/scalev-client";

export const maxDuration = 300;

// Kirim order (bucket "ready"/"failed") ke Mengantar. Dikelompokkan per
// (gudang asal, kurir) — 1 kelompok = 1 panggilan createBatchOrder = 1 batch di
// Mengantar (persis pola upload Excel manual: 1 file per gudang+kurir). Grup lain
// tetap lanjut walau 1 grup gagal. Idempoten: order yang sudah "sent" dilewati.
// Mode dryRun (default kalau INPUT_MENGANTAR_SEND_ENABLED belum "1") = resolve +
// susun payload TANPA benar-benar POST create — aman untuk verifikasi.
//
// SEBELUM dikelompokkan, kodepos, notes, dan mapping CS diverifikasi lagi. Gerbang stok TIDAK dihitung
// ulang: pemenangnya sudah dikunci sebagai alokasi pada run aktif. Inventory fisik baru
// berubah saat resi discan di Packing.

type OrderRow = Awaited<ReturnType<typeof prisma.inputMengantarOrder.findMany>>[number];

type PerOrderResult = {
  scalevOrderId: string;
  orderId: string;
  ok: boolean;
  resi?: string | null;
  error?: string;
};

type BatchSummary = {
  origin: string;
  courier: string;
  count: number;
  batchId?: string;
  ok: boolean;
  error?: string;
};

type ResolvedPayload =
  | { ok: true; row: OrderRow; payload: MengantarOrderPayload; destinationCode: string }
  | { ok: false; row: OrderRow; error: string };

async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      out[index] = await mapper(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiAccess("/api/input-mengantar/send", "POST");
    if (auth.response) return auth.response;
    const body = await request.json().catch(() => ({}));
    const ids: string[] = Array.isArray(body.scalevOrderIds) ? body.scalevOrderIds.map(String) : [];
    // GERBANG KEAMANAN: create order sungguhan hanya aktif kalau env di-set eksplisit.
    // Tanpa itu, paksa dryRun — mencegah order berbayar terbuat sebelum siap.
    const sendEnabled = process.env.INPUT_MENGANTAR_SEND_ENABLED === "1";
    const dryRun = body.dryRun === true || !sendEnabled;
    if (ids.length === 0) return NextResponse.json({ error: "scalevOrderIds kosong" }, { status: 400 });

    const activeRun = await getActiveInputMengantarRun(prisma);
    if (!activeRun) return NextResponse.json({ error: "Tidak ada siklus Input Mengantar aktif" }, { status: 409 });
    const requestedCandidates = await prisma.inputMengantarOrder.findMany({
      where: { runId: activeRun.id, scalevOrderId: { in: ids }, bucket: "ready" },
    });
    if (requestedCandidates.length === 0) {
      return NextResponse.json({ success: true, dryRun, sent: 0, failed: 0, results: [], batches: [], note: "Tidak ada order Siap Input" });
    }

    const handlerIds = [...new Set(requestedCandidates.map((row) => row.scalevHandlerId?.trim()).filter((id): id is string => Boolean(id)))];
    const [allocations, postcodeResults, handlerMappings, liveAssignees] = await Promise.all([
      prisma.inputMengantarAllocation.findMany({
        where: { runId: activeRun.id, scalevOrderId: { in: requestedCandidates.map((row) => row.scalevOrderId) }, status: "ALLOCATED" },
      }),
      validateKodeposBatch(
        prisma,
        requestedCandidates.map((row) => ({ province: row.province, city: row.city, kecamatan: row.kecamatan, postalCode: row.postalCode })),
      ),
      prisma.inputMengantarHandlerMapping.findMany({
        where: { scalevHandlerId: { in: handlerIds } },
        select: { scalevHandlerId: true, mengantarAssigneeId: true },
      }),
      listMengantarAssignees(),
    ]);
    const allocatedIds = new Set(allocations.map((allocation) => allocation.scalevOrderId));
    const mappingByScalevHandlerId = new Map(
      handlerMappings.map((mapping) => [mapping.scalevHandlerId, mapping.mengantarAssigneeId]),
    );
    const activeAssigneeIds = new Set(liveAssignees.map((assignee) => assignee._id.trim()).filter(Boolean));
    const gateBucketById = new Map<string, "ready" | "stok_kurang" | "bad_kodepos" | "needs_review">();
    const assigneeIssueById = new Map<string, string | null>();
    requestedCandidates.forEach((row, index) => {
      const assigneeIssue = getStoredAssigneeIssue(row, { mappingByScalevHandlerId, activeAssigneeIds });
      assigneeIssueById.set(row.scalevOrderId, assigneeIssue);
      const bucket = !allocatedIds.has(row.scalevOrderId)
        ? "stok_kurang"
        : !postcodeResults[index]?.valid
          ? "bad_kodepos"
          : hasPendingNotes(row.notes, row.reviewedNotes)
            ? "needs_review"
            : assigneeIssue
              ? "needs_review"
              : "ready";
      gateBucketById.set(row.scalevOrderId, bucket);
    });
    if (!dryRun) {
      const gateUpdates = requestedCandidates
          .filter((row) => gateBucketById.get(row.scalevOrderId) !== "ready")
          .map((row) => {
            const bucket = gateBucketById.get(row.scalevOrderId)!;
            const originalIndex = requestedCandidates.indexOf(row);
            const code = postcodeResults[originalIndex];
            const pendingNotes = hasPendingNotes(row.notes, row.reviewedNotes);
            const assigneeIssue = assigneeIssueById.get(row.scalevOrderId) ?? null;
            return prisma.inputMengantarOrder.update({
              where: { scalevOrderId: row.scalevOrderId },
              data: {
                bucket,
                suggestedKodepos: bucket === "bad_kodepos" ? code?.suggestion ?? null : null,
                validationNote:
                  bucket === "bad_kodepos"
                    ? code?.note ?? null
                    : bucket === "needs_review" && !pendingNotes
                      ? assigneeIssue
                      : null,
                needsReviewReason:
                  bucket === "needs_review" && !pendingNotes && assigneeIssue ? "assignee_unmapped" : null,
              },
            });
          });
      if (gateUpdates.length > 0) await prisma.$transaction(gateUpdates);
    }
    const proceedRows: OrderRow[] = requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "ready");
    const diverted = {
      stokKurang: requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "stok_kurang").length,
      badKodepos: requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "bad_kodepos").length,
      needsReview: requestedCandidates.filter((row) => gateBucketById.get(row.scalevOrderId) === "needs_review").length,
      assigneeUnmapped: requestedCandidates.filter(
        (row) => gateBucketById.get(row.scalevOrderId) === "needs_review" && Boolean(assigneeIssueById.get(row.scalevOrderId)),
      ).length,
    };

    if (proceedRows.length === 0) {
      return NextResponse.json({
        success: true,
        dryRun,
        sent: 0,
        failed: 0,
        results: [],
        batches: [],
        diverted,
        note: "Semua order tertahan di salah satu gerbang, tidak ada yang dikirim",
      });
    }

    // Kelompokkan per (gudang asal, kurir).
    const groups = new Map<string, OrderRow[]>();
    for (const r of proceedRows) {
      const key = JSON.stringify([canonicalMengantarOrigin(r.origin) ?? "", r.courier ?? ""]);
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
    }

    const pickupSchedule = planMengantarPickup();
    const pickups = await listPickupAddresses();
    let timeSlots: PickupTimeSlot[] = [];
    if (!dryRun) {
      try {
        timeSlots = await listPickupTimeSlots();
      } catch (error) {
        // GET /time pernah kosong/flaky. Slot eksplisit masih dapat dibuat via POST /time,
        // jadi kegagalan list tidak boleh menggagalkan semua order di awal.
        console.warn("Input Mengantar list pickup time warning:", error);
      }
    }
    const timeSlotByPickupId = new Map<string, Promise<PickupTimeSlot>>();

    const results: PerOrderResult[] = [];
    const batches: BatchSummary[] = [];

    for (const [key, groupRows] of groups) {
      const [origin, courier] = JSON.parse(key) as [string, string];
      const pickup = pickPickupByName(pickups, origin);

      if (!pickup) {
        for (const r of groupRows) results.push({ scalevOrderId: r.scalevOrderId, orderId: r.orderId, ok: false, error: `Pickup untuk gudang "${origin || "-"}" tidak ketemu` });
        batches.push({ origin: origin || "-", courier: courier || "-", count: groupRows.length, ok: false, error: "pickup tidak ketemu" });
        if (!dryRun) {
          await prisma.inputMengantarOrder.updateMany({
            where: { scalevOrderId: { in: groupRows.map((r) => r.scalevOrderId) } },
            data: { bucket: "failed", sendError: `Pickup untuk gudang "${origin || "-"}" tidak ketemu` },
          });
        }
        continue;
      }
      if (!courier) {
        for (const r of groupRows) results.push({ scalevOrderId: r.scalevOrderId, orderId: r.orderId, ok: false, error: "Kurir kosong" });
        batches.push({ origin: origin || "-", courier: "-", count: groupRows.length, ok: false, error: "kurir kosong" });
        continue;
      }

      // Resolve penerima secara paralel terbatas. Satu pencarian alamat yang timeout tidak
      // boleh membatalkan seluruh batch/order lain.
      const resolved = await mapWithConcurrency(groupRows, 8, async (r): Promise<ResolvedPayload> => {
        try {
          if (!r.postalCode) return { ok: false, row: r, error: "kodepos kosong" };
          const receiver = await resolveReceiver({ postalCode: r.postalCode, kecamatan: r.kecamatan });
          if (!receiver) return { ok: false, row: r, error: "alamat tujuan tidak ketemu di Mengantar" };

          const isCod = r.paymentMethod === "cod";
          // `codAmount` adalah nama kolom historis. Sejak alur Public API dipakai,
          // nilainya selalu TOTAL BAYAR Scalev untuk COD maupun non-COD.
          const payment = buildMengantarPayment(isCod, r.codAmount);
          const weightKg = Math.max(1, Math.ceil((r.weight ?? 1000) / 1000));
          return {
            ok: true,
            row: r,
            destinationCode: receiver.destinationCode,
            payload: {
              customerName: r.receiverName ?? "-",
              customerPhone: normalizeMengantarPhone(r.receiverPhone ?? ""),
              customerAddress: r.address ?? "-",
              customerAddressDataId: receiver.autofillId,
              assignee: r.mengantarAssigneeId!,
              ...payment,
              parcelContent: formatMengantarParcelContent(r.lineItems, r.goodsDesc),
              destinationMark: r.orderId,
              deliveryInstruction: "",
              dontIncludeSubdistrict: true,
              weight: weightKg,
              quantity: r.quantity ?? 1,
            },
          };
        } catch (error) {
          return { ok: false, row: r, error: error instanceof Error ? error.message : "Gagal resolve penerima" };
        }
      });

      const payloadRows = resolved.filter((item): item is Extract<ResolvedPayload, { ok: true }> => item.ok);
      const resolveFailures = resolved.filter((item): item is Extract<ResolvedPayload, { ok: false }> => !item.ok);
      for (const failure of resolveFailures) {
        results.push({ scalevOrderId: failure.row.scalevOrderId, orderId: failure.row.orderId, ok: false, error: failure.error });
      }
      if (!dryRun && resolveFailures.length > 0) {
        for (const failure of resolveFailures) {
          await prisma.inputMengantarOrder.update({
            where: { scalevOrderId: failure.row.scalevOrderId },
            data: { bucket: "failed", sendError: failure.error },
          });
        }
      }

      if (payloadRows.length === 0) {
        batches.push({ origin, courier, count: groupRows.length, ok: false, error: "semua order di grup gagal resolve" });
        continue;
      }

      if (dryRun) {
        for (const { row } of payloadRows) {
          results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: true, error: `DRYRUN: payload valid; pickup ${pickupSchedule.label}` });
        }
        batches.push({ origin, courier, count: payloadRows.length, ok: true });
        continue;
      }

      let timeId: string;
      try {
        let slotPromise = timeSlotByPickupId.get(pickup._id);
        if (!slotPromise) {
          slotPromise = ensurePickupTimeSlot(timeSlots, pickup._id, pickupSchedule);
          timeSlotByPickupId.set(pickup._id, slotPromise);
        }
        timeId = (await slotPromise)._id;
      } catch (error) {
        const msg = `Jadwal pickup ${pickupSchedule.label} untuk ${origin} gagal dibuat: ${error instanceof Error ? error.message : "Unknown error"}`;
        for (const { row } of payloadRows) results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
        batches.push({ origin, courier, count: payloadRows.length, ok: false, error: msg });
        continue;
      }

      let batchRes: Awaited<ReturnType<typeof createBatchOrder>>;
      try {
        batchRes = await createBatchOrder({
          courier,
          // Public API meminta `_id` alamat pengguna, bukan PICKUP_AUTOFILL milik
          // format upload/dashboard lama.
          pickupAddressId: pickup._id,
          timeId,
          orders: payloadRows.map((p) => p.payload),
        });
      } catch (error) {
        // Timeout/network error bisa terjadi sesudah Mengantar sempat membuat order. Jangan
        // izinkan tarikan berikutnya mengirim ulang sebelum resinya direkonsiliasi.
        const msg = `HASIL TIDAK PASTI — jangan kirim ulang sebelum cek Mengantar: ${error instanceof Error ? error.message : "Unknown error"}`;
        for (const { row } of payloadRows) results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
        await prisma.inputMengantarOrder.updateMany({
          where: { scalevOrderId: { in: payloadRows.map((p) => p.row.scalevOrderId) } },
          data: { bucket: "send_uncertain", sendError: msg },
        });
        await Promise.all(payloadRows.map(({ row }) => markAllocationUncertain(prisma, row.scalevOrderId)));
        batches.push({ origin, courier, count: payloadRows.length, ok: false, error: msg });
        continue;
      }

      if (!batchRes.success) {
        const msg = `Batch gagal: ${JSON.stringify(batchRes.errors ?? batchRes.raw).slice(0, 300)}`;
        for (const { row } of payloadRows) results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
        await prisma.inputMengantarOrder.updateMany({
          where: { scalevOrderId: { in: payloadRows.map((p) => p.row.scalevOrderId) } },
          data: { bucket: "failed", sendError: msg },
        });
        batches.push({ origin, courier, count: payloadRows.length, ok: false, error: msg, batchId: batchRes.batch_id });
        continue;
      }

      // Acceptance invariant: Scalev hanya boleh menerima status shipped untuk item yang
      // benar-benar memperoleh cnote_no/resi dari response Mengantar. Item tanpa resi tidak
      // pernah masuk request change-status.
      const scalevShippedCandidates = scalevOrderIdsEligibleForShipped(
        payloadRows.map(({ row }, index) => ({
          scalevOrderId: row.scalevOrderId,
          resi: batchRes.data[index]?.cnote_no ?? null,
        })),
      );
      let scalevShippedIds = new Set<string>();
      let scalevStatusError: string | null = null;
      if (scalevShippedCandidates.length > 0) {
        try {
          scalevShippedIds = await changeScalevOrdersToShipped(scalevShippedCandidates);
        } catch (error) {
          scalevStatusError = error instanceof Error ? error.message : "Unknown error";
        }
      }

      // Response data[] index-matched dengan orders[] yang dikirim.
      for (let i = 0; i < payloadRows.length; i++) {
        const { row } = payloadRows[i];
        const created = batchRes.data[i];
        const resi = created?.cnote_no?.trim() || null;
        if (created && resi) {
          if (!scalevShippedIds.has(row.scalevOrderId)) {
            const msg = scalevStatusError
              ? `Mengantar sudah memberi resi ${resi}, tetapi status shipped di Scalev gagal: ${scalevStatusError}`
              : `Mengantar sudah memberi resi ${resi}, tetapi Scalev belum mengonfirmasi status shipped untuk order ${row.orderId}`;
            await Promise.allSettled([
              prisma.inputMengantarOrder.update({
                where: { scalevOrderId: row.scalevOrderId },
                data: {
                  bucket: "send_uncertain",
                  resi,
                  destinationCode: created.DESTINATION_CODE ?? null,
                  sendError: msg,
                },
              }),
              markAllocationUncertain(prisma, row.scalevOrderId, resi),
            ]);
            results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, resi, error: msg });
            continue;
          }
          try {
            await prisma.$transaction(async (tx) => {
              await tx.inputMengantarOrder.update({
                where: { scalevOrderId: row.scalevOrderId },
                data: { bucket: "sent", resi, sentAt: new Date(), sendError: null, destinationCode: created.DESTINATION_CODE ?? null },
              });
              await markAllocationAwaitingPacking(tx, row.scalevOrderId, resi);
            });
            results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: true, resi });
          } catch (error) {
            const msg = `Mengantar sudah memberi resi ${resi} dan Scalev sudah shipped, tetapi pencatatan StockPilot gagal: ${error instanceof Error ? error.message : "Unknown error"}`;
            await Promise.allSettled([
              prisma.inputMengantarOrder.update({
                where: { scalevOrderId: row.scalevOrderId },
                data: { bucket: "send_uncertain", resi, sendError: msg },
              }),
              markAllocationUncertain(prisma, row.scalevOrderId, resi),
            ]);
            results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, resi, error: msg });
          }
        } else {
          const msg = `Tidak ada di response create (cek batch ${batchRes.batch_id ?? "-"} di dashboard Mengantar)`;
          await prisma.inputMengantarOrder.update({
            where: { scalevOrderId: row.scalevOrderId },
            data: { bucket: "send_uncertain", sendError: msg },
          });
          await markAllocationUncertain(prisma, row.scalevOrderId);
          results.push({ scalevOrderId: row.scalevOrderId, orderId: row.orderId, ok: false, error: msg });
        }
      }
      const payloadIds = new Set(payloadRows.map(({ row }) => row.scalevOrderId));
      const groupFailed = results.some((result) => payloadIds.has(result.scalevOrderId) && !result.ok);
      batches.push({
        origin,
        courier,
        count: payloadRows.length,
        ok: !groupFailed,
        batchId: batchRes.batch_id,
        error: groupFailed ? "Sebagian order belum berhasil ditandai shipped di Scalev atau dicatat di StockPilot" : undefined,
      });
    }

    const sent = results.filter((x) => x.ok).length;
    const failed = results.filter((x) => !x.ok).length;
    // Reset hanya setelah seluruh order yang diminta terbukti sukses. Kegagalan parsial atau
    // timeout mempertahankan run agar retry tidak dilakukan secara buta.
    const cycleClosed = !dryRun && failed === 0 && sent === requestedCandidates.length
      ? Boolean(await closeActiveInputMengantarRun(prisma))
      : false;
    const note =
      dryRun && body.dryRun !== true
        ? "MODE UJI: order TIDAK dibuat. Aktifkan env INPUT_MENGANTAR_SEND_ENABLED=1 untuk kirim sungguhan."
        : undefined;
    console.info("[input-mengantar] send summary", {
      dryRun,
      requested: ids.length,
      eligible: proceedRows.length,
      valid: sent,
      failed,
      batches: batches.map((batch) => ({ origin: batch.origin, courier: batch.courier, count: batch.count, ok: batch.ok })),
      pickupSchedule,
      diverted,
    });
    return NextResponse.json({ success: true, dryRun, sent, failed, results, batches, pickupSchedule, diverted, note, cycleClosed });
  } catch (error) {
    console.error("Input Mengantar send error:", error);
    return NextResponse.json(
      { error: "Kirim gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

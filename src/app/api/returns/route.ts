import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordInflow } from "@/lib/stock-mutation";
import { getAccess, canAccessWarehouse, scopedWarehouseId } from "@/lib/access";
import { canScanPacking, canViewCost } from "@/lib/roles";
import { getHppAsOfResolver } from "@/lib/hpp";
import { resolvePackerName } from "@/domains/packing/packer-name";
import {
  getMengantarClaimStatusLabel,
  getMengantarClaimStatusSortRank,
} from "@/lib/mengantar-claim-status";
import { findStoredResi, foldedResiEquals, normalizeResi, warehouseForKnownResi } from "@/lib/rts-courier-rules";
import { tryProcessShopeeKilatReturn } from "@/domains/shopee-kilat/process-return";
import { SHOPEE_KILAT_CHANNEL_UNSOLD } from "@/lib/shopee-kilat";

type ReturnItemInput = { productId: string; quantity: number };

/**
 * POST /api/returns — Catat retur (scan + kondisi GOOD/DAMAGED/DIFFERENT)
 * GOOD      → recordInflow ke stok gudang (barang sesuai resi, masih layak jual)
 * DAMAGED   → hanya log, tidak menambah stok (barang sesuai resi, rusak)
 * DIFFERENT → recordInflow ke stok gudang sesuai SKU yang diinput manual
 *             (barang yang balik beda dari resi: salah packing atau barang asing)
 *
 * Kalau resi-nya match dengan PendingReturn (dari Mengantar RTS), pending row
 * di-link ke ReturnLog ini dan status-nya jadi "diterima".
 */
export async function POST(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const body = await request.json() as {
      resi?: string;
      condition?: "GOOD" | "DAMAGED" | "DIFFERENT";
      packedByName?: string;
      notes?: string;
      items?: ReturnItemInput[];
      warehouseId?: string;
      channel?: string;
    };

    let resi = normalizeResi(body.resi ?? "");
    const condition = body.condition;
    const packedByName = resolvePackerName(body.packedByName, access.userName);
    const notes = (body.notes ?? "").trim() || null;
    const items = Array.isArray(body.items) ? body.items.filter((i) => i.productId && i.quantity > 0) : [];
    let warehouseId = body.warehouseId;
    let channel = body.channel;

    if (!resi) return NextResponse.json({ error: "Resi kosong" }, { status: 400 });
    if (condition !== "GOOD" && condition !== "DAMAGED" && condition !== "DIFFERENT") {
      return NextResponse.json({ error: "Kondisi wajib GOOD, DAMAGED, atau DIFFERENT" }, { status: 400 });
    }
    if (items.length === 0) {
      return NextResponse.json({ error: "Item retur kosong" }, { status: 400 });
    }

    // Reject double-scan (universal): resi yang sudah ada di ReturnLog tidak boleh dipindai 2x.
    const existingLog = await findStoredResi(
      resi,
      () => prisma.returnLog.findUnique({ where: { resi }, select: { id: true } }),
      () => prisma.returnLog.findFirst({
        where: { resi: foldedResiEquals(resi) },
        select: { id: true },
      }),
    );
    if (existingLog) {
      return NextResponse.json(
        { error: "Resi sudah pernah di-scan retur, tidak boleh dipindai dua kali" },
        { status: 409 }
      );
    }

    const kilatResult = await tryProcessShopeeKilatReturn({
      resiRaw: resi,
      condition,
      packedByName,
      notes,
      items,
      access,
    });
    if (kilatResult) {
      return NextResponse.json(kilatResult.body, { status: kilatResult.status });
    }

    // Resolve warehouse/channel via lookup (PendingReturn dulu, OutboundOrder fallback).
    const pending = await findStoredResi(
      resi,
      () => prisma.pendingReturn.findUnique({
        where: { resi },
        select: { id: true, resi: true, warehouseId: true, channel: true, receivedAt: true },
      }),
      () => prisma.pendingReturn.findFirst({
        where: { resi: foldedResiEquals(resi) },
        select: { id: true, resi: true, warehouseId: true, channel: true, receivedAt: true },
      }),
    );
    if (pending) {
      if (!canAccessWarehouse(access, pending.warehouseId)) {
        return NextResponse.json({ error: "Resi tidak ditemukan" }, { status: 404 });
      }
      resi = pending.resi;
    }
    ({ warehouseId, channel } = warehouseForKnownResi(warehouseId, channel, pending));
    if (!warehouseId || !channel) {
      if (pending) {
        warehouseId = warehouseId ?? pending.warehouseId;
        channel = channel ?? pending.channel;
      } else {
        const order = await findStoredResi(
          resi,
          () => prisma.outboundOrder.findUnique({
            where: { resi },
            select: { resi: true, warehouseId: true, channel: true },
          }),
          () => prisma.outboundOrder.findFirst({
            where: { resi: foldedResiEquals(resi) },
            select: { resi: true, warehouseId: true, channel: true },
          }),
        );
        if (order) resi = order.resi;
        if (!order) {
          return NextResponse.json({ error: "Resi tidak ditemukan & warehouse/channel tidak disertakan" }, { status: 404 });
        }
        if (!order.warehouseId) {
          return NextResponse.json({ error: "Resi ini belum punya gudang. Cek gudangnya lagi." }, { status: 409 });
        }
        warehouseId = warehouseId ?? order.warehouseId;
        channel = channel ?? order.channel;
      }
    }

    // Mengantar wajib lewat pipeline RTS — tidak boleh scan tanpa PendingReturn dari sync.
    if (channel === "mengantar") {
      if (!pending) {
        return NextResponse.json(
          { error: "Paket retur Mengantar belum tercatat di pipeline RTS. Trigger Sync RTS dulu, baru scan." },
          { status: 400 }
        );
      }
      if (pending.receivedAt) {
        return NextResponse.json(
          { error: "Paket retur ini sudah pernah di-scan sebelumnya" },
          { status: 409 }
        );
      }
    }

    if (warehouseId && !canAccessWarehouse(access, warehouseId)) {
      return NextResponse.json({ error: "Resi tidak ditemukan & warehouse/channel tidak disertakan" }, { status: 404 });
    }

    // Wrap multi-step writes dalam transaction:
    //  1. Create ReturnLog (+ items)
    //  2. Link PendingReturn ke ReturnLog (mark received)
    //  3. recordInflow per item (cuma untuk GOOD/DIFFERENT)
    // Fail di tengah = semua dirollback. Retry aman.
    const returnLog = await prisma.$transaction(async (tx) => {
      const log = await tx.returnLog.create({
        data: {
          resi,
          channel: channel!,
          warehouseId: warehouseId!,
          condition,
          packedByName,
          notes,
          items: {
            create: items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          },
        },
        include: {
          items: { include: { product: { select: { sku: true, name: true } } } },
          warehouse: { select: { name: true } },
        },
      });

      if (pending && !pending.receivedAt) {
        await tx.pendingReturn.update({
          where: { id: pending.id },
          data: { receivedAt: new Date(), receivedReturnLogId: log.id },
        });
      }

      // GOOD = barang sesuai resi balik; DIFFERENT = barang beda tapi tetap masuk stok
      if (condition === "GOOD" || condition === "DIFFERENT") {
        const now = new Date();
        for (const item of items) {
          await recordInflow(item.productId, warehouseId!, now, item.quantity, tx);
        }
      }

      return log;
    }, {
      timeout: 30_000,
      maxWait: 5_000,
    });

    return NextResponse.json({ success: true, returnLog }, { status: 201 });
  } catch (error) {
    console.error("Return create error:", error);
    return NextResponse.json(
      { error: "Gagal menyimpan retur: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

interface MergedRow {
  kind: "received" | "pending";
  id: string;
  resi: string;
  channel: string;
  warehouseName: string;
  createdAt: string;
  condition: "GOOD" | "DAMAGED" | "DIFFERENT" | null;
  packedByName: string | null;
  notes: string | null;
  claimStatus: string | null;
  items: { sku: string; name: string; quantity: number }[];
}

/**
 * GET /api/returns — List retur dengan filter:
 *  - status: "received" | "pending" | "all" (default all)
 *  - condition: GOOD/DAMAGED/DIFFERENT (cuma untuk received)
 *  - channel, search (resi), dateFrom, dateTo
 *
 * Merge data dari ReturnLog (received) + PendingReturn yang receivedAt=null (pending).
 */
export async function GET(request: NextRequest) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canScanPacking(access)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { searchParams } = new URL(request.url);
    const scopeWh = scopedWarehouseId(access, searchParams.get("warehouseId"));
    const statusFilter = searchParams.get("status") ?? "all";
    const condition = searchParams.get("condition");
    const channel = searchParams.get("channel");
    const rawPacker = searchParams.get("packedByName")?.trim() ?? "";
    const packedByName = rawPacker && rawPacker !== "all" ? rawPacker : null;
    const search = searchParams.get("search") ?? "";
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const page = Math.max(1, parseInt(searchParams.get("page") ?? "1"));
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") ?? "50")));
    const sortDir = searchParams.get("sortDir") === "asc" ? "asc" : "desc";
    const sortBy = searchParams.get("sortBy") === "claimStatus" ? "claimStatus" : "date";

    const wantReceived = statusFilter === "all" || statusFilter === "received";
    const wantPending = statusFilter === "all" || statusFilter === "pending";

    let receivedRows: MergedRow[] = [];
    let pendingRows: MergedRow[] = [];
    let receivedCount = 0;
    let pendingCount = 0;
    const showCost = canViewCost(access);
    // Total HPP point-in-time barang retur yang sudah masuk stok lagi (GOOD + DIFFERENT),
    // pakai HPP saat tanggal retur. DAMAGED & pending tidak dihitung.
    let totalHpp: number | null = showCost ? 0 : null;
    // SKU yang HPP-nya tidak diketahui (kontribusi 0 ke total) — supaya total tidak diam-diam
    // understated tanpa user tahu.
    let missingHppCount = 0;
    let missingHppSkus: string[] = [];
    // SKU yang pakai HPP estimasi (PO committed, belum diterima) — angka dipakai tapi ditandai.
    let estimatedHppCount = 0;
    let estimatedHppSkus: string[] = [];

    const dateRange: Record<string, Date> | null = (dateFrom || dateTo) ? {} : null;
    if (dateRange) {
      if (dateFrom) dateRange.gte = new Date(dateFrom);
      if (dateTo) {
        // inclusive end-of-day
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        dateRange.lte = end;
      }
    }

    const receivedWhere: Record<string, unknown> = {};
    if (scopeWh) receivedWhere.warehouseId = scopeWh;
    if (condition === "GOOD" || condition === "DAMAGED" || condition === "DIFFERENT") receivedWhere.condition = condition;
    if (channel) receivedWhere.channel = channel;
    if (packedByName) receivedWhere.packedByName = packedByName;
    if (search) receivedWhere.resi = { contains: search, mode: "insensitive" };
    if (dateRange) receivedWhere.createdAt = dateRange;

    if (wantReceived) {
      const rows = await prisma.returnLog.findMany({
        where: receivedWhere,
        include: {
          items: { include: { product: { select: { sku: true, name: true } } } },
          warehouse: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
      });
      receivedCount = rows.length;
      const mengantarResis = rows.filter((r) => r.channel === "mengantar").map((r) => r.resi);
      const receivedClaimRows = mengantarResis.length > 0
        ? await prisma.pendingReturn.findMany({
            where: { resi: { in: mengantarResis } },
            select: { resi: true, claimStatus: true },
          })
        : [];
      const claimStatusByResi = new Map(receivedClaimRows.map((r) => [r.resi, r.claimStatus]));
      receivedRows = rows.map((r) => ({
        kind: "received",
        id: r.id,
        resi: r.resi,
        channel: r.channel,
        warehouseName: r.warehouse.name,
        createdAt: r.createdAt.toISOString(),
        condition: r.condition,
        packedByName: r.packedByName,
        notes: r.notes,
        claimStatus: claimStatusByResi.get(r.resi) ?? null,
        items: r.items.map((i) => ({ sku: i.product.sku, name: i.product.name, quantity: i.quantity })),
      }));

      if (showCost) {
        const hppAsOf = await getHppAsOfResolver();
        const missing = new Set<string>();
        const estimated = new Set<string>();
        totalHpp = rows.reduce((sum, r) => {
          if (r.condition !== "GOOD" && r.condition !== "DIFFERENT") return sum;
          if (r.channel === SHOPEE_KILAT_CHANNEL_UNSOLD) return sum;
          return sum + r.items.reduce((s, i) => {
            const { value, source } = hppAsOf(i.productId, r.createdAt);
            if (source === null) missing.add(i.product.sku);
            else if (source === "committed" || source === "initial") estimated.add(i.product.sku);
            return s + i.quantity * (value ?? 0);
          }, 0);
        }, 0);
        missingHppCount = missing.size;
        missingHppSkus = [...missing].sort().slice(0, 50);
        estimatedHppCount = estimated.size;
        estimatedHppSkus = [...estimated].sort().slice(0, 50);
      }
    } else {
      receivedCount = await prisma.returnLog.count({ where: receivedWhere });
    }

    if (!condition && !packedByName) {
      // Kalau filter condition atau packer aktif, pending nggak relevan (belum punya kondisi/packer)
      const pendingWhere: Record<string, unknown> = { receivedAt: null };
      if (scopeWh) pendingWhere.warehouseId = scopeWh;
      if (channel) pendingWhere.channel = channel;
      if (search) pendingWhere.resi = { contains: search, mode: "insensitive" };
      if (dateRange) pendingWhere.arrivedAt = dateRange;

      if (wantPending) {
        const rows = await prisma.pendingReturn.findMany({
          where: pendingWhere,
          include: {
            items: { include: { product: { select: { sku: true, name: true } } } },
            warehouse: { select: { name: true } },
          },
          orderBy: [{ arrivedAt: "desc" }, { syncedAt: "desc" }],
        });
        pendingCount = rows.length;
        pendingRows = rows.map((r) => ({
          kind: "pending",
          id: r.id,
          resi: r.resi,
          channel: r.channel,
          warehouseName: r.warehouse.name,
          createdAt: (r.arrivedAt ?? r.syncedAt).toISOString(),
          condition: null,
          packedByName: null,
          notes: null,
          claimStatus: r.claimStatus,
          items: r.items.map((i) => ({ sku: i.product.sku, name: i.product.name, quantity: i.quantity })),
        }));
      } else {
        pendingCount = await prisma.pendingReturn.count({ where: pendingWhere });
      }
    }

    const dirMul = sortDir === "asc" ? 1 : -1;
    const merged = [...receivedRows, ...pendingRows].sort((a, b) => {
      if (sortBy === "claimStatus") {
        // Channel selain Mengantar tidak punya status klaim dan selalu diletakkan terakhir.
        const aIsMengantar = a.channel === "mengantar";
        const bIsMengantar = b.channel === "mengantar";
        if (aIsMengantar !== bIsMengantar) return aIsMengantar ? -1 : 1;
        if (aIsMengantar && bIsMengantar) {
          const rankDiff = getMengantarClaimStatusSortRank(a.claimStatus)
            - getMengantarClaimStatusSortRank(b.claimStatus);
          if (rankDiff !== 0) return dirMul * rankDiff;
          const labelDiff = getMengantarClaimStatusLabel(a.claimStatus)
            .localeCompare(getMengantarClaimStatusLabel(b.claimStatus), "id");
          if (labelDiff !== 0) return dirMul * labelDiff;
        }
        // Dalam status yang sama, tampilkan data terbaru lebih dulu.
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return dirMul * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    });
    const total = merged.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const paginated = merged.slice((page - 1) * limit, page * limit);

    return NextResponse.json({
      rows: paginated,
      total,
      totalPages,
      page,
      receivedCount,
      pendingCount,
      totalHpp,
      missingHppCount,
      missingHppSkus,
      estimatedHppCount,
      estimatedHppSkus,
    });
  } catch (error) {
    console.error("Returns list error:", error);
    return NextResponse.json({ error: "Gagal memuat data" }, { status: 500 });
  }
}

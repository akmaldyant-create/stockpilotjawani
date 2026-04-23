import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordInflow } from "@/lib/stock-mutation";

type ReturnItemInput = { productId: string; quantity: number };

/**
 * POST /api/returns — Catat retur (scan + kondisi GOOD/DAMAGED/DIFFERENT)
 * GOOD      → recordInflow ke stok gudang (barang sesuai resi, masih layak jual)
 * DAMAGED   → hanya log, tidak menambah stok (barang sesuai resi, rusak)
 * DIFFERENT → recordInflow ke stok gudang sesuai SKU yang diinput manual
 *             (barang yang balik beda dari resi: salah packing atau barang asing)
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as {
      resi?: string;
      condition?: "GOOD" | "DAMAGED" | "DIFFERENT";
      packedByName?: string;
      notes?: string;
      items?: ReturnItemInput[];
      warehouseId?: string;
      channel?: string;
    };

    const resi = (body.resi ?? "").trim();
    const condition = body.condition;
    const packedByName = (body.packedByName ?? "").trim() || null;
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

    // Auto-lookup kalau warehouse/channel nggak dikirim dari client
    if (!warehouseId || !channel) {
      const order = await prisma.outboundOrder.findUnique({
        where: { resi },
        select: { warehouseId: true, channel: true },
      });
      if (!order) {
        return NextResponse.json({ error: "Resi tidak ditemukan & warehouse/channel tidak disertakan" }, { status: 404 });
      }
      warehouseId = warehouseId ?? order.warehouseId;
      channel = channel ?? order.channel;
    }

    const returnLog = await prisma.returnLog.create({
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

    // GOOD = barang sesuai resi balik; DIFFERENT = barang beda tapi tetap masuk stok
    if (condition === "GOOD" || condition === "DIFFERENT") {
      const now = new Date();
      for (const item of items) {
        await recordInflow(item.productId, warehouseId!, now, item.quantity);
      }
    }

    return NextResponse.json({ success: true, returnLog }, { status: 201 });
  } catch (error) {
    console.error("Return create error:", error);
    return NextResponse.json(
      { error: "Gagal menyimpan retur: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 }
    );
  }
}

/**
 * GET /api/returns — List retur dengan filter kondisi / channel / tanggal
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const condition = searchParams.get("condition");
    const channel = searchParams.get("channel");
    const search = searchParams.get("search") ?? "";
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const page = Math.max(1, parseInt(searchParams.get("page") ?? "1"));
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") ?? "50")));

    const where: Record<string, unknown> = {};
    if (condition === "GOOD" || condition === "DAMAGED" || condition === "DIFFERENT") where.condition = condition;
    if (channel) where.channel = channel;
    if (search) where.resi = { contains: search, mode: "insensitive" };
    if (dateFrom || dateTo) {
      const range: Record<string, Date> = {};
      if (dateFrom) range.gte = new Date(dateFrom);
      if (dateTo) range.lte = new Date(dateTo);
      where.createdAt = range;
    }

    const [rows, total] = await Promise.all([
      prisma.returnLog.findMany({
        where,
        include: {
          items: { include: { product: { select: { sku: true, name: true } } } },
          warehouse: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.returnLog.count({ where }),
    ]);

    return NextResponse.json({
      rows,
      total,
      totalPages: Math.ceil(total / limit),
      page,
    });
  } catch (error) {
    console.error("Returns list error:", error);
    return NextResponse.json({ error: "Gagal memuat data" }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canManageMasterData, canViewCost } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export async function GET(request: NextRequest) {
  const auth = await requireRole(canViewCost);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/suppliers", "GET");
    if (auth.response) return auth.response;

    const { searchParams } = new URL(request.url);
    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");
    const paginated = pageParam !== null || limitParam !== null;

    if (paginated) {
      const page = Math.max(1, parseInt(pageParam ?? "1") || 1);
      const limit = Math.max(1, Math.min(200, parseInt(limitParam ?? "50") || 50));
      const skip = (page - 1) * limit;

      const [suppliers, total] = await Promise.all([
        prisma.supplier.findMany({
          orderBy: { name: "asc" },
          include: { _count: { select: { purchaseOrders: true } } },
          skip,
          take: limit,
        }),
        prisma.supplier.count(),
      ]);

      return NextResponse.json({ data: suppliers, total, page, limit });
    }

    const suppliers = await prisma.supplier.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { purchaseOrders: true } } },
    });
    return NextResponse.json(suppliers);
  } catch (error) {
    console.error("Suppliers GET error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const auth = await requireApiAccess("/api/suppliers", "POST");
    if (auth.response) return auth.response;

    const body = await request.json();
    const { name, contact, shopeeUrl, note } = body;

    if (!name) {
      return NextResponse.json({ error: "Nama supplier wajib diisi" }, { status: 400 });
    }

    const supplier = await prisma.supplier.create({
      data: { name, contact: contact || null, shopeeUrl: shopeeUrl || null, note: note || null },
    });

    return NextResponse.json(supplier, { status: 201 });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "Supplier sudah ada" }, { status: 409 });
    }
    return NextResponse.json({ error: "Gagal menambah supplier" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const body = await request.json();
    const { id, name, contact, shopeeUrl, note } = body;

    if (!id) return NextResponse.json({ error: "id wajib" }, { status: 400 });

    const supplier = await prisma.supplier.update({
      where: { id },
      data: {
        ...(name && { name }),
        contact: contact ?? undefined,
        shopeeUrl: shopeeUrl ?? undefined,
        note: note ?? undefined,
      },
    });

    return NextResponse.json(supplier);
  } catch {
    return NextResponse.json({ error: "Gagal update supplier" }, { status: 500 });
  }
}

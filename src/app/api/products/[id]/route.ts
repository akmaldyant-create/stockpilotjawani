import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { productSchema } from "@/lib/validators";
import { getAccess } from "@/lib/access";
import { canManageMasterData, canViewCost } from "@/lib/roles";
import { invalidateRopCache } from "@/domains/rop/rop-cache";

async function requireProductRead() {
  const access = await getAccess();
  if (!access) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (
    access.role === "STOCK_VIEWER" ||
    access.role === "PACKER" ||
    access.role === "INPUT_STAFF"
  ) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { access };
}

async function requireProductWrite() {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canManageMasterData(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return null;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireProductRead();
  if (auth.error) return auth.error;
  const { id } = await params;
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      inventory: { include: { warehouse: true } },
      dailySales: {
        orderBy: { date: "desc" },
        take: 30,
      },
    },
  });

  if (!product) {
    return NextResponse.json({ error: "Produk tidak ditemukan" }, { status: 404 });
  }

  if (!canViewCost(auth.access.role)) {
    return NextResponse.json({ ...product, manualHpp: null, initialHpp: null });
  }

  return NextResponse.json(product);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireProductWrite();
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  const parsed = productSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const existing = await prisma.product.findFirst({
    where: { sku: parsed.data.sku, NOT: { id } },
  });

  if (existing) {
    return NextResponse.json(
      { error: { sku: ["SKU sudah digunakan oleh produk lain"] } },
      { status: 400 }
    );
  }

  const product = await prisma.product.update({
    where: { id },
    data: {
      sku: parsed.data.sku,
      name: parsed.data.name,
      category: parsed.data.category || null,
      description: parsed.data.description || null,
      unit: parsed.data.unit,
      imageUrl: parsed.data.imageUrl || null,
      leadTimeDays: parsed.data.leadTimeDays,
      safetyStock: parsed.data.safetyStock,
    },
  });

  return NextResponse.json(product);
}

// PATCH untuk toggle field tertentu (saat ini: reorderEnabled). Sengaja terpisah dari
// PUT supaya gak harus kirim full payload yang lewat productSchema.
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireProductWrite();
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();

  const data: { reorderEnabled?: boolean } = {};
  if (typeof body.reorderEnabled === "boolean") {
    data.reorderEnabled = body.reorderEnabled;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Tidak ada field yang bisa di-update" }, { status: 400 });
  }

  const product = await prisma.product.update({ where: { id }, data });
  // /api/rop di-cache 60 detik. Setelah toggle reorder, tandai snapshot lama
  // sebagai stale supaya pembacaan berikutnya tidak menghidupkan kembali status
  // yang baru saja berhasil di-pause/resume.
  invalidateRopCache();
  revalidatePath("/api/rop");
  return NextResponse.json(product);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireProductWrite();
  if (denied) return denied;
  const { id } = await params;
  await prisma.product.update({
    where: { id },
    data: { isActive: false },
  });

  return NextResponse.json({ success: true });
}

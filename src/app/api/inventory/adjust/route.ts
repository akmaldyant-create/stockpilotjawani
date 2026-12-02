import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { stockAdjustmentSchema } from "@/lib/validators";
import { canAdjustWarehouse, getAccess } from "@/lib/access";
import { invalidateRopCache } from "@/domains/rop/rop-cache";
import { invalidateSidebarAlertsCache } from "@/lib/sidebar-alerts";

export async function POST(request: NextRequest) {
  const access = await getAccess();
  if (!access) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  const parsed = stockAdjustmentSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { productId, warehouseId, type, quantity, note } = parsed.data;

  if (!canAdjustWarehouse(access, warehouseId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    await prisma.$transaction(async (tx) => {
      const inventory = await tx.inventory.findUnique({
        where: { productId_warehouseId: { productId, warehouseId } },
      });

      if (!inventory) {
        throw new Error("Inventory tidak ditemukan");
      }

      const newQuantity =
        type === "OUT"
          ? inventory.quantity - quantity
          : inventory.quantity + quantity;

      if (newQuantity < 0) {
        throw new Error("Stok tidak mencukupi");
      }

      await tx.inventory.update({
        where: { id: inventory.id },
        data: { quantity: newQuantity },
      });

      await tx.stockMovement.create({
        data: {
          productId,
          warehouseId,
          userId: access.userId,
          type,
          quantity,
          note: note || null,
        },
      });
    });

    invalidateRopCache();
    invalidateSidebarAlertsCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Gagal menyesuaikan stok";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

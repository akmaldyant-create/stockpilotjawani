import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { canScanPacking, isOpsOrAbove, isWarehouseScopedRole } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import { OWNER_PACKING_WAREHOUSE_NAME } from "@/lib/packing-scan-warehouse";
import { buildEligiblePackerUsers, selectPackerOptions } from "@/domains/packing/packer-options";

export async function GET(request: NextRequest) {
  const roleAuth = await requireRole(canScanPacking);
  if (roleAuth.response) return roleAuth.response;

  try {
    const auth = await requireApiAccess("/api/packers", "GET");
    if (auth.response) return auth.response;

    const { searchParams } = new URL(request.url);
    const requestedWarehouseId = searchParams.get("warehouseId")?.trim() || null;
    const scope = searchParams.get("scope") === "returns" ? "returns" : "packing";

    let effectiveWarehouseId: string | null = null;
    if (isWarehouseScopedRole(auth.access)) {
      if (!auth.access.warehouseId) {
        return NextResponse.json([]);
      }
      effectiveWarehouseId = auth.access.warehouseId;
    } else if (requestedWarehouseId && requestedWarehouseId !== "all") {
      effectiveWarehouseId = requestedWarehouseId;
    }

    const [users, roleDefs, defaultOpsWarehouse] = await Promise.all([
      prisma.user.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          role: true,
          roleKey: true,
          warehouseId: true,
          isActive: true,
        },
        orderBy: { name: "asc" },
      }),
      prisma.roleDefinition.findMany({
        select: {
          key: true,
          active: true,
          warehouseScoped: true,
          permissions: { select: { permission: true } },
        },
      }),
      effectiveWarehouseId
        ? prisma.warehouse.findFirst({
            where: {
              name: { equals: OWNER_PACKING_WAREHOUSE_NAME, mode: "insensitive" },
              isActive: true,
            },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);

    const eligibleUsers = buildEligiblePackerUsers(
      users,
      roleDefs.map((def) => ({
        key: def.key,
        active: def.active,
        warehouseScoped: def.warehouseScoped,
        permissions: def.permissions.map((p) => p.permission),
      })),
    );

    let scannedNamesInWarehouse: string[] = [];
    if (effectiveWarehouseId && effectiveWarehouseId !== defaultOpsWarehouse?.id) {
      const crossWarehouseNames = [
        ...new Set(
          eligibleUsers
            .filter((u) => !u.warehouseScoped && u.warehouseId !== effectiveWarehouseId)
            .map((u) => u.name),
        ),
      ];
      if (crossWarehouseNames.length > 0) {
        if (scope === "returns") {
          const rows = await prisma.returnLog.findMany({
            where: {
              warehouseId: effectiveWarehouseId,
              packedByName: { in: crossWarehouseNames },
            },
            select: { packedByName: true },
            distinct: ["packedByName"],
          });
          scannedNamesInWarehouse = rows
            .map((r) => r.packedByName)
            .filter((n): n is string => Boolean(n));
        } else {
          const rows = await prisma.outboundOrder.findMany({
            where: {
              status: "SCANNED",
              warehouseId: effectiveWarehouseId,
              packedByName: { in: crossWarehouseNames },
            },
            select: { packedByName: true },
            distinct: ["packedByName"],
          });
          scannedNamesInWarehouse = rows
            .map((r) => r.packedByName)
            .filter((n): n is string => Boolean(n));
        }
      }
    }

    const options = selectPackerOptions({
      eligibleUsers,
      warehouseId: effectiveWarehouseId,
      defaultOpsWarehouseId: defaultOpsWarehouse?.id ?? null,
      scannedNamesInWarehouse,
    });

    return NextResponse.json(options);
  } catch (error) {
    console.error("Packers API error:", error);
    return NextResponse.json([], { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const roleAuth = await requireRole(isOpsOrAbove);
  if (roleAuth.response) return roleAuth.response;

  try {
    const auth = await requireApiAccess("/api/packers", "POST");
    if (auth.response) return auth.response;
    const { name } = await request.json();
    const cleanName = (name ?? "").trim();
    if (!cleanName) {
      return NextResponse.json({ error: "Nama wajib diisi" }, { status: 400 });
    }
    const packer = await prisma.packer.upsert({
      where: { name: cleanName },
      create: { name: cleanName },
      update: { active: true },
    });
    return NextResponse.json(packer, { status: 201 });
  } catch (error) {
    console.error("Packer create error:", error);
    return NextResponse.json({ error: "Gagal menyimpan packer" }, { status: 500 });
  }
}

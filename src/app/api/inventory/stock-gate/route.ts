import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { isOpsOrAbove } from "@/lib/roles";
import { isStockGateOn, setStockGate } from "@/lib/stock-gate";

// Path sengaja di bawah /api/inventory — ke-cover apiWritePrefixes feature "inventory"
// di features.ts, jadi tidak perlu registrasi baru.

export async function GET() {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (
    access.role === "STOCK_VIEWER" ||
    access.role === "PACKER" ||
    access.role === "INPUT_STAFF"
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({
    on: await isStockGateOn(),
    envKill: process.env.STOCK_GATE === "off",
  });
}

export async function PUT(request: NextRequest) {
  const access = await getAccess();
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isOpsOrAbove(access.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await request.json().catch(() => null) as { on?: unknown } | null;
  if (!body || typeof body.on !== "boolean") {
    return NextResponse.json({ error: "Body { on: boolean } wajib" }, { status: 400 });
  }
  await setStockGate(body.on);
  return NextResponse.json({ on: body.on });
}

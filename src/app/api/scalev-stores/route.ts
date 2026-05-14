import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const maxDuration = 10;

export async function GET() {
  try {
    const stores = await prisma.scalevStore.findMany({
      orderBy: [{ requireMapping: "desc" }, { name: "asc" }],
      select: {
        id: true,
        scalevStoreId: true,
        businessId: true,
        name: true,
        customDomain: true,
        logoUrl: true,
        requireMapping: true,
      },
    });
    return NextResponse.json(stores);
  } catch (error) {
    console.error("GET /api/scalev-stores error:", error);
    return NextResponse.json({ error: "Database error" }, { status: 503 });
  }
}

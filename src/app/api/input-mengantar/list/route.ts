import { NextRequest, NextResponse } from "next/server";
import { loadInputMengantarList } from "@/lib/input-mengantar-list";
import { prisma } from "@/lib/prisma";
import { canManageInputMengantar } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";

export const maxDuration = 30;

// Kembalikan isi staging dikelompokkan per keranjang untuk halaman Input Mengantar.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireRole(canManageInputMengantar);
    if (auth.response) return auth.response;

    const { searchParams } = request.nextUrl;
    const scope = searchParams.get("scope");
    const bucket = searchParams.get("bucket");
    const page = Number(searchParams.get("page") ?? "1");
    const limit = Number(searchParams.get("limit") ?? "100");
    const search = searchParams.get("search");

    const data = await loadInputMengantarList(
      prisma,
      {
        scope,
        bucket,
        page,
        limit,
        search,
      },
      { allowDirectPg: true },
    );
    return NextResponse.json(data);
  } catch (error) {
    console.error("Input Mengantar list error:", error);
    return NextResponse.json(
      { error: "Gagal memuat data: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

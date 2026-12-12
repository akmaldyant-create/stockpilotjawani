import { NextRequest, NextResponse } from "next/server";
import { requireApiAccess } from "@/lib/access";
import { canManageMasterData } from "@/lib/roles";
import { requireRole } from "@/lib/route-auth";
import {
  ingestShopeeKilatPdfRows,
  previewShopeeKilatPdfRows,
  type KilatPdfRowInput,
} from "@/domains/shopee-kilat/ingest-pdf";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const auth = await requireRole(canManageMasterData);
  if (auth.response) return auth.response;

  try {
    const apiAuth = await requireApiAccess("/api/upload/shopee-kilat-pdf", "POST");
    if (apiAuth.response) return apiAuth.response;

    const body = (await request.json()) as {
      mode?: string;
      rows?: KilatPdfRowInput[];
    };
    const mode = body.mode === "commit" ? "commit" : "preview";
    const rows = Array.isArray(body.rows) ? body.rows : [];

    if (rows.length === 0) {
      return NextResponse.json({ error: "Data PDF kosong" }, { status: 400 });
    }

    if (mode === "preview") {
      const preview = await previewShopeeKilatPdfRows(rows);
      return NextResponse.json(preview);
    }

    const result = await ingestShopeeKilatPdfRows({
      rows,
      uploadedById: auth.access.userId,
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Shopee Kilat PDF upload error:", error);
    return NextResponse.json(
      { error: "Upload PDF gagal: " + (error instanceof Error ? error.message : "Unknown") },
      { status: 500 },
    );
  }
}

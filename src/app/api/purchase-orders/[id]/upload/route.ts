import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSupabaseAdmin, PO_BUCKET } from "@/lib/supabase";
import { putR2PoAttachment } from "@/lib/cloudflare/r2-po-attachments";
import { getAccess } from "@/lib/access";
import { can } from "@/lib/permissions";
import { canUploadPoAttachment, canViewCost, isWarehouseScopedRole } from "@/lib/roles";

export const maxDuration = 30;

const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024; // 5MB

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const kind = searchParams.get("kind");

    if (kind !== "invoice" && kind !== "proof") {
      return NextResponse.json(
        { error: "Query 'kind' harus 'invoice' atau 'proof'" },
        { status: 400 }
      );
    }

    if (!canUploadPoAttachment(access, kind)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const po = await prisma.purchaseOrder.findUnique({ where: { id } });
    if (!po) {
      return NextResponse.json({ error: "PO tidak ditemukan" }, { status: 404 });
    }
    const warehouseOnly = isWarehouseScopedRole(access) && !can(access, "warehouse.all");
    if (warehouseOnly && (!access.warehouseId || po.warehouseId !== access.warehouseId)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "File wajib diupload" }, { status: 400 });
    }

    if (!ALLOWED_MIME.has(file.type)) {
      return NextResponse.json(
        { error: "Format harus JPG, PNG, atau WebP" },
        { status: 400 }
      );
    }

    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "Maksimal 5MB" },
        { status: 400 }
      );
    }

    const ext = file.type === "image/png"
      ? "png"
      : file.type === "image/webp"
      ? "webp"
      : "jpg";
    const path = `${id}/${kind}-${Date.now()}.${ext}`;

    const bytes = new Uint8Array(await file.arrayBuffer());
    const storedInR2 = await putR2PoAttachment(path, bytes, file.type);

    if (!storedInR2) {
      const supabase = getSupabaseAdmin();
      const { error: uploadErr } = await supabase.storage
        .from(PO_BUCKET)
        .upload(path, Buffer.from(bytes), {
          contentType: file.type,
          upsert: false,
        });

      if (uploadErr) {
        console.error("Supabase upload error:", uploadErr);
        return NextResponse.json(
          { error: `Upload gagal: ${uploadErr.message}` },
          { status: 500 }
        );
      }
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: kind === "invoice"
        ? { invoiceImageUrl: path }
        : { paymentProofUrl: path },
    });

    return NextResponse.json({
      ok: true,
      path,
      po: canViewCost(access)
        ? updated
        : {
            id: updated.id,
            invoiceImageUrl: updated.invoiceImageUrl,
            paymentProofUrl: updated.paymentProofUrl,
          },
    });
  } catch (error) {
    console.error("PO upload error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Upload gagal" },
      { status: 500 }
    );
  }
}

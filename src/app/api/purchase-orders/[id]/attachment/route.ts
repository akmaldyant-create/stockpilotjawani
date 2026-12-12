import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { getSupabaseAdmin, PO_BUCKET } from "@/lib/supabase";
import {
  getR2PoAttachment,
  hasR2PoAttachment,
} from "@/lib/cloudflare/r2-po-attachments";
import {
  canViewPurchaseOrder,
  handlePoAttachmentRequest,
  poAttachmentObjectPath,
} from "@/lib/po-attachment";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const kind = request.nextUrl.searchParams.get("kind");
  const raw = request.nextUrl.searchParams.get("raw") === "1";

  if (raw) {
    const access = await getAccess();
    if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (kind !== "invoice" && kind !== "proof") {
      return NextResponse.json({ error: "Query 'kind' harus 'invoice' atau 'proof'" }, { status: 400 });
    }
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: { warehouseId: true, invoiceImageUrl: true, paymentProofUrl: true },
    });
    if (!po) return NextResponse.json({ error: "PO tidak ditemukan" }, { status: 404 });
    if (!canViewPurchaseOrder(access, po)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const stored = kind === "invoice" ? po.invoiceImageUrl : po.paymentProofUrl;
    const objectPath = poAttachmentObjectPath(stored);
    if (!objectPath) return NextResponse.json({ error: "Lampiran tidak ada" }, { status: 404 });

    const obj = await getR2PoAttachment(objectPath);
    if (!obj) return NextResponse.json({ error: "Lampiran tidak ditemukan" }, { status: 404 });
    const rawType = (obj.contentType || "").split(";")[0].trim().toLowerCase();
    const allowedImage = rawType === "image/jpeg" || rawType === "image/jpg" || rawType === "image/png" || rawType === "image/webp";
    const safeType = allowedImage ? (rawType === "image/jpg" ? "image/jpeg" : rawType) : "application/octet-stream";
    const headers: Record<string, string> = {
      "Content-Type": safeType,
      "Cache-Control": "private, max-age=600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    };
    if (!allowedImage) {
      headers["Content-Disposition"] = "attachment";
    }
    return new NextResponse(obj.body, {
      status: 200,
      headers,
    });
  }

  return handlePoAttachmentRequest({
    access: await getAccess(),
    purchaseOrderId: id,
    kind,
    findPurchaseOrder: (purchaseOrderId) => prisma.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      select: {
        warehouseId: true,
        invoiceImageUrl: true,
        paymentProofUrl: true,
      },
    }),
    createSignedUrl: async (objectPath, expiresIn) => {
      try {
        if (await hasR2PoAttachment(objectPath)) {
          return {
            signedUrl: `/api/purchase-orders/${encodeURIComponent(id)}/attachment?kind=${encodeURIComponent(kind ?? "")}&raw=1`,
          };
        }
        const { data, error } = await getSupabaseAdmin()
          .storage
          .from(PO_BUCKET)
          .createSignedUrl(objectPath, expiresIn);
        if (error || !data?.signedUrl) {
          return { error: error?.message ?? "signed url gagal" };
        }
        return { signedUrl: data.signedUrl };
      } catch (error) {
        return { error: error instanceof Error ? error.message : "signed url gagal" };
      }
    },
  });
}

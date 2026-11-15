import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/access";
import { getSupabaseAdmin, PO_BUCKET } from "@/lib/supabase";
import { handlePoAttachmentRequest } from "@/lib/po-attachment";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return handlePoAttachmentRequest({
    access: await getAccess(),
    purchaseOrderId: id,
    kind: request.nextUrl.searchParams.get("kind"),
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

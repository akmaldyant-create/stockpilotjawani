import { NextResponse } from "next/server";
import type { AccessSession } from "@/lib/access";
import { canAccessPath, effectiveFeatures } from "@/lib/features";
import { canViewCost } from "@/lib/roles";
import { PO_BUCKET } from "@/lib/supabase";

/** Sekitar 10 menit. createSignedUrl memakai detik. */
export const PO_ATTACHMENT_SIGNED_URL_SECONDS = 600;

const STORAGE_MARKERS = [
  `/storage/v1/object/public/${PO_BUCKET}/`,
  `/storage/v1/object/sign/${PO_BUCKET}/`,
  `/storage/v1/object/authenticated/${PO_BUCKET}/`,
  `/storage/v1/render/image/public/${PO_BUCKET}/`,
  `/storage/v1/render/image/sign/${PO_BUCKET}/`,
];

function stripBucketPrefix(path: string) {
  if (path === PO_BUCKET) return "";
  if (path.startsWith(`${PO_BUCKET}/`)) return path.slice(PO_BUCKET.length + 1);
  return path;
}

function sanitizeObjectPath(path: string): string | null {
  if (!path || path.includes("\\") || path.includes("\0")) return null;
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  return parts.join("/");
}

/**
 * Path objek di bucket po-attachments.
 * Menerima path relatif yang disimpan upload baru, atau URL publik/signed lama.
 */
export function poAttachmentObjectPath(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const value = stored.trim();
  if (!value || value.includes("\0")) return null;

  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return sanitizeObjectPath(stripBucketPrefix(value.replace(/^\/+/, "")));
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  for (const marker of STORAGE_MARKERS) {
    const index = url.pathname.indexOf(marker);
    if (index < 0) continue;
    try {
      return sanitizeObjectPath(decodeURIComponent(url.pathname.slice(index + marker.length)));
    } catch {
      return null;
    }
  }
  return null;
}

/** Sama dengan siapa yang boleh GET purchase order, plus batas privasi invoice (hanya role berhak lihat harga). */
export function canViewPurchaseOrder(
  access: AccessSession,
  po: { warehouseId: string | null },
): boolean {
  if (!canViewCost(access.role)) return false;
  const features = effectiveFeatures(access.role, access.allowedFeatures);
  if (!canAccessPath(features, "/api/purchase-orders", "GET")) return false;
  void po;
  return true;
}

function json(body: unknown, status: number) {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

type StoredPurchaseOrder = {
  warehouseId: string | null;
  invoiceImageUrl: string | null;
  paymentProofUrl: string | null;
};

export async function handlePoAttachmentRequest(input: {
  access: AccessSession | null;
  purchaseOrderId: string;
  kind: string | null;
  findPurchaseOrder: (id: string) => Promise<StoredPurchaseOrder | null>;
  createSignedUrl: (
    objectPath: string,
    expiresIn: number,
  ) => Promise<{ signedUrl: string } | { error: string }>;
}): Promise<NextResponse> {
  if (!input.access) return json({ error: "Unauthorized" }, 401);

  const features = effectiveFeatures(input.access.role, input.access.allowedFeatures);
  if (!canAccessPath(features, "/api/purchase-orders", "GET")) {
    return json({ error: "Forbidden" }, 403);
  }

  if (input.kind !== "invoice" && input.kind !== "proof") {
    return json({ error: "Query 'kind' harus 'invoice' atau 'proof'" }, 400);
  }

  const po = await input.findPurchaseOrder(input.purchaseOrderId);
  if (!po) return json({ error: "PO tidak ditemukan" }, 404);
  if (!canViewPurchaseOrder(input.access, po)) return json({ error: "Forbidden" }, 403);

  const stored = input.kind === "invoice" ? po.invoiceImageUrl : po.paymentProofUrl;
  const objectPath = poAttachmentObjectPath(stored);
  if (!objectPath) return json({ error: "Lampiran tidak ada" }, 404);

  const signed = await input.createSignedUrl(objectPath, PO_ATTACHMENT_SIGNED_URL_SECONDS);
  if ("error" in signed) {
    console.error("Signed URL error:", signed.error);
    return json({ error: "Gagal membuat tautan lampiran" }, 500);
  }

  return json({ url: signed.signedUrl, expiresIn: PO_ATTACHMENT_SIGNED_URL_SECONDS }, 200);
}

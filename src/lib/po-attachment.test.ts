import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { AccessSession } from "./access";
import {
  PO_ATTACHMENT_SIGNED_URL_SECONDS,
  canViewPurchaseOrder,
  handlePoAttachmentRequest,
  poAttachmentObjectPath,
} from "./po-attachment";

const PUBLIC_URL = "https://abc.supabase.co/storage/v1/object/public/po-attachments/po_1/invoice-171.jpg";

function access(
  role: AccessSession["role"],
  extras: Partial<AccessSession> = {},
): AccessSession {
  return {
    userId: "user-1",
    role,
    warehouseId: null,
    allowedFeatures: [],
    isActive: true,
    ...extras,
  };
}

test("path lampiran lama dan path baru mengarah ke objek yang sama", () => {
  assert.equal(poAttachmentObjectPath(PUBLIC_URL), "po_1/invoice-171.jpg");
  assert.equal(poAttachmentObjectPath("po_1/invoice-171.jpg"), "po_1/invoice-171.jpg");
  assert.equal(poAttachmentObjectPath("/po-attachments/po_1/proof-1.png"), "po_1/proof-1.png");
  assert.equal(
    poAttachmentObjectPath("https://abc.supabase.co/storage/v1/object/sign/po-attachments/po_1/a%20b.jpg?token=rahasia"),
    "po_1/a b.jpg",
  );
  assert.equal(poAttachmentObjectPath("https://evil.example/po-attachments/po_1/a.jpg"), null);
  assert.equal(poAttachmentObjectPath("../rahasia.jpg"), null);
  assert.equal(poAttachmentObjectPath(""), null);
});

test("signed URL menolak user yang tidak berhak melihat PO", async () => {
  let lookups = 0;
  let signs = 0;
  const findPurchaseOrder = async () => {
    lookups += 1;
    return {
      warehouseId: "gudang-a",
      invoiceImageUrl: PUBLIC_URL,
      paymentProofUrl: null,
    };
  };
  const createSignedUrl = async (objectPath: string) => {
    signs += 1;
    return { signedUrl: `https://signed.example/${objectPath}` };
  };

  const anonymous = await handlePoAttachmentRequest({
    access: null,
    purchaseOrderId: "po_1",
    kind: "invoice",
    findPurchaseOrder,
    createSignedUrl,
  });
  assert.equal(anonymous.status, 401);
  assert.deepEqual(await anonymous.json(), { error: "Unauthorized" });

  const viewer = await handlePoAttachmentRequest({
    access: access("STOCK_VIEWER", { allowedFeatures: ["pembelian", "dashboard"] }),
    purchaseOrderId: "po_1",
    kind: "invoice",
    findPurchaseOrder,
    createSignedUrl,
  });
  assert.equal(viewer.status, 403);

  const staff = await handlePoAttachmentRequest({
    access: access("WAREHOUSE_STAFF", { warehouseId: "gudang-a", allowedFeatures: ["pembelian"] }),
    purchaseOrderId: "po_1",
    kind: "invoice",
    findPurchaseOrder,
    createSignedUrl,
  });
  assert.equal(staff.status, 403);
  assert.equal(lookups, 1);
  assert.equal(signs, 0);
  assert.equal(canViewPurchaseOrder(access("WAREHOUSE_STAFF", { warehouseId: "gudang-a", allowedFeatures: ["pembelian"] }), { warehouseId: "gudang-a" }), false);
  assert.equal(canViewPurchaseOrder(access("OPS_ADMIN"), { warehouseId: "gudang-a" }), true);
  assert.equal(canViewPurchaseOrder(access("OWNER"), { warehouseId: "gudang-a" }), true);
});

test("user yang boleh melihat PO mendapat signed URL singkat dari path tersimpan", async () => {
  let signedPath = "";
  let ttl = 0;
  const response = await handlePoAttachmentRequest({
    access: access("FINANCE"),
    purchaseOrderId: "po_1",
    kind: "invoice",
    findPurchaseOrder: async () => ({
      warehouseId: "gudang-a",
      invoiceImageUrl: PUBLIC_URL,
      paymentProofUrl: "po_1/proof-1.png",
    }),
    createSignedUrl: async (objectPath, expiresIn) => {
      signedPath = objectPath;
      ttl = expiresIn;
      return { signedUrl: "https://signed.example/invoice" };
    },
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), {
    url: "https://signed.example/invoice",
    expiresIn: PO_ATTACHMENT_SIGNED_URL_SECONDS,
  });
  assert.equal(signedPath, "po_1/invoice-171.jpg");
  assert.equal(ttl, 600);

  const attachmentRoute = readFileSync(new URL("../app/api/purchase-orders/[id]/attachment/route.ts", import.meta.url), "utf8");
  const uploadRoute = readFileSync(new URL("../app/api/purchase-orders/[id]/upload/route.ts", import.meta.url), "utf8");
  assert.match(attachmentRoute, /getAccess\(/);
  assert.match(attachmentRoute, /createSignedUrl/);
  assert.doesNotMatch(uploadRoute, /getPublicUrl/);
  assert.match(uploadRoute, /invoiceImageUrl: path/);
});

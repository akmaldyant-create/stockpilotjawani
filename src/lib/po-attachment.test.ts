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
  assert.match(attachmentRoute, /hasR2PoAttachment/);
  assert.match(attachmentRoute, /getR2PoAttachment/);
  assert.match(uploadRoute, /putR2PoAttachment/);
  assert.doesNotMatch(uploadRoute, /getPublicUrl/);
  assert.match(uploadRoute, /invoiceImageUrl: path/);
});

test("R2 PO attachment helpers menyimpan, mengecek, dan membaca ulang lampiran", async () => {
  const {
    getR2PoAttachment,
    hasR2PoAttachment,
    putR2PoAttachment,
    r2PoAttachmentKey,
  } = await import("./cloudflare/r2-po-attachments");

  const stored = new Map<string, { value: Uint8Array; contentType?: string }>();
  const mockCtx = {
    env: {
      NEXT_INC_CACHE_R2_BUCKET: {
        async put(key: string, value: string | ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }) {
          const bytes = typeof value === "string"
            ? new TextEncoder().encode(value)
            : value instanceof Uint8Array
            ? value
            : new Uint8Array(value);
          stored.set(key, { value: bytes, contentType: options?.httpMetadata?.contentType });
        },
        async head(key: string) {
          const item = stored.get(key);
          return item ? { httpMetadata: { contentType: item.contentType } } : null;
        },
        async get(key: string) {
          const item = stored.get(key);
          if (!item) return null;
          return {
            httpMetadata: { contentType: item.contentType },
            async text() {
              return new TextDecoder().decode(item.value);
            },
            async arrayBuffer() {
              return item.value.slice().buffer;
            },
          };
        },
        async delete(key: string) {
          stored.delete(key);
        },
      },
    },
  };

  const payload = new Uint8Array([1, 2, 3, 4]);
  assert.equal(await hasR2PoAttachment("po_9/invoice-1.png", mockCtx), false);
  assert.equal(await putR2PoAttachment("po_9/invoice-1.png", payload, "image/png", mockCtx), true);
  assert.equal(stored.has(r2PoAttachmentKey("po_9/invoice-1.png")), true);
  assert.equal(await hasR2PoAttachment("po_9/invoice-1.png", mockCtx), true);

  const loaded = await getR2PoAttachment("po_9/invoice-1.png", mockCtx);
  assert.ok(loaded);
  assert.equal(loaded.contentType, "image/png");
  assert.deepEqual(Array.from(new Uint8Array(loaded.body)), [1, 2, 3, 4]);
});

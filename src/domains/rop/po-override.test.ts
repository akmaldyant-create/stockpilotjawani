import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeOverrideNote,
  evaluatePoOverride,
  parseOverrideNote,
} from "./po-override";

test("evaluatePoOverride mendeteksi PO manual, Pending-Only, dan pembelian di atas saran ROP", () => {
  const normal = evaluatePoOverride([
    {
      productId: "p-1",
      sku: "KRS-M",
      name: "Korset M",
      requestedQty: 10,
      suggestedQty: 12,
      pendingOnly: false,
      unitPrice: 20_000,
    },
  ]);
  assert.equal(normal.isOverride, false);
  assert.equal(normal.overrideItems.length, 0);
  assert.equal(normal.totalExcess, 0);

  const override = evaluatePoOverride([
    {
      productId: "p-1",
      sku: "KRS-M",
      name: "Korset M",
      requestedQty: 15,
      suggestedQty: 10,
      pendingOnly: false,
      unitPrice: 20_000,
    },
    {
      productId: "p-2",
      sku: "KCM-DEAD",
      name: "Kacamata Pelan",
      requestedQty: 8,
      suggestedQty: 0,
      pendingOnly: true,
      unitPrice: 15_000,
    },
    {
      productId: "p-3",
      sku: "ZERO-NEW",
      name: "Produk Baru",
      requestedQty: 5,
      suggestedQty: 0,
      pendingOnly: false,
      unitPrice: 10_000,
    },
  ]);

  assert.equal(override.isOverride, true);
  assert.equal(override.overrideItems.length, 3);
  assert.equal(override.totalRequested, 28);
  assert.equal(override.totalSuggested, 10);
  assert.equal(override.totalExcess, 18);
  assert.equal(override.totalExcessValue, 5 * 20_000 + 8 * 15_000 + 5 * 10_000);
  assert.equal(override.overrideItems[0]?.reasonTag, "ABOVE_ROP");
  assert.equal(override.overrideItems[1]?.reasonTag, "PENDING_ONLY");
  assert.equal(override.overrideItems[2]?.reasonTag, "NO_ROP_SUGGESTION");
});

test("encodeOverrideNote dan parseOverrideNote melakukan round-trip bersih dan menyaring karakter pemisah", () => {
  const encoded = encodeOverrideNote({
    requester: "Roni | Ops\nLead",
    reason: "Naik budget iklan | TikTok\nShop",
    totalRequested: 30,
    totalSuggested: 10,
    overrideSkuCount: 2,
    userNote: "Urgent kirim minggu ini",
  });

  assert.equal(encoded.startsWith("[PO_OVERRIDE]"), true);
  const parsed = parseOverrideNote(encoded);
  assert.ok(parsed);
  assert.equal(parsed.isOverride, true);
  assert.equal(parsed.requester, "Roni Ops Lead");
  assert.equal(parsed.reason, "Naik budget iklan TikTok Shop");
  assert.equal(parsed.requestedQty, 30);
  assert.equal(parsed.suggestedQty, 10);
  assert.equal(parsed.overrideSkuCount, 2);
  assert.equal(parsed.cleanNote, "Urgent kirim minggu ini");

  assert.equal(parseOverrideNote("Catatan PO biasa tanpa override"), null);
  assert.equal(parseOverrideNote(null), null);
});

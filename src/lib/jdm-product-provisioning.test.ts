import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  cachedProvisioningStillPresent,
  collidingItemNameCanBeReplaced,
  jdmProvisioningPayloadHash,
  jdmProductDeletionPayloadHash,
  normalizeJdmProductDeletionBody,
  normalizeJdmProvisioningBody,
  preferMappingForComponent,
  stockpilotJdmWriteMode,
  storedMappingCompatibility,
} from "./jdm-product-provisioning";

const routeSource = readFile(
  new URL("../app/api/integrations/jdm/product-provisioning/route.ts", import.meta.url),
  "utf8",
);

function validBody() {
  return {
    phase: "full",
    idempotencyKey: "product-test:attempt-1",
    sourceProductId: "product-1",
    sourceTestId: "test-1",
    physicalProducts: [{
      sku: "kcm-ovl-30-40(+1)",
      parentSku: "kcm-ovl",
      name: "Oval Lens 30-40",
      initialHpp: 50_000,
    }],
    offers: [{
      itemName: "Oval Lens - All in - 30-40",
      offerSku: "of-kcm-ovl-all-3040",
      reportingParentSku: "kcm-ovl",
      components: [
        { sku: "kcm-spc", qtyPerOrder: 1 },
        { sku: "kcm-ovl-30-40(+1)", qtyPerOrder: 1, isPrimary: true },
      ],
    }],
  };
}

test("menormalisasi parent, SKU fisik, dan komposisi bundle", () => {
  const parsed = normalizeJdmProvisioningBody(validBody());
  assert.equal(parsed.physicalProducts[0].sku, "KCM-OVL-30-40(+1)");
  assert.equal(parsed.physicalProducts[0].parentSku, "KCM-OVL");
  assert.equal(parsed.offers[0].offerSku, "OF-KCM-OVL-ALL-3040");
  assert.deepEqual(parsed.offers[0].components.map((row) => row.sku), [
    "KCM-OVL-30-40(+1)",
    "KCM-SPC",
  ]);
});

test("hash idempotensi stabil walau urutan komponen berbeda", () => {
  const first = normalizeJdmProvisioningBody(validBody());
  const reversed = validBody();
  reversed.offers[0].components.reverse();
  const second = normalizeJdmProvisioningBody(reversed);
  assert.equal(jdmProvisioningPayloadHash(first), jdmProvisioningPayloadHash(second));
});

test("preflight read-only dinyatakan eksplisit pada payload", () => {
  const body = { ...validBody(), validateOnly: true };
  assert.equal(normalizeJdmProvisioningBody(body).validateOnly, true);
  assert.equal(normalizeJdmProvisioningBody(validBody()).validateOnly, false);
});

test("fase physical menerima SKU fisik tanpa offer", () => {
  const body = validBody();
  body.phase = "physical";
  body.offers = [];
  const parsed = normalizeJdmProvisioningBody(body);
  assert.equal(parsed.phase, "physical");
  assert.equal(parsed.offers.length, 0);
});

test("fase mapping tetap mewajibkan offer dan referensi produk fisik", () => {
  const body = validBody();
  body.phase = "mapping";
  assert.equal(normalizeJdmProvisioningBody(body).phase, "mapping");
  body.offers = [];
  assert.throws(() => normalizeJdmProvisioningBody(body), /minimal satu offer/);
});

test("fase physical menolak offer agar tahap tidak tercampur", () => {
  const body = validBody();
  body.phase = "physical";
  assert.throws(() => normalizeJdmProvisioningBody(body), /tidak menerima mapping/);
});

test("menolak offer virtual yang memakai SKU produk fisik", () => {
  const body = validBody();
  body.offers[0].offerSku = body.physicalProducts[0].sku;
  assert.throws(() => normalizeJdmProvisioningBody(body), /harus berbeda/);
});

test("menolak bundle tanpa tepat satu komponen utama", () => {
  const body = validBody();
  body.offers[0].components[1].isPrimary = false;
  assert.throws(() => normalizeJdmProvisioningBody(body), /tepat satu/);
});

test("mode write default selalu dry-run", () => {
  const old = process.env.STOCKPILOT_JDM_WRITE_MODE;
  delete process.env.STOCKPILOT_JDM_WRITE_MODE;
  assert.equal(stockpilotJdmWriteMode(), "dry-run");
  process.env.STOCKPILOT_JDM_WRITE_MODE = "anything-else";
  assert.equal(stockpilotJdmWriteMode(), "dry-run");
  process.env.STOCKPILOT_JDM_WRITE_MODE = "live";
  assert.equal(stockpilotJdmWriteMode(), "live");
  if (old === undefined) delete process.env.STOCKPILOT_JDM_WRITE_MODE;
  else process.env.STOCKPILOT_JDM_WRITE_MODE = old;
});

test("lookup provisioning menerima casing SKU legacy yang berbeda", async () => {
  const source = await routeSource;
  assert.match(source, /allRequestedSkus\.map\(\(sku\)[\s\S]*mode: "insensitive"/);
  assert.match(source, /findFirst\([\s\S]*equals: requested\.sku, mode: "insensitive"/);
  assert.match(source, /existingComponents[\s\S]*mode: "insensitive"/);
  assert.match(source, /product\.sku\.toUpperCase\(\)/);
});

test("payload penghapusan dinormalisasi dan hash stabil", () => {
  const first = normalizeJdmProductDeletionBody({
    idempotencyKey: "product-test:delete-1",
    sourceProductId: "product-1",
    sourceTestId: "test-1",
    physicalSkus: ["kcm-ovl-b", "KCM-OVL-a"],
    offerSkus: ["of-kcm-b", "OF-KCM-A"],
  });
  const second = normalizeJdmProductDeletionBody({
    idempotencyKey: "product-test:delete-1",
    sourceProductId: "product-1",
    sourceTestId: "test-1",
    physicalSkus: ["KCM-OVL-A", "KCM-OVL-B"],
    offerSkus: ["OF-KCM-A", "OF-KCM-B"],
  });
  assert.deepEqual(first.physicalSkus, ["KCM-OVL-A", "KCM-OVL-B"]);
  assert.equal(jdmProductDeletionPayloadHash(first), jdmProductDeletionPayloadHash(second));
});

test("payload penghapusan menolak SKU duplikat dan SKU fisik sebagai offer", () => {
  const base = {
    idempotencyKey: "product-test:delete-1",
    sourceProductId: "product-1",
    sourceTestId: "test-1",
    physicalSkus: ["KCM-OVL"],
    offerSkus: ["OF-KCM-OVL"],
  };
  assert.throws(
    () => normalizeJdmProductDeletionBody({ ...base, physicalSkus: ["KCM-OVL", "kcm-ovl"] }),
    /tidak boleh duplikat/,
  );
  assert.throws(
    () => normalizeJdmProductDeletionBody({ ...base, offerSkus: ["kcm-ovl"] }),
    /harus berbeda/,
  );
});

test("route penghapusan memeriksa kepemilikan, stok, sejarah, dan readback", async () => {
  const source = await routeSource;
  assert.match(source, /sourceSystem !== "jdm-ads"/);
  assert.match(source, /sourceExternalId !== productExternalId/);
  assert.match(source, /inventory\.some\(\(row\) => row\.quantity !== 0\)/);
  assert.match(source, /PRODUCT_USAGE_RELATIONS/);
  assert.match(source, /readbackProducts/);
  assert.match(source, /readbackMappings/);
});

test("nota SUCCEEDED hanya diulang jika SKU fisik masih ada", () => {
  assert.equal(cachedProvisioningStillPresent({
    phase: "physical",
    requestedPhysicalSkus: ["KCN-BIG"],
    existingPhysicalSkus: ["kcn-big"],
    requestedOfferSkus: [],
    existingOfferSkus: [],
  }), true);
  assert.equal(cachedProvisioningStillPresent({
    phase: "physical",
    requestedPhysicalSkus: ["KCN-BIG"],
    existingPhysicalSkus: [],
    requestedOfferSkus: [],
    existingOfferSkus: [],
  }), false);
});

test("nota mapping SUCCEEDED tidak diulang jika offer sudah hilang", () => {
  assert.equal(cachedProvisioningStillPresent({
    phase: "mapping",
    requestedPhysicalSkus: ["KCN-BIG"],
    existingPhysicalSkus: ["KCN-BIG"],
    requestedOfferSkus: ["OFR-KCN-BIG"],
    existingOfferSkus: ["OFR-KCN-BIG"],
  }), true);
  assert.equal(cachedProvisioningStillPresent({
    phase: "mapping",
    requestedPhysicalSkus: ["KCN-BIG"],
    existingPhysicalSkus: ["KCN-BIG"],
    requestedOfferSkus: ["OFR-KCN-BIG"],
    existingOfferSkus: [],
  }), false);
});

const jadeOffer = {
  itemName: "JADE LENS Kacamata Baca Anti Radiasi - HITAM - +2.00 - REGULER",
  offerSku: "OFR-KCM-JADL-HITAM-2-00-REGULER-1IDV0N6",
  reportingParentSku: "KCM-JADL",
  components: [
    { sku: "KCM-JADL-HITAM+2.00", qtyPerOrder: 1, isPrimary: true },
    { sku: "KCM-KKT-HITAM", qtyPerOrder: 1, isPrimary: false },
  ],
};

test("mapping V2 boleh ganti nama item jika offerSku dan komposisi sama", () => {
  assert.equal(storedMappingCompatibility({
    offerSku: jadeOffer.offerSku,
    itemName: "JADE LENS Kacamata Baca Anti Radiasi - HITAM / +2.00 / REGULER",
    reportingParentSku: "KCM-JADL",
    qtyPerOrder: 1,
    isPrimary: true,
    sku: "KCM-JADL-HITAM+2.00",
  }, jadeOffer), "rename-same-offer");
  assert.equal(storedMappingCompatibility({
    offerSku: jadeOffer.offerSku,
    itemName: jadeOffer.itemName,
    reportingParentSku: "KCM-JADL",
    qtyPerOrder: 1,
    isPrimary: true,
    sku: "KCM-JADL-HITAM+2.00",
  }, jadeOffer), "exact");
});

test("mapping legacy hyphen DORIA tetap bisa di-upgrade, konflik qty tetap ditolak", () => {
  assert.equal(storedMappingCompatibility({
    offerSku: null,
    itemName: jadeOffer.itemName,
    reportingParentSku: null,
    qtyPerOrder: 1,
    isPrimary: false,
    sku: "KCM-JADL-HITAM+2.00",
  }, jadeOffer), "upgrade-legacy");
  assert.equal(storedMappingCompatibility({
    offerSku: jadeOffer.offerSku,
    itemName: "JADE LENS Kacamata Baca Anti Radiasi - HITAM / +2.00 / REGULER",
    reportingParentSku: "KCM-JADL",
    qtyPerOrder: 2,
    isPrimary: true,
    sku: "KCM-JADL-HITAM+2.00",
  }, jadeOffer), "conflict");
});

test("rename memilih baris offerSku, lalu boleh hapus legacy hyphen yang tabrakan", () => {
  const offerSkuRow = {
    id: "v2",
    offerSku: jadeOffer.offerSku,
    itemName: "JADE LENS Kacamata Baca Anti Radiasi - HITAM / +2.00 / REGULER",
  };
  const legacyHyphen = {
    id: "legacy",
    offerSku: null,
    itemName: jadeOffer.itemName,
  };
  assert.equal(
    preferMappingForComponent([legacyHyphen, offerSkuRow], jadeOffer)?.id,
    "v2",
  );
  assert.equal(collidingItemNameCanBeReplaced(legacyHyphen, "v2"), true);
  assert.equal(collidingItemNameCanBeReplaced({
    id: "other-v2",
    offerSku: "OFR-OTHER",
  }, "v2"), false);
});

test("route inspect memakai compatibility rename-same-offer", async () => {
  const source = await routeSource;
  assert.match(source, /storedMappingCompatibility/);
  assert.match(source, /preferMappingForComponent/);
  assert.match(source, /collidingItemNameCanBeReplaced/);
});

test("POST memeriksa rak sebelum mengembalikan nota SUCCEEDED", async () => {
  const source = await routeSource;
  assert.match(
    source,
    /const inspection = await inspectProvisioning\(input\)[\s\S]*previous\?\.status === "SUCCEEDED"[\s\S]*cachedProvisioningStillPresent/,
  );
  assert.match(
    source,
    /previous\.status === "FAILED" \|\| previous\.status === "SUCCEEDED"[\s\S]*status: "PROCESSING"/,
  );
});

import { createHash } from "node:crypto";
import { z } from "zod";

const skuSchema = z.string().trim().min(2).max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9()+._-]*$/, "Format SKU tidak valid");

const physicalProductSchema = z.object({
  sku: skuSchema,
  parentSku: skuSchema,
  name: z.string().trim().min(2).max(200),
  category: z.string().trim().max(100).optional().default(""),
  description: z.string().trim().max(2_000).optional().default(""),
  unit: z.string().trim().min(1).max(30).optional().default("pcs"),
  imageUrl: z.string().url().optional().or(z.literal("")).default(""),
  initialHpp: z.coerce.number().finite().min(0),
  leadTimeDays: z.coerce.number().int().min(0).max(365).optional().default(5),
  safetyStock: z.coerce.number().int().min(0).optional().default(0),
});

const offerSchema = z.object({
  itemName: z.string().trim().min(2).max(300),
  offerSku: skuSchema,
  reportingParentSku: skuSchema,
  components: z.array(z.object({
    sku: skuSchema,
    qtyPerOrder: z.coerce.number().int().min(1).max(1_000),
    isPrimary: z.boolean().optional().default(false),
  })).min(1).max(30),
});

const requestSchema = z.object({
  phase: z.enum(["physical", "mapping", "full"]).optional().default("full"),
  validateOnly: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().min(8).max(200),
  sourceProductId: z.string().trim().min(1).max(200),
  sourceTestId: z.string().trim().min(1).max(200),
  physicalProducts: z.array(physicalProductSchema).min(1).max(100),
  offers: z.array(offerSchema).max(100).optional().default([]),
});

const deletionRequestSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(200),
  sourceProductId: z.string().trim().min(1).max(200),
  sourceTestId: z.string().trim().min(1).max(200),
  physicalSkus: z.array(skuSchema).min(1).max(100),
  offerSkus: z.array(skuSchema).max(100).optional().default([]),
});

export type JdmProvisioningRequest = z.infer<typeof requestSchema>;
export type JdmProductDeletionRequest = z.infer<typeof deletionRequestSchema>;

function upper(value: string) {
  return value.trim().toUpperCase();
}

function unique(values: string[]) {
  return new Set(values).size === values.length;
}

export function normalizeJdmProvisioningBody(value: unknown): JdmProvisioningRequest {
  const parsed = requestSchema.parse(value);
  const physicalProducts = parsed.physicalProducts.map((product) => ({
    ...product,
    sku: upper(product.sku),
    parentSku: upper(product.parentSku),
  })).sort((left, right) => left.sku.localeCompare(right.sku));
  const offers = parsed.offers.map((offer) => ({
    ...offer,
    offerSku: upper(offer.offerSku),
    reportingParentSku: upper(offer.reportingParentSku),
    components: offer.components.map((component) => ({
      ...component,
      sku: upper(component.sku),
    })).sort((left, right) => left.sku.localeCompare(right.sku)),
  })).sort((left, right) => left.offerSku.localeCompare(right.offerSku));

  const physicalSkus = physicalProducts.map((product) => product.sku);
  if (!unique(physicalSkus)) throw new Error("SKU produk fisik tidak boleh duplikat");
  const parentSkus = [...new Set(physicalProducts.map((product) => product.parentSku))];
  if (parentSkus.length !== 1) {
    throw new Error("Satu provisioning hanya boleh memuat satu parent SKU reporting");
  }
  for (const product of physicalProducts) {
    if (product.sku !== product.parentSku && !product.sku.startsWith(`${product.parentSku}-`)) {
      throw new Error(`SKU fisik ${product.sku} harus diawali parent SKU ${product.parentSku}`);
    }
  }

  if (parsed.phase === "physical" && offers.length > 0) {
    throw new Error("Fase physical tidak menerima mapping offer");
  }
  if (["mapping", "full"].includes(parsed.phase) && offers.length < 1) {
    throw new Error(`Fase ${parsed.phase} wajib memuat minimal satu offer`);
  }

  const offerSkus = offers.map((offer) => offer.offerSku);
  if (!unique(offerSkus)) throw new Error("SKU offer Scalev tidak boleh duplikat");
  if (!unique(offers.map((offer) => offer.itemName.toLowerCase()))) {
    throw new Error("Nama item Scalev tidak boleh duplikat dalam satu provisioning");
  }
  if (offerSkus.some((sku) => physicalSkus.includes(sku))) {
    throw new Error("SKU offer Scalev harus berbeda dari SKU produk fisik StockPilot");
  }
  for (const offer of offers) {
    if (offer.reportingParentSku !== parentSkus[0]) {
      throw new Error(`Parent reporting offer ${offer.offerSku} tidak cocok dengan produk utama`);
    }
    const componentSkus = offer.components.map((component) => component.sku);
    if (!unique(componentSkus)) {
      throw new Error(`Komponen offer ${offer.offerSku} tidak boleh memuat SKU yang sama dua kali`);
    }
    const primary = offer.components.filter((component) => component.isPrimary);
    if (primary.length !== 1) {
      throw new Error(`Offer ${offer.offerSku} wajib memiliki tepat satu komponen utama`);
    }
    if (!physicalSkus.includes(primary[0].sku)) {
      throw new Error(`Komponen utama offer ${offer.offerSku} harus berasal dari produk yang diprovision`);
    }
  }
  if (parsed.phase !== "physical") {
    for (const sku of physicalSkus) {
      if (!offers.some((offer) => offer.components.some((component) =>
        component.isPrimary && component.sku === sku,
      ))) {
        throw new Error(`SKU fisik ${sku} belum menjadi komponen utama pada offer mana pun`);
      }
    }
  }

  return {
    ...parsed,
    physicalProducts,
    offers,
  };
}

export function jdmProvisioningPayloadHash(input: JdmProvisioningRequest) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export function normalizeJdmProductDeletionBody(value: unknown): JdmProductDeletionRequest {
  const parsed = deletionRequestSchema.parse(value);
  const physicalSkus = parsed.physicalSkus.map(upper).sort();
  const offerSkus = parsed.offerSkus.map(upper).sort();
  if (!unique(physicalSkus)) throw new Error("SKU produk fisik tidak boleh duplikat");
  if (!unique(offerSkus)) throw new Error("SKU offer Scalev tidak boleh duplikat");
  if (physicalSkus.some((sku) => offerSkus.includes(sku))) {
    throw new Error("SKU offer Scalev harus berbeda dari SKU produk fisik StockPilot");
  }
  return { ...parsed, physicalSkus, offerSkus };
}

export function jdmProductDeletionPayloadHash(input: JdmProductDeletionRequest) {
  return createHash("sha256").update(JSON.stringify({ operation: "delete", ...input })).digest("hex");
}

export function stockpilotJdmWriteMode() {
  return process.env.STOCKPILOT_JDM_WRITE_MODE === "live" ? "live" : "dry-run";
}

function upperSku(value: string) {
  return value.trim().toUpperCase();
}

export type StoredScalevMapping = {
  offerSku: string | null;
  itemName: string;
  reportingParentSku: string | null;
  qtyPerOrder: number;
  isPrimary: boolean;
  sku: string;
};

export type StoredMappingCompatibility =
  | "exact"
  | "rename-same-offer"
  | "upgrade-legacy"
  | "conflict";

export function storedMappingCompatibility(
  mapping: StoredScalevMapping,
  offer: JdmProvisioningRequest["offers"][number],
): StoredMappingCompatibility {
  const sku = mapping.sku.trim().toUpperCase();
  const component = offer.components.find((row) => row.sku === sku);
  if (!component) return "conflict";

  const sameOfferSku = mapping.offerSku != null
    && mapping.offerSku.toUpperCase() === offer.offerSku;
  const sameShape = (mapping.reportingParentSku ?? "").toUpperCase() === offer.reportingParentSku
    && mapping.qtyPerOrder === component.qtyPerOrder
    && mapping.isPrimary === component.isPrimary;

  if (sameOfferSku && sameShape) {
    return mapping.itemName === offer.itemName ? "exact" : "rename-same-offer";
  }
  if (mapping.offerSku == null && mapping.itemName === offer.itemName) {
    return "upgrade-legacy";
  }
  return "conflict";
}

export function preferMappingForComponent<T extends { offerSku: string | null; itemName: string }>(
  mappings: readonly T[],
  offer: { offerSku: string; itemName: string },
): T | undefined {
  return mappings.find((row) => row.offerSku === offer.offerSku)
    ?? mappings.find((row) => row.itemName === offer.itemName);
}

export function collidingItemNameCanBeReplaced(colliding: {
  id: string;
  offerSku: string | null;
}, updatingId: string) {
  if (colliding.id === updatingId) return false;
  return colliding.offerSku == null;
}

export function cachedProvisioningStillPresent(input: {
  phase: JdmProvisioningRequest["phase"];
  requestedPhysicalSkus: readonly string[];
  existingPhysicalSkus: readonly string[];
  requestedOfferSkus?: readonly string[];
  existingOfferSkus?: readonly string[];
}): boolean {
  const existingPhysical = new Set(input.existingPhysicalSkus.map(upperSku).filter(Boolean));
  if (
    input.requestedPhysicalSkus.length === 0
    || !input.requestedPhysicalSkus.every((sku) => existingPhysical.has(upperSku(sku)))
  ) {
    return false;
  }
  if (input.phase === "physical") return true;
  const existingOffers = new Set((input.existingOfferSkus ?? []).map(upperSku).filter(Boolean));
  const requestedOffers = input.requestedOfferSkus ?? [];
  return requestedOffers.length > 0
    && requestedOffers.every((sku) => existingOffers.has(upperSku(sku)));
}

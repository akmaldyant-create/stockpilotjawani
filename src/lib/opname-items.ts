import { Prisma } from "@prisma/client";

export type ParsedOpnameItem = {
  id: string;
  physicalQty: number | null;
};

export class OpnameItemsInputError extends Error {}

export function parseOpnameItems(
  value: unknown,
  options: { requirePhysicalQty?: boolean } = {}
): ParsedOpnameItem[] {
  if (!Array.isArray(value)) {
    throw new OpnameItemsInputError("items wajib berupa array");
  }

  const seen = new Set<string>();
  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object") {
      throw new OpnameItemsInputError(`Item ke-${index + 1} tidak valid`);
    }

    const item = raw as { id?: unknown; physicalQty?: unknown };
    if (typeof item.id !== "string" || item.id.trim() === "") {
      throw new OpnameItemsInputError(`ID item ke-${index + 1} tidak valid`);
    }
    if (seen.has(item.id)) {
      throw new OpnameItemsInputError(`Item ${item.id} dikirim lebih dari sekali`);
    }
    seen.add(item.id);

    let physicalQty: number | null = null;
    if (item.physicalQty !== null && item.physicalQty !== "" && item.physicalQty !== undefined) {
      physicalQty = typeof item.physicalQty === "number"
        ? item.physicalQty
        : Number(item.physicalQty);
      if (!Number.isInteger(physicalQty) || physicalQty < 0) {
        throw new OpnameItemsInputError(`Stok fisik item ke-${index + 1} harus bilangan bulat minimal 0`);
      }
    }

    if (options.requirePhysicalQty && physicalQty === null) {
      throw new OpnameItemsInputError(`Stok fisik item ke-${index + 1} belum diisi`);
    }

    return { id: item.id, physicalQty };
  });
}

export function hasExactItemSet(items: ParsedOpnameItem[], expectedIds: string[]): boolean {
  if (items.length !== expectedIds.length) return false;
  const received = new Set(items.map((item) => item.id));
  return expectedIds.every((id) => received.has(id));
}

export function calculateOpnameCorrection(
  systemQty: number,
  previousDifference: number | null,
  physicalQty: number
) {
  const difference = physicalQty - systemQty;
  return {
    difference,
    // Null berarti item dulu tidak pernah disesuaikan, jadi efek lamanya adalah 0.
    inventoryDelta: difference - (previousDifference ?? 0),
  };
}

export function buildBulkOpnameItemUpdate(
  opnameId: string,
  items: ParsedOpnameItem[],
  options: { onlyWhileDraft?: boolean } = {}
): Prisma.Sql {
  if (items.length === 0) {
    throw new OpnameItemsInputError("Tidak ada item yang dikirim");
  }

  const values = Prisma.join(
    items.map((item) => Prisma.sql`(${item.id}, CAST(${item.physicalQty} AS INTEGER))`)
  );
  const statusGuard = options.onlyWhileDraft
    ? Prisma.sql`
      AND EXISTS (
        SELECT 1
        FROM "StockOpname" AS so
        WHERE so."id" = target."opnameId" AND so."status" = 'DRAFT'
      )`
    : Prisma.empty;

  return Prisma.sql`
    UPDATE "StockOpnameItem" AS target
    SET
      "physicalQty" = incoming."physicalQty",
      "difference" = CASE
        WHEN incoming."physicalQty" IS NULL THEN NULL
        ELSE incoming."physicalQty" - target."systemQty"
      END
    FROM (VALUES ${values}) AS incoming("id", "physicalQty")
    WHERE target."id" = incoming."id"
      AND target."opnameId" = ${opnameId}
      ${statusGuard}
  `;
}

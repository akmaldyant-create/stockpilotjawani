import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { AccessSession } from "@/lib/access";
import { InsufficientStockError } from "@/lib/stock-mutation";
import {
  lookupShopeeKilatReturn,
  type ShopeeKilatReturnLookupDb,
} from "@/lib/shopee-kilat-return-lookup";
import { settleShopeeKilatSold, type SettleKilatDb } from "./settle-sold";

const OWNER_ACCESS: AccessSession = {
  userId: "u-owner",
  userName: "Owner",
  role: "OWNER",
  roleKey: "OWNER",
  permissions: ["packing.scan", "warehouse.all"],
  warehouseScoped: false,
  isActive: true,
  warehouseId: null,
  allowedFeatures: [],
};

const BOGOR_STAFF_ACCESS: AccessSession = {
  userId: "u-bogor",
  userName: "Staff Bogor",
  role: "WAREHOUSE_STAFF",
  roleKey: "WAREHOUSE_STAFF",
  permissions: ["packing.scan"],
  warehouseScoped: true,
  isActive: true,
  warehouseId: "wh-bogor",
  allowedFeatures: [],
};

const DEPOK_STAFF_ACCESS: AccessSession = {
  userId: "u-depok",
  userName: "Staff Depok",
  role: "WAREHOUSE_STAFF",
  roleKey: "WAREHOUSE_STAFF",
  permissions: ["packing.scan"],
  warehouseScoped: true,
  isActive: true,
  warehouseId: "wh-depok",
  allowedFeatures: [],
};

test("settleShopeeKilatSold memotong stok Shopee Kilat + catat StockMutation dan idempotent saat re-upload", async () => {
  let parcelStatus = "IN_CONSIGNMENT";
  let decrementedWh: string | null = null;
  let mutatedOutQty = 0;

  const mockTx = {
    warehouse: {
      findUnique: async () => ({ name: "Shopee Kilat" }),
    },
    shopeeKilatParcel: {
      updateMany: async ({ where }: { where: { status: string } }) => {
        if (parcelStatus !== where.status) return { count: 0 };
        parcelStatus = "SOLD";
        return { count: 1 };
      },
    },
    inventory: {
      updateMany: async ({ where }: { where: { warehouseId: string } }) => {
        decrementedWh = where.warehouseId;
        return { count: 1 };
      },
    },
    stockMutation: {
      upsert: async ({ create }: { create: { outQty: number } }) => {
        mutatedOutQty += create.outQty;
      },
    },
  } as unknown as Prisma.TransactionClient;

  const mockDb: SettleKilatDb = {
    $transaction: async (fn) => fn(mockTx),
  };

  const entry = {
    parcelId: "p-1",
    resi: "SPXID06487310405B",
    virtualWarehouseId: "wh_shopee_kilat",
    soldDate: new Date("2026-11-04"),
    shopeeOrderNo: "261104ORD1",
    items: [{ productId: "prod-1", quantity: 1 }],
  };

  const first = await settleShopeeKilatSold([entry], { db: mockDb });
  assert.equal(first.settled, 1);
  assert.equal(first.alreadySold, 0);
  assert.equal(first.shortStockResis.length, 0);
  assert.equal(decrementedWh, "wh_shopee_kilat");
  assert.equal(mutatedOutQty, 1);

  const second = await settleShopeeKilatSold([entry], { db: mockDb });
  assert.equal(second.settled, 0);
  assert.equal(second.alreadySold, 1);
  assert.equal(mutatedOutQty, 1);
});

test("settleShopeeKilatSold menangkap stok virtual kurang tanpa menjatuhkan resi lain", async () => {
  const mockTx = {
    warehouse: { findUnique: async () => ({ name: "Shopee Kilat" }) },
    shopeeKilatParcel: {
      updateMany: async () => ({ count: 1 }),
    },
    inventory: {
      updateMany: async () => ({ count: 0 }),
    },
    stockMutation: { upsert: async () => undefined },
  } as unknown as Prisma.TransactionClient;

  const mockDb: SettleKilatDb = {
    $transaction: async (fn) => fn(mockTx),
  };

  const res = await settleShopeeKilatSold(
    [
      {
        parcelId: "p-short",
        resi: "SPXID00000000001A",
        virtualWarehouseId: "wh_shopee_kilat",
        soldDate: new Date("2026-11-04"),
        shopeeOrderNo: null,
        items: [{ productId: "prod-1", quantity: 1 }],
      },
    ],
    { db: mockDb },
  );

  assert.equal(res.settled, 0);
  assert.deepEqual(res.shortStockResis, ["SPXID00000000001A"]);
  assert.ok(InsufficientStockError);
});

test("lookupShopeeKilatReturn mengarahkan IN_CONSIGNMENT dan SOLD selalu ke Depok dengan gate akses gudang", async () => {
  function makeDb(status: string): ShopeeKilatReturnLookupDb {
    return {
      shopeeKilatParcel: {
        findUnique: async () => ({
          id: "p-1",
          resi: "SPXID06487310405B",
          status,
          fromWarehouseId: "wh-kediri",
          items: [
            {
              productId: "prod-1",
              quantity: 1,
              product: { sku: "KCM-VSL", name: "Grey Vision Lens" },
            },
          ],
        }),
      },
      warehouse: {
        findFirst: async () => ({ id: "wh-depok", name: "Depok" }),
        findMany: async () => [{ id: "wh-depok", name: "Depok" }],
      },
    };
  }

  const unsold = await lookupShopeeKilatReturn("SPXID06487310405B", OWNER_ACCESS, makeDb("IN_CONSIGNMENT"));
  assert.equal(unsold?.status, 200);
  assert.equal(unsold?.body.source, "shopee_kilat_unsold");
  assert.equal(unsold?.body.warehouseId, "wh-depok");

  const rts = await lookupShopeeKilatReturn("SPXID06487310405B", DEPOK_STAFF_ACCESS, makeDb("SOLD"));
  assert.equal(rts?.status, 200);
  assert.equal(rts?.body.source, "shopee_kilat_rts");
  assert.equal(rts?.body.warehouseId, "wh-depok");

  // Staff gudang lain (Bogor) tidak boleh memindai retur yang ditujukan ke Depok
  const denied = await lookupShopeeKilatReturn("SPXID06487310405B", BOGOR_STAFF_ACCESS, makeDb("IN_CONSIGNMENT"));
  assert.equal(denied?.status, 404);

  const notSent = await lookupShopeeKilatReturn("SPXID06487310405B", OWNER_ACCESS, makeDb("PENDING_SEND"));
  assert.equal(notSent?.status, 409);

  const alreadyReturned = await lookupShopeeKilatReturn("SPXID06487310405B", OWNER_ACCESS, makeDb("RETURNED_UNSOLD"));
  assert.equal(alreadyReturned?.status, 409);
});

test("lookupShopeeKilatReturn aman mengembalikan null bila tabel ShopeeKilatParcel belum dibuat (P2021)", async () => {
  const missingTableDb: ShopeeKilatReturnLookupDb = {
    shopeeKilatParcel: {
      findUnique: async () => {
        const err = new Error("The table `public.ShopeeKilatParcel` does not exist in the current database.");
        (err as { code?: string }).code = "P2021";
        throw err;
      },
    },
    warehouse: {
      findMany: async () => [],
    },
  };

  const res = await lookupShopeeKilatReturn("SPXID06487310405B", OWNER_ACCESS, missingTableDb);
  assert.equal(res, null);
});

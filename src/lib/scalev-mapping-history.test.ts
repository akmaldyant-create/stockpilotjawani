import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { handleScalevMappingPost } from "../app/api/scalev-mapping/route";
import type { RoleGuardResult } from "./route-auth";

const mockOpsAuth = async (): Promise<RoleGuardResult> => ({
  access: {
    userId: "u-test",
    role: "OPS_ADMIN",
    warehouseId: null,
    allowedFeatures: [],
    isActive: true,
  },
});
import { prisma } from "./prisma";
import {
  historyFieldsForSave,
  payloadForScalevHistoryChoice,
  shouldAskScalevHistory,
} from "./scalev-mapping-history";

const OPTIONS = [
  {
    name: "hanya pesanan baru",
    choice: "new-only" as const,
    fromDate: "",
    applyToHistory: false,
    applyFrom: null,
  },
  {
    name: "koreksi semua pesanan lama",
    choice: "all-history" as const,
    fromDate: "",
    applyToHistory: true,
    applyFrom: null,
  },
  {
    name: "koreksi mulai tanggal",
    choice: "from-date" as const,
    fromDate: "2026-03-15",
    applyToHistory: true,
    applyFrom: "2026-03-15",
  },
];

test("item baru tidak ditanya, perubahan mapping ditanya", () => {
  assert.equal(shouldAskScalevHistory({
    channel: "scalev",
    itemName: "Lensa Baru",
    replacedItemNames: [],
    existingItemNames: ["Lensa Lama"],
  }), false);
  assert.equal(shouldAskScalevHistory({
    channel: "scalev",
    itemName: "Lensa Lama",
    replacedItemNames: [],
    existingItemNames: ["Lensa Lama"],
  }), true);
  assert.equal(shouldAskScalevHistory({
    channel: "mengantar",
    itemName: "Lensa Lama",
    replacedItemNames: ["Lensa Lama"],
    existingItemNames: [],
  }), true);
  assert.equal(shouldAskScalevHistory({
    channel: "shopee",
    itemName: "Lensa Lama",
    replacedItemNames: ["Lensa Lama"],
    existingItemNames: ["Lensa Lama"],
  }), false);
});

test("tambah SKU tidak menimpa koreksi lama kecuali dipilih eksplisit", () => {
  const kept = historyFieldsForSave("append", "new-only", "");
  assert.equal(kept.ok, true);
  if (kept.ok) assert.equal(kept.fields, undefined);

  const all = historyFieldsForSave("append", "all-history", "");
  assert.deepEqual(all, { ok: true, fields: { applyToHistory: true, applyFrom: null } });

  const fromDate = historyFieldsForSave("append", "from-date", "2026-03-15");
  assert.deepEqual(fromDate, { ok: true, fields: { applyToHistory: true, applyFrom: "2026-03-15" } });

  const replaced = historyFieldsForSave("replace", "new-only", "");
  assert.deepEqual(replaced, { ok: true, fields: { applyToHistory: false, applyFrom: null } });
});

test("menyimpan mapping dengan tiga pilihan koreksi riwayat", { concurrency: false }, async () => {
  const calls: Array<{ op: string; args: { create?: Record<string, unknown>; update?: Record<string, unknown>; where?: unknown; data?: Record<string, unknown> } }> = [];
  const model = prisma.scalevMapping as unknown as {
    upsert: (args: { create: Record<string, unknown>; update: Record<string, unknown> }) => Promise<unknown>;
    findMany: () => Promise<unknown[]>;
    updateMany: (args: { where: unknown; data: Record<string, unknown> }) => Promise<unknown>;
  };
  const original = {
    upsert: model.upsert,
    findMany: model.findMany,
    updateMany: model.updateMany,
  };
  model.findMany = async () => [];
  model.upsert = async (args) => {
    calls.push({ op: "upsert", args });
    return {
      id: "map-1",
      ...args.create,
      product: { sku: "KCM-BXO", name: "Bexo" },
    };
  };
  model.updateMany = async (args) => {
    calls.push({ op: "updateMany", args });
    return { count: 1 };
  };

  try {
    for (const shape of ["bulk", "single"] as const) {
      for (const option of OPTIONS) {
        calls.length = 0;
        const payload = payloadForScalevHistoryChoice(option.choice, option.fromDate);
        assert.equal(payload.ok, true);
        if (!payload.ok) continue;
        const row = {
          itemName: "Bexo Lens",
          productId: "prod-1",
          qtyPerOrder: 1,
          applyToHistory: payload.applyToHistory,
          applyFrom: payload.applyFrom,
        };
        const body = shape === "bulk" ? { mappings: [row] } : row;
        const response = await handleScalevMappingPost(new NextRequest("https://stockpilot.test/api/scalev-mapping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }), { requireAuth: mockOpsAuth });
        assert.equal(response.status, 200, `${shape} ${option.name}`);
        const upsert = calls.find((call) => call.op === "upsert");
        const updateMany = calls.find((call) => call.op === "updateMany");
        assert.ok(upsert, `${shape} ${option.name} menulis baris`);
        assert.equal(upsert.args.create?.applyToHistory, option.applyToHistory);
        assert.equal(upsert.args.update?.applyToHistory, option.applyToHistory);
        const expectedDate = option.applyFrom ? new Date(`${option.applyFrom}T00:00:00.000Z`) : null;
        assert.deepEqual(upsert.args.create?.applyFrom ?? null, expectedDate);
        assert.deepEqual(upsert.args.update?.applyFrom ?? null, expectedDate);
        assert.ok(updateMany, `${shape} ${option.name} menyimpan flag ke seluruh item`);
        assert.deepEqual(updateMany.args.where, { itemName: "Bexo Lens" });
        assert.equal(updateMany.args.data?.applyToHistory, option.applyToHistory);
        assert.deepEqual(updateMany.args.data?.applyFrom ?? null, expectedDate);
      }
    }
  } finally {
    model.upsert = original.upsert;
    model.findMany = original.findMany;
    model.updateMany = original.updateMany;
  }
});

test("upsert tanpa pilihan riwayat tidak menimpa flag yang sudah ada", { concurrency: false }, async () => {
  const calls: Array<{ create: Record<string, unknown>; update: Record<string, unknown> }> = [];
  const model = prisma.scalevMapping as unknown as {
    upsert: (args: { create: Record<string, unknown>; update: Record<string, unknown> }) => Promise<unknown>;
    findMany: () => Promise<unknown[]>;
    updateMany: (args: unknown) => Promise<unknown>;
  };
  const original = {
    upsert: model.upsert,
    findMany: model.findMany,
    updateMany: model.updateMany,
  };
  let updateManyCalls = 0;
  model.findMany = async () => [];
  model.upsert = async (args) => {
    calls.push(args);
    return { id: "map-1", ...args.create, product: { sku: "KCM-BXO", name: "Bexo" } };
  };
  model.updateMany = async () => {
    updateManyCalls += 1;
    return { count: 0 };
  };

  try {
    const response = await handleScalevMappingPost(new NextRequest("https://stockpilot.test/api/scalev-mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mappings: [{ itemName: "Bexo Lens", productId: "prod-1", qtyPerOrder: 2 }],
      }),
    }), { requireAuth: mockOpsAuth });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal("applyToHistory" in calls[0].create, false);
    assert.equal("applyToHistory" in calls[0].update, false);
    assert.equal("applyFrom" in calls[0].create, false);
    assert.equal("applyFrom" in calls[0].update, false);
    assert.equal(updateManyCalls, 0);
  } finally {
    model.upsert = original.upsert;
    model.findMany = original.findMany;
    model.updateMany = original.updateMany;
  }
});

test("tanggal koreksi yang tidak valid ditolak sebelum menulis", { concurrency: false }, async () => {
  const model = prisma.scalevMapping as unknown as {
    upsert: () => Promise<unknown>;
    findMany: () => Promise<unknown[]>;
    updateMany: () => Promise<unknown>;
  };
  const originalUpsert = model.upsert;
  let writes = 0;
  model.upsert = async () => {
    writes += 1;
    return {};
  };

  try {
    const response = await handleScalevMappingPost(new NextRequest("https://stockpilot.test/api/scalev-mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        itemName: "Bexo Lens",
        productId: "prod-1",
        applyToHistory: true,
        applyFrom: "2026-02-30",
      }),
    }), { requireAuth: mockOpsAuth });
    assert.equal(response.status, 400);
    assert.equal(writes, 0);
  } finally {
    model.upsert = originalUpsert;
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { markInputMengantarAllocationPacked } from "./input-mengantar-cycle";
import { InputMengantarActionError } from "./input-mengantar-mutations";
import { reconcileUncertainOrder } from "./input-mengantar-reconcile";

test("markInputMengantarAllocationPacked menutup alokasi PACKED dan menyinkronkan order send_uncertain/sending ke sent", async () => {
  const allocCalls: unknown[] = [];
  const orderCalls: unknown[] = [];
  const db = {
    inputMengantarAllocation: {
      async updateMany(args: unknown) {
        allocCalls.push(args);
        return { count: 1 };
      },
    },
    inputMengantarOrder: {
      async updateMany(args: unknown) {
        orderCalls.push(args);
        return { count: 1 };
      },
    },
  } as unknown as PrismaClient;

  const packedAt = new Date("2026-12-03T06:00:00Z");
  const count = await markInputMengantarAllocationPacked(db, "RESI-001", packedAt);
  assert.equal(count, 1);
  assert.equal(allocCalls.length, 1);
  assert.deepEqual(orderCalls[0], {
    where: { resi: "RESI-001", bucket: { in: ["send_uncertain", "sending"] } },
    data: { bucket: "sent", sentAt: packedAt, sendError: null },
  });
});

test("reconcileUncertainOrder mark_sent memindahkan order ber-resi yang belum di-scan ke sent + AWAITING_PACKING", async () => {
  const orderUpdates: Array<{ where: unknown; data: Record<string, unknown> }> = [];
  const allocUpdates: Array<{ where: unknown; data: Record<string, unknown> }> = [];
  let refillCalled = false;

  const tx = {
    inputMengantarOrder: {
      async findUnique() {
        return {
          scalevOrderId: "sc-1",
          orderId: "ORD-1",
          bucket: "send_uncertain",
          resi: "RESI-777",
          sentAt: null,
          sendError: "Scalev gagal",
        };
      },
      async update(args: { where: unknown; data: Record<string, unknown> }) {
        orderUpdates.push(args);
        return {};
      },
    },
    outboundOrder: {
      async findFirst() {
        return null;
      },
    },
    inputMengantarAllocation: {
      async updateMany(args: { where: unknown; data: Record<string, unknown> }) {
        allocUpdates.push(args);
        return { count: 1 };
      },
    },
  };

  const res = await reconcileUncertainOrder(
    {} as PrismaClient,
    "sc-1",
    "mark_sent",
    {
      withCycleLock: async (_p, fn) => fn(tx as never),
      refillRun: async () => {
        refillCalled = true;
        return { runId: "r-1", considered: 0, promoted: [] };
      },
    },
  );

  assert.equal(res.bucket, "sent");
  assert.equal(orderUpdates[0].data.bucket, "sent");
  assert.equal(orderUpdates[0].data.sendError, null);
  assert.equal(allocUpdates[0].data.status, "AWAITING_PACKING");
  assert.equal(allocUpdates[0].data.resi, "RESI-777");
  assert.equal(refillCalled, false);
});

test("reconcileUncertainOrder release_failed melepas alokasi UNCERTAIN dan memanggil refillInputMengantarRun", async () => {
  const orderUpdates: Array<{ where: unknown; data: Record<string, unknown> }> = [];
  const allocUpdates: Array<{ where: unknown; data: Record<string, unknown> }> = [];
  let refillCalled = false;

  const tx = {
    inputMengantarOrder: {
      async findUnique() {
        return {
          scalevOrderId: "sc-2",
          orderId: "ORD-2",
          bucket: "send_uncertain",
          resi: null,
          sentAt: null,
          sendError: "Timeout",
        };
      },
      async update(args: { where: unknown; data: Record<string, unknown> }) {
        orderUpdates.push(args);
        return {};
      },
    },
    inputMengantarAllocation: {
      async updateMany(args: { where: unknown; data: Record<string, unknown> }) {
        allocUpdates.push(args);
        return { count: 1 };
      },
    },
  };

  const res = await reconcileUncertainOrder(
    {} as PrismaClient,
    "sc-2",
    "release_failed",
    {
      withCycleLock: async (_p, fn) => fn(tx as never),
      refillRun: async () => {
        refillCalled = true;
        return {
          runId: "r-1",
          considered: 1,
          promoted: [{ scalevOrderId: "sc-3", orderId: "ORD-3", bucket: "ready" }],
        };
      },
    },
  );

  assert.equal(res.bucket, "failed");
  assert.equal(res.promoted.length, 1);
  assert.equal(orderUpdates[0].data.bucket, "failed");
  assert.equal(orderUpdates[0].data.sendError, "Timeout [Dilepas manual]");
  assert.equal(allocUpdates[0].data.status, "RELEASED");
  assert.equal(allocUpdates[0].data.releaseReason, "reconciled_failed_manual");
  assert.equal(refillCalled, true);
});

test("reconcileUncertainOrder menolak order selain send_uncertain/sending", async () => {
  const tx = {
    inputMengantarOrder: {
      async findUnique() {
        return { scalevOrderId: "sc-9", orderId: "ORD-9", bucket: "sent" };
      },
    },
  };

  await assert.rejects(
    () =>
      reconcileUncertainOrder({} as PrismaClient, "sc-9", "release_failed", {
        withCycleLock: async (_p, fn) => fn(tx as never),
      }),
    (err: unknown) => err instanceof InputMengantarActionError && err.status === 400,
  );
});

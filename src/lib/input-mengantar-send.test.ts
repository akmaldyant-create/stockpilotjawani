import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { InputMengantarActionError } from "./input-mengantar-mutations";
import { sendInputMengantarOrders, type SendPorts } from "./input-mengantar-send";

function makeReadyOrder(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "row-1",
    scalevOrderId: "sc-1",
    orderId: "ORD-1",
    bucket: "ready",
    runId: "run-1",
    receiverName: "Budi",
    receiverPhone: "08123456789",
    address: "Jl. Mawar No. 1",
    province: "DKI Jakarta",
    city: "Jakarta Selatan",
    kecamatan: "Tebet",
    postalCode: "12810",
    notes: null,
    reviewedNotes: null,
    courier: "jne",
    courierService: "REG",
    origin: "KEDIRI",
    weight: 1000,
    quantity: 1,
    goodsDesc: "Produk A",
    lineItems: [{ name: "Produk A", qty: 1 }],
    storeId: null,
    codAmount: 100000,
    suggestedKodepos: null,
    validationNote: null,
    suggestedWarehouse: null,
    needsReviewReason: null,
    resi: null,
    destinationCode: null,
    sentAt: null,
    sendError: null,
    receiverScoreRate: 9,
    receiverScoreTotal: 5,
    receiverScoreRts: 0,
    receiverScoreUndelivered: 0,
    receiverScoreCheckedAt: new Date("2026-12-01T10:00:00Z"),
    paymentMethod: "cod",
    scalevHandlerId: "h-1",
    scalevHandlerName: "CS A",
    scalevHandlerEmail: "cs@example.com",
    mengantarAssigneeId: "m-1",
    confirmedAt: new Date("2026-12-01T09:00:00Z"),
    pulledAt: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  };
}

function baseMockPorts(opts: {
  orderUpdates?: Array<{ where: unknown; data: unknown }>;
  stillReadyOnClaim?: Array<{ scalevOrderId: string }>;
  batchCalls?: number;
  ensureSlotError?: Error;
} = {}): SendPorts {
  const row = makeReadyOrder();
  const orderUpdates = opts.orderUpdates ?? [];
  const stillReadyOnClaim = opts.stillReadyOnClaim ?? [{ scalevOrderId: "sc-1" }];

  const prismaMock = {
    inputMengantarOrder: {
      async findMany(args: { where?: { bucket?: string } }) {
        if (args.where?.bucket === "ready" && "scalevOrderId" in (args.where ?? {})) {
          // distinguish initial load vs claim check by select vs full row
          if ("select" in args) return stillReadyOnClaim;
          return [row];
        }
        return [row];
      },
      async updateMany(args: { where: unknown; data: unknown }) {
        orderUpdates.push({ where: args.where, data: args.data });
        return { count: 1 };
      },
      async update(args: { where: unknown; data: unknown }) {
        orderUpdates.push({ where: args.where, data: args.data });
        return row;
      },
    },
    inputMengantarAllocation: {
      async findMany() {
        return [{ scalevOrderId: "sc-1", status: "ALLOCATED" }];
      },
    },
    inputMengantarHandlerMapping: {
      async findMany() {
        return [{ scalevHandlerId: "h-1", mengantarAssigneeId: "m-1" }];
      },
    },
    inputMengantarRun: {
      async findFirst() {
        return { id: "run-1", status: "ACTIVE" };
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prismaMock),
  } as unknown as PrismaClient;

  return {
    prisma: prismaMock,
    withCycleLock: async (fn) => fn(prismaMock as never),
    getActiveInputMengantarRun: async () => ({ id: "run-1", status: "ACTIVE" } as never),
    closeActiveInputMengantarRun: async () => "run-1",
    validateKodeposBatch: async (_p, items) =>
      items.map(() => ({ valid: true, validCodes: ["12810"], suggestion: null, note: null })),
    listMengantarAssignees: async () => [{ _id: "m-1", name: "CS A", email: "cs@example.com" }],
    planMengantarPickup: () => ({
      apiDate: "12-03-2026",
      dateKey: "2026-12-03",
      time: "16:00",
      label: "Hari ini 16:00",
      nextDay: false,
    }),
    listPickupAddresses: async () => [{ _id: "pick-1", PICKUP_NAME: "HAVANA STORE (KEDIRI)" }],
    listPickupTimeSlots: async () => [],
    resolveReceiver: async () => ({
      autofillId: "af-1",
      destinationCode: "CGK10000",
      picked: { _id: "af-1", DESTINATION_CODE: "CGK10000", DISTRICT_NAME: "Tebet" },
    }),
    ensurePickupTimeSlot: async () => {
      if (opts.ensureSlotError) throw opts.ensureSlotError;
      return { _id: "slot-1", name: "16:00" } as never;
    },
    createBatchOrder: async () => {
      if (opts) opts.batchCalls = (opts.batchCalls ?? 0) + 1;
      return { success: true, batch_id: "b-1", data: [{ cnote_no: "RESI123", DESTINATION_CODE: "CGK" }] } as never;
    },
    changeScalevOrdersToShipped: async (ids) => new Set(ids),
    markAllocationAwaitingPacking: async () => {},
    markAllocationUncertain: async () => {},
  };
}

test("concurrent send claim returns 409 and never calls createBatchOrder", async () => {
  let batchCalls = 0;
  const ports = baseMockPorts({ stillReadyOnClaim: [] });
  ports.createBatchOrder = async () => {
    batchCalls++;
    return { success: true, data: [] } as never;
  };

  await assert.rejects(
    () =>
      sendInputMengantarOrders(
        { scalevOrderIds: ["sc-1"], dryRunRequested: false, sendEnabled: true },
        ports,
      ),
    (err: unknown) =>
      err instanceof InputMengantarActionError &&
      err.status === 409 &&
      err.message.includes("sedang diproses"),
  );
  assert.equal(batchCalls, 0);
});

test("dryRun validates payload without claiming rows as sending", async () => {
  const orderUpdates: Array<{ where: unknown; data: unknown }> = [];
  let batchCalls = 0;
  const ports = baseMockPorts({ orderUpdates });
  ports.createBatchOrder = async () => {
    batchCalls++;
    return { success: true, data: [] } as never;
  };

  const res = await sendInputMengantarOrders(
    { scalevOrderIds: ["sc-1"], dryRunRequested: true, sendEnabled: true },
    ports,
  );
  assert.equal(res.dryRun, true);
  assert.equal(res.sent, 1);
  assert.equal(orderUpdates.length, 0);
  assert.equal(batchCalls, 0);
});

test("pre-send ensurePickupTimeSlot failure reverts claimed rows back to ready", async () => {
  const orderUpdates: Array<{ where: unknown; data: unknown }> = [];
  const ports = baseMockPorts({
    orderUpdates,
    ensureSlotError: new Error("Mengantar slot error"),
  });

  const res = await sendInputMengantarOrders(
    { scalevOrderIds: ["sc-1"], dryRunRequested: false, sendEnabled: true },
    ports,
  );
  assert.equal(res.sent, 0);
  assert.equal(res.failed, 1);
  assert.equal(orderUpdates.length, 2);
  assert.deepEqual(orderUpdates[0].data, { bucket: "sending" });
  assert.deepEqual(orderUpdates[1].data, { bucket: "ready" });
});

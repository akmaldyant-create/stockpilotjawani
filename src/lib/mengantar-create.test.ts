import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreateBatchBody,
  buildMengantarPayment,
  MengantarError,
  normalizeMengantarPhone,
  type MengantarOrderPayload,
} from "./mengantar-create";
import { getStoredAssigneeIssue, resolveMengantarAssignee, suggestMengantarAssigneeId } from "./mengantar-assignee";

test("COD memakai total bayar sebagai field COD", () => {
  assert.deepEqual(buildMengantarPayment(true, 114_000), { COD: 114_000 });
});

test("non-COD memakai total bayar sebagai field goodsValue", () => {
  assert.deepEqual(buildMengantarPayment(false, 148_000), { goodsValue: 148_000 });
});

test("total bayar nol ditolak sebelum request dibuat", () => {
  assert.throws(() => buildMengantarPayment(false, 0), MengantarError);
});

test("nomor +62 dinormalisasi menjadi digit Public API", () => {
  assert.equal(normalizeMengantarPhone("+62 812-3456-7890"), "6281234567890");
  assert.throws(() => normalizeMengantarPhone("123"), MengantarError);
});

test("body create memakai JSON Public API dan address _id", () => {
  const orders: MengantarOrderPayload[] = [
    {
      customerName: "Penerima Uji",
      customerPhone: "6281234567890",
      customerAddress: "Alamat Uji",
      customerAddressDataId: "destination-id",
      assignee: "mengantar-user-id",
      goodsValue: 148_000,
      parcelContent: "Produk Uji",
      weight: 1,
      quantity: 1,
    },
  ];

  assert.deepEqual(
    buildCreateBatchBody({ courier: "JNE", pickupAddressId: "pickup-user-address-id", timeId: "time-id", orders }),
    {
      courier: "JNE",
      pickup: {
        type: "scheduledPickup",
        volume: "volumeMotor",
        address_id: "pickup-user-address-id",
        time_id: "time-id",
      },
      orders,
    },
  );
});

test("handler Scalev dipetakan ke assignee Mengantar lewat mapping ID permanen", () => {
  assert.deepEqual(
    resolveMengantarAssignee(
      { id: 10, fullname: "CS Shevy", email: "email-scalev@jawani.id" },
      [{ scalevHandlerId: "10", mengantarAssigneeId: "mengantar-shevy" }],
      [{ _id: "mengantar-shevy", name: "Nama Mengantar Berbeda", email: "email-mengantar@jawani.id" }],
    ),
    { assigneeId: "mengantar-shevy", issue: null },
  );
});

test("handler tanpa mapping Mengantar ditahan", () => {
  const missingHandler = resolveMengantarAssignee(null, [], []);
  assert.equal(missingHandler.assigneeId, null);
  assert.match(missingHandler.issue ?? "", /belum memiliki handler/i);

  const missingUser = resolveMengantarAssignee(
    { id: 20, fullname: "CS Baru", email: "baru@jawani.id" },
    [],
    [{ _id: "user-lain", email: "lain@jawani.id" }],
  );
  assert.equal(missingUser.assigneeId, null);
  assert.match(missingUser.issue ?? "", /belum dipetakan/i);
});

test("mapping yang mengarah ke user Mengantar nonaktif ditahan", () => {
  const result = resolveMengantarAssignee(
    { id: 10, fullname: "CS Shevy", email: "shevy@jawani.id" },
    [{ scalevHandlerId: "10", mengantarAssigneeId: "user-lama" }],
    [{ _id: "user-baru", email: "shevy@jawani.id" }],
  );
  assert.equal(result.assigneeId, null);
  assert.match(result.issue ?? "", /tidak tersedia/i);
});

test("nama hanya memberi saran jika kandidat unik dan belum dipakai", () => {
  const users = [
    { _id: "user-ara", name: "CS Ara" },
    { _id: "user-lia-1", name: "CS Lia" },
    { _id: "user-lia-2", name: "Lia" },
  ];
  assert.equal(suggestMengantarAssigneeId("cs ara", users), "user-ara");
  assert.equal(suggestMengantarAssigneeId("CS Lia", users), null);
  assert.equal(suggestMengantarAssigneeId("CS Ara", users, new Set(["user-ara"])), null);
});

test("gerbang kirim memverifikasi mapping tersimpan dan user Mengantar aktif", () => {
  const row = {
    scalevHandlerId: "scalev-shevy",
    scalevHandlerName: "CS Shevy",
    mengantarAssigneeId: "mengantar-shevy",
  };
  const mappingByScalevHandlerId = new Map([["scalev-shevy", "mengantar-shevy"]]);
  assert.equal(
    getStoredAssigneeIssue(row, {
      mappingByScalevHandlerId,
      activeAssigneeIds: new Set(["mengantar-shevy"]),
    }),
    null,
  );
  assert.match(
    getStoredAssigneeIssue(row, {
      mappingByScalevHandlerId: new Map(),
      activeAssigneeIds: new Set(["mengantar-shevy"]),
    }) ?? "",
    /belum dipetakan/i,
  );
  assert.match(
    getStoredAssigneeIssue(row, {
      mappingByScalevHandlerId,
      activeAssigneeIds: new Set(),
    }) ?? "",
    /tidak tersedia/i,
  );
});

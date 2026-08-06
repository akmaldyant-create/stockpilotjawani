import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreateBatchBody,
  buildMengantarPayment,
  MengantarError,
  normalizeMengantarPhone,
  type MengantarOrderPayload,
} from "./mengantar-create";
import { resolveMengantarAssignee } from "./mengantar-assignee";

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

test("handler Scalev dipetakan ke assignee Mengantar lewat email eksak", () => {
  assert.deepEqual(
    resolveMengantarAssignee(
      { id: 10, fullname: "CS Shevy", email: " Shevy@Jawani.ID " },
      [{ _id: "mengantar-shevy", name: "Shevy", email: "shevy@jawani.id" }],
    ),
    { assigneeId: "mengantar-shevy", issue: null },
  );
});

test("handler tanpa mapping Mengantar ditahan", () => {
  const missingHandler = resolveMengantarAssignee(null, []);
  assert.equal(missingHandler.assigneeId, null);
  assert.match(missingHandler.issue ?? "", /belum memiliki handler/i);

  const missingUser = resolveMengantarAssignee(
    { fullname: "CS Baru", email: "baru@jawani.id" },
    [{ _id: "user-lain", email: "lain@jawani.id" }],
  );
  assert.equal(missingUser.assigneeId, null);
  assert.match(missingUser.issue ?? "", /belum ditemukan/i);
});

test("email assignee Mengantar yang ganda tidak dipilih secara diam-diam", () => {
  const result = resolveMengantarAssignee(
    { fullname: "CS Shevy", email: "shevy@jawani.id" },
    [
      { _id: "user-1", email: "shevy@jawani.id" },
      { _id: "user-2", email: "SHEVY@JAWANI.ID" },
    ],
  );
  assert.equal(result.assigneeId, null);
  assert.match(result.issue ?? "", /terduplikasi/i);
});

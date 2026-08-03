import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreateBatchBody,
  buildMengantarPayment,
  MengantarError,
  normalizeMengantarPhone,
  type MengantarOrderPayload,
} from "./mengantar-create";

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

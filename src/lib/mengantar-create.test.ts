import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreateBatchBody,
  buildMengantarPayment,
  buildPickupTimeBody,
  findMatchingPickupTimeSlot,
  formatMengantarParcelContent,
  MengantarError,
  normalizeMengantarPhone,
  planMengantarPickup,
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

test("Isi Paket memakai qty per barang dari lineItems", () => {
  assert.equal(
    formatMengantarParcelContent([
      { name: "TOPI AGUSTUSAN Bordir - Topi Baseball Hitam", qty: 1 },
      { name: "TOPI AGUSTUSAN Bordir - Topi Baseball Merah", qty: 2 },
    ]),
    "TOPI AGUSTUSAN Bordir - Topi Baseball Hitam (1 Pcs), TOPI AGUSTUSAN Bordir - Topi Baseball Merah (2 Pcs)",
  );
});

test("satu barang qty 1 tetap menuliskan (1 Pcs)", () => {
  assert.equal(formatMengantarParcelContent([{ name: "Produk A", qty: 1 }]), "Produk A (1 Pcs)");
});

test("lineItems kosong memakai fallback goodsDesc", () => {
  assert.equal(formatMengantarParcelContent([], "Produk Lama"), "Produk Lama");
  assert.equal(formatMengantarParcelContent(null, "  "), "-");
  assert.equal(formatMengantarParcelContent(undefined, null), "-");
});

test("akhiran (N Pcs) lama diganti qty lineItems, tidak didobel", () => {
  assert.equal(
    formatMengantarParcelContent([{ name: "Produk A (1 Pcs)", qty: 2 }]),
    "Produk A (2 Pcs)",
  );
});

test("baris qty 0 atau nama kosong dilewati", () => {
  assert.equal(
    formatMengantarParcelContent([
      { name: "Produk A", qty: 0 },
      { name: "  ", qty: 2 },
      { name: "Produk B", qty: 3 },
    ]),
    "Produk B (3 Pcs)",
  );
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

test("pickup sebelum 14.30 WIB dijadwalkan hari ini pukul 16.00", () => {
  assert.deepEqual(planMengantarPickup(new Date("2026-08-06T07:29:00.000Z")), {
    apiDate: "08-06-2026",
    dateKey: "2026-08-06",
    time: "16:00",
    label: "06 Agu 2026, 16.00 WIB",
    nextDay: false,
  });
});

test("pickup sebelum cutoff tetap hari ini dan digeser agar berjarak minimal 90 menit", () => {
  assert.equal(planMengantarPickup(new Date("2026-08-06T08:00:00.000Z")).time, "17:00"); // 15.00 WIB
  assert.equal(planMengantarPickup(new Date("2026-08-06T08:59:00.000Z")).time, "18:00"); // 15.59 WIB
});

test("pickup mulai 16.00 WIB dijadwalkan besok pukul 16.00", () => {
  assert.deepEqual(planMengantarPickup(new Date("2026-08-06T09:00:00.000Z")), {
    apiDate: "08-07-2026",
    dateKey: "2026-08-07",
    time: "16:00",
    label: "07 Agu 2026, 16.00 WIB",
    nextDay: true,
  });
});

test("jadwal pickup melewati pergantian bulan dengan benar", () => {
  assert.deepEqual(planMengantarPickup(new Date("2026-08-31T09:00:00.000Z")), {
    apiDate: "09-01-2026",
    dateKey: "2026-09-01",
    time: "16:00",
    label: "01 Sep 2026, 16.00 WIB",
    nextDay: true,
  });
});

test("body POST time memakai alamat, tanggal mm-dd-yyyy, dan jam pilihan", () => {
  const schedule = planMengantarPickup(new Date("2026-08-06T09:00:00.000Z"));
  assert.deepEqual(buildPickupTimeBody("pickup-bogor", schedule), {
    address_id: "pickup-bogor",
    date: "08-07-2026",
    time: "16:00",
  });
});

test("slot pickup hanya dipakai ulang jika alamat, tanggal, dan jam cocok", () => {
  const schedule = planMengantarPickup(new Date("2026-08-06T09:00:00.000Z"));
  const slots = [
    { _id: "slot-bogor", date: "2026-08-07T00:00:00.000Z", time: "16:00", address: { _id: "pickup-bogor" } },
    { _id: "slot-kediri", date: "2026-08-07T00:00:00.000Z", time: "16:00", address: { _id: "pickup-kediri" } },
  ];
  assert.equal(findMatchingPickupTimeSlot(slots, schedule, "pickup-bogor")?._id, "slot-bogor");
  assert.equal(findMatchingPickupTimeSlot(slots, schedule, "pickup-depok"), null);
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

import test from "node:test";
import assert from "node:assert/strict";
import { computeMissingSalesDates, toWibDateString } from "./sales-health";

test("computeMissingSalesDates mengembalikan array kosong bila 14 hari terakhir lengkap", () => {
  const today = "2026-11-28";
  const present = [
    "2026-11-14",
    "2026-11-15",
    "2026-11-16",
    "2026-11-17",
    "2026-11-18",
    "2026-11-19",
    "2026-11-20",
    "2026-11-21",
    "2026-11-22",
    "2026-11-23",
    "2026-11-24",
    "2026-11-25",
    "2026-11-26",
    "2026-11-27",
  ];

  assert.deepEqual(computeMissingSalesDates(present, today, 14), []);
});

test("computeMissingSalesDates mengabaikan hari ini dan mengurutkan tanggal bolong dari terlama ke terbaru", () => {
  const today = "2026-11-28";
  const present = [
    "2026-11-14",
    "2026-11-16",
    "2026-11-17",
    "2026-11-18",
    "2026-11-19",
    "2026-11-20",
    "2026-11-21",
    "2026-11-22",
    "2026-11-23",
    "2026-11-24",
    "2026-11-25",
    "2026-11-27",
    "2026-11-28", // hari ini tidak dihitung
  ];

  assert.deepEqual(computeMissingSalesDates(present, today, 14), [
    "2026-11-15",
    "2026-11-26",
  ]);
});

test("toWibDateString mengonversi waktu UTC malam ke tanggal WIB berikutnya", () => {
  // 2026-11-27 18:00:00 UTC = 2026-11-28 01:00:00 WIB
  const utcLateNight = new Date("2026-11-27T18:00:00.000Z");
  assert.equal(toWibDateString(utcLateNight), "2026-11-28");
});

import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { nameVariants, pickBestMengantarAddress, suggestKodeposCandidates, validateKodeposBatch } from "./kodepos";

type KodeposRow = {
  cityKey: string;
  kecKey: string;
  kodepos: string;
  kecamatan: string;
  city: string;
};

function makePrismaKodeposMock(rows: KodeposRow[]): PrismaClient {
  return {
    kodeposRef: {
      async findMany(args: { where?: { kecKey?: { in?: string[] }; kodepos?: { in?: string[] } } }) {
        if (args.where?.kecKey?.in) {
          const set = new Set(args.where.kecKey.in);
          return rows.filter((r) => set.has(r.kecKey));
        }
        if (args.where?.kodepos?.in) {
          const set = new Set(args.where.kodepos.in);
          return rows.filter((r) => set.has(r.kodepos));
        }
        return [];
      },
    },
  } as unknown as PrismaClient;
}

const SAMPLE_ROWS: KodeposRow[] = [
  { cityKey: "bogor", kecKey: "klapanunggal", kodepos: "16710", kecamatan: "Klapanunggal", city: "Bogor" },
  { cityKey: "bogor", kecKey: "sukaraja", kodepos: "16710", kecamatan: "Sukaraja", city: "Bogor" },
  { cityKey: "palembang", kecKey: "seberang ulu i", kodepos: "30257", kecamatan: "Seberang Ulu I", city: "Palembang" },
  { cityKey: "jakarta selatan", kecKey: "tebet", kodepos: "12810", kecamatan: "Tebet", city: "Jakarta Selatan" },
];

test("nameVariants menghasilkan varian tanpa spasi untuk kecocokan gabungan", () => {
  const variants = nameVariants("Klapa Nunggal (Kelapa Nunggal)");
  assert.ok(variants.includes("klapa nunggal"));
  assert.ok(variants.includes("klapanunggal"));
  assert.ok(variants.includes("kelapa nunggal"));
  assert.ok(variants.includes("kelapanunggal"));
});

test("validateKodeposBatch mencocokkan Klapa Nunggal (16710) dan pemekaran Jakabaring (30257)", async () => {
  const prisma = makePrismaKodeposMock(SAMPLE_ROWS);
  const results = await validateKodeposBatch(prisma, [
    { city: "Kabupaten Bogor", kecamatan: "Klapa Nunggal (Kelapa Nunggal)", postalCode: "16710" },
    { city: "Kota Palembang", kecamatan: "Jakabaring", postalCode: "30257" },
  ]);

  assert.equal(results[0].valid, true);
  assert.deepEqual(results[0].validCodes, ["16710"]);
  assert.equal(results[0].note, null);

  assert.equal(results[1].valid, true);
  assert.deepEqual(results[1].validCodes, ["30257"]);
  assert.equal(results[1].note, null);
});

test("validateKodeposBatch menolak saat kota tidak cocok atau kecamatan dikenal dengan kodepos salah", async () => {
  const prisma = makePrismaKodeposMock(SAMPLE_ROWS);
  const results = await validateKodeposBatch(prisma, [
    // Kecamatan pemekaran/tidak dikenal tetapi kodepos milik kota lain (16710 = Bogor, bukan Palembang)
    { city: "Kota Palembang", kecamatan: "Jakabaring", postalCode: "16710" },
    // Kecamatan dikenal (Tebet = 12810), kodepos milik Palembang (30257) — tidak boleh lolos via fallback kota
    { city: "Jakarta Selatan", kecamatan: "Tebet", postalCode: "30257" },
    { city: "Kota Palembang", kecamatan: "Kecamatan Fiktif", postalCode: "99999" },
  ]);

  assert.equal(results[0].valid, false);
  assert.equal(results[0].note, "kecamatan tidak ditemukan di tabel Mengantar");

  assert.equal(results[1].valid, false);
  assert.deepEqual(results[1].validCodes, ["12810"]);
  assert.equal(results[1].suggestion, "12810");

  assert.equal(results[2].valid, false);
  assert.equal(results[2].note, "kecamatan tidak ditemukan di tabel Mengantar");
});

test("pickBestMengantarAddress memprioritaskan kecamatan lalu kota untuk kecamatan pemekaran", () => {
  const bogorCandidates = [
    { _id: "sukaraja", ZIP_CODE: "16710", DISTRICT_NAME: "Sukaraja", CITY_NAME: "Kabupaten Bogor" },
    { _id: "klapa", ZIP_CODE: "16710", DISTRICT_NAME: "Klapanunggal", CITY_NAME: "Kabupaten Bogor" },
  ];
  assert.equal(
    pickBestMengantarAddress(bogorCandidates, {
      postalCode: "16710",
      kecamatan: "Klapa Nunggal (Kelapa Nunggal)",
      city: "Kabupaten Bogor",
    })?._id,
    "klapa",
  );

  const palembangCandidates = [
    { _id: "other-city", ZIP_CODE: "30257", DISTRICT_NAME: "Lain", CITY_NAME: "Kabupaten Banyuasin" },
    { _id: "su1", ZIP_CODE: "30257", DISTRICT_NAME: "Seberang Ulu I", CITY_NAME: "Kota Palembang" },
  ];
  assert.equal(
    pickBestMengantarAddress(palembangCandidates, {
      postalCode: "30257",
      kecamatan: "Jakabaring",
      city: "Kota Palembang",
    })?._id,
    "su1",
  );
});

test("suggestKodeposCandidates menduplikasi secara aman, mengurutkan kodepos, dan mendukung directRows", async () => {
  const directRows = [
    { cityKey: "jakarta selatan", kecKey: "tebet", kodepos: "12820", kecamatan: "Tebet", kelurahan: "Tebet Timur", city: "Jakarta Selatan" },
    { cityKey: "jakarta selatan", kecKey: "tebet", kodepos: "12810", kecamatan: "Tebet", kelurahan: "Menteng Dalam", city: "Jakarta Selatan" },
    { cityKey: "jakarta selatan", kecKey: "tebet", kodepos: "12810", kecamatan: "Tebet", kelurahan: "Menteng Dalam", city: "Jakarta Selatan" },
  ];
  const prisma = makePrismaKodeposMock([]);
  const [first, second] = await suggestKodeposCandidates(
    prisma,
    [
      { city: "Jakarta Selatan", kecamatan: "Tebet" },
      { city: "Jakarta Selatan", kecamatan: "Tebet" },
    ],
    directRows,
  );
  assert.deepEqual(first.map((c) => `${c.kodepos}:${c.kelurahan}`), [
    "12810:Menteng Dalam",
    "12820:Tebet Timur",
  ]);
  assert.equal(first, second);
});

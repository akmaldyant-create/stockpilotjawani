// Import Daftar_Kodepos.xlsx (tabel referensi resmi Mengantar) → tabel KodeposRef.
// Sekali jalan (atau re-run kalau tabel Mengantar diperbarui).
//
// Usage:
//   npx tsx scripts/import-kodepos.ts [path/ke/Daftar_Kodepos.xlsx] [--dry-run]
// Default path: ~/Daftar_Kodepos.xlsx
//
// Butuh DATABASE_URL di env. Jalankan dengan env dimuat, mis:
//   set -a && . ./.env.local && set +a && npx tsx scripts/import-kodepos.ts

import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as XLSX from "xlsx";
import { normalizeCity, normalizeName } from "../src/lib/kodepos";

const prisma = new PrismaClient();
const dryRun = process.argv.includes("--dry-run");
const filePath = process.argv.find((a) => a.endsWith(".xlsx")) ?? join(homedir(), "Daftar_Kodepos.xlsx");

const zip5 = (v: unknown): string => (String(v ?? "").match(/\d{5}/) ?? [""])[0];

type Row = {
  province: string;
  city: string;
  kecamatan: string;
  kelurahan: string;
  kodepos: string;
  cityKey: string;
  kecKey: string;
};

async function main() {
  console.log(`Baca: ${filePath}${dryRun ? "  (DRY RUN)" : ""}`);
  const wb = XLSX.read(readFileSync(filePath), { type: "buffer" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  // header:1 → array-of-arrays. Kolom: [0]Provinsi [1]Kota/Kab [2]Kecamatan [3]Kelurahan [4]Kodepos.
  // Baris judul/header ikut terbaca tapi otomatis terlewati oleh guard kodepos di bawah.
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }) as unknown[][];

  const data: Row[] = [];
  for (const r of rows) {
    const province = String(r[0] ?? "").trim();
    const city = String(r[1] ?? "").trim();
    const kecamatan = String(r[2] ?? "").trim();
    const kelurahan = String(r[3] ?? "").trim();
    const kodepos = zip5(r[4]);
    if (!kecamatan || !kodepos) continue; // lewati judul/header/baris kosong
    data.push({
      province,
      city,
      kecamatan,
      kelurahan,
      kodepos,
      cityKey: normalizeCity(city),
      kecKey: normalizeName(kecamatan),
    });
  }

  console.log(`Baris valid: ${data.length}`);
  console.log("Contoh:", JSON.stringify(data.slice(0, 2), null, 1));

  if (dryRun) {
    console.log("DRY RUN — tidak menulis ke DB.");
    return;
  }

  // Ganti-total supaya aman di-rerun (tidak menumpuk duplikat).
  const del = await prisma.kodeposRef.deleteMany({});
  console.log(`Hapus baris lama: ${del.count}`);

  const CHUNK = 1000;
  let inserted = 0;
  for (let i = 0; i < data.length; i += CHUNK) {
    const chunk = data.slice(i, i + CHUNK);
    await prisma.kodeposRef.createMany({ data: chunk });
    inserted += chunk.length;
    if (inserted % 10000 < CHUNK) console.log(`  ...${inserted}/${data.length}`);
  }

  const count = await prisma.kodeposRef.count();
  console.log(`Selesai. Tersimpan: ${inserted} | count DB: ${count}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

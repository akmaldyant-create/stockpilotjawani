// Pencocokan kodepos ↔ kecamatan untuk fitur Input Mengantar.
//
// KodeposRef (tabel referensi resmi Mengantar) menyimpan nama daerah versi kanonik
// plus kolom `cityKey`/`kecKey` yang sudah dinormalisasi. Data order dari Scalev
// ejaannya sering beda tipis (huruf besar/kecil, "Kota"/"Kabupaten", ejaan ganda
// dalam kurung, atau dipisah "/") — makanya sisi order kita ekspansi jadi beberapa
// varian saat mencocokkan, sementara sisi tabel disimpan kanonik.
//
// PENTING: import-kodepos.ts memakai normalizeCity()/normalizeName() yang SAMA untuk
// mengisi cityKey/kecKey — jadi kedua sisi konsisten. Jangan ubah salah satu saja.

import type { PrismaClient } from "@prisma/client";

/** lowercase, buang aksen & tanda baca, rapikan spasi. */
export function normalizeName(s: string | null | undefined): string {
  return (s ?? "")
    .toString()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** normalizeName + buang prefix "Kota/Kabupaten/Kab." di depan nama kota. */
export function normalizeCity(s: string | null | undefined): string {
  return normalizeName(s).replace(/^(kota administrasi |kota |kabupaten |kab )/, "").trim();
}

/**
 * Hasilkan kandidat normalisasi dari 1 nama daerah yang mungkin punya ejaan ganda:
 *  - "Tanah Sareal (Tanah Sereal)"  → ["tanah sareal", "tanah sereal"]
 *  - "Pabean Cantian/Cantikan"      → ["pabean cantian cantikan", "pabean cantian", "pabean cantikan", "cantikan"]
 * `stripCityPrefix`=true untuk nama kota (buang Kota/Kabupaten).
 */
export function nameVariants(raw: string | null | undefined, stripCityPrefix = false): string[] {
  const norm = stripCityPrefix ? normalizeCity : normalizeName;
  const src = (raw ?? "").toString();
  if (!src.trim()) return [];

  const candidates = new Set<string>();
  candidates.add(src);                               // apa adanya
  candidates.add(src.replace(/\(.*?\)/g, " "));      // buang isi kurung → "Tanah Sareal"
  const paren = src.match(/\(([^)]+)\)/);
  if (paren) candidates.add(paren[1]);               // isi kurung → "Tanah Sereal"

  // Tangani "/" pada nama tanpa kurung: "Pabean Cantian/Cantikan"
  const base = src.replace(/\(.*?\)/g, " ").trim();
  if (base.includes("/")) {
    const segs = base.split("/").map((s) => s.trim()).filter(Boolean);
    const firstWords = segs[0].split(/\s+/);
    const prefix = firstWords.slice(0, -1).join(" "); // kata sebelum token beralternatif
    segs.forEach((seg, i) => {
      candidates.add(seg);                            // segmen utuh
      const token = i === 0 ? firstWords[firstWords.length - 1] : seg.split(/\s+/)[0];
      candidates.add(prefix ? `${prefix} ${token}` : token);
    });
    candidates.add(base.replace(/\//g, " "));         // gabung semua → "pabean cantian cantikan"
  }

  const out = new Set<string>();
  for (const c of candidates) {
    const n = norm(c);
    if (n) {
      out.add(n);
      if (n.includes(" ")) out.add(n.replace(/\s+/g, ""));
    }
  }
  return [...out];
}

export type KodeposCheckInput = {
  province?: string | null;
  city?: string | null;
  kecamatan?: string | null;
  postalCode?: string | null;
};

export type KodeposResult = {
  /** true kalau kodepos order termasuk daftar valid untuk (kota+kecamatan) tsb. */
  valid: boolean;
  /** kodepos valid untuk kecamatan itu (untuk saran perbaikan). */
  validCodes: string[];
  /** null kalau valid; kalau tidak: kodepos yang disarankan, atau catatan kenapa gagal. */
  suggestion: string | null;
  note: string | null;
};

const zip5 = (s: unknown): string => (String(s ?? "").match(/\d{5}/) ?? [""])[0];

/**
 * Validasi banyak order sekaligus dengan HANYA 1 query DB.
 * Mengembalikan hasil sejajar index dengan `inputs`.
 */
export async function validateKodeposBatch(
  prisma: PrismaClient,
  inputs: KodeposCheckInput[],
): Promise<KodeposResult[]> {
  // Kumpulkan semua kandidat kecKey untuk 1 query "IN".
  const perInput = inputs.map((o) => ({
    cityKeys: nameVariants(o.city, true),
    kecKeys: nameVariants(o.kecamatan, false),
    zip: zip5(o.postalCode),
  }));
  const allKecKeys = [...new Set(perInput.flatMap((p) => p.kecKeys))];

  if (allKecKeys.length === 0) {
    return inputs.map(() => ({ valid: false, validCodes: [], suggestion: null, note: "kecamatan kosong" }));
  }

  const rows = await prisma.kodeposRef.findMany({
    where: { kecKey: { in: allKecKeys } },
    select: { cityKey: true, kecKey: true, kodepos: true, kecamatan: true, city: true },
  });

  // Index: `${cityKey}|${kecKey}` → Set(kodepos); dan kecKey → Set(kodepos) sebagai fallback.
  const byCityKec = new Map<string, Set<string>>();
  const byKec = new Map<string, Set<string>>();
  for (const r of rows) {
    const z = zip5(r.kodepos);
    if (!z) continue;
    const k1 = `${r.cityKey}|${r.kecKey}`;
    (byCityKec.get(k1) ?? byCityKec.set(k1, new Set()).get(k1)!).add(z);
    (byKec.get(r.kecKey) ?? byKec.set(r.kecKey, new Set()).get(r.kecKey)!).add(z);
  }

  const step1 = perInput.map((p) => {
    if (!p.zip) {
      return { early: { valid: false, validCodes: [], suggestion: null, note: "kodepos order kosong/invalid" } as KodeposResult };
    }

    // Cari set kodepos untuk pasangan (kota, kecamatan) — coba semua kombinasi varian.
    let codes: Set<string> | undefined;
    for (const ck of p.cityKeys) {
      for (const kk of p.kecKeys) {
        const s = byCityKec.get(`${ck}|${kk}`);
        if (s && s.size) { codes = s; break; }
      }
      if (codes) break;
    }
    // Fallback: kecamatan cocok tapi kota tidak (nama kota beda) — tetap pakai untuk saran.
    const scopeMatched = !!codes;
    if (!codes) {
      for (const kk of p.kecKeys) {
        const s = byKec.get(kk);
        if (s && s.size) { codes = s; break; }
      }
    }
    return { early: null, codes, scopeMatched };
  });

  // Step 2: fallback kota + kodepos hanya jika kecamatan tidak ditemukan sama sekali di tabel
  // (mis. kecamatan pemekaran baru). Jangan pernah dipakai jika kecamatan dikenal tapi kodeposnya salah.
  const unmatchedZips = [
    ...new Set(
      perInput
        .filter((p, idx) => !step1[idx].early && !step1[idx].codes && p.zip && p.cityKeys.length > 0)
        .map((p) => p.zip),
    ),
  ];
  const cityKeysByZip = new Map<string, Set<string>>();
  if (unmatchedZips.length > 0) {
    const fallbackRows = await prisma.kodeposRef.findMany({
      where: { kodepos: { in: unmatchedZips } },
      select: { cityKey: true, kodepos: true },
    });
    for (const r of fallbackRows) {
      const z = zip5(r.kodepos);
      if (!z || !r.cityKey) continue;
      const set = cityKeysByZip.get(z) ?? cityKeysByZip.set(z, new Set()).get(z)!;
      set.add(r.cityKey);
      set.add(r.cityKey.replace(/\s+/g, ""));
    }
  }

  return perInput.map((p, idx) => {
    const s1 = step1[idx];
    if (s1.early) return s1.early;

    const { codes, scopeMatched } = s1;
    if (!codes) {
      const refCities = p.zip ? cityKeysByZip.get(p.zip) : undefined;
      if (refCities && p.cityKeys.some((ck) => refCities.has(ck) || refCities.has(ck.replace(/\s+/g, "")))) {
        return { valid: true, validCodes: [p.zip], suggestion: null, note: null };
      }
      return { valid: false, validCodes: [], suggestion: null, note: "kecamatan tidak ditemukan di tabel Mengantar" };
    }
    const validCodes = [...codes].sort();
    if (codes.has(p.zip)) {
      return { valid: true, validCodes, suggestion: null, note: null };
    }
    return {
      valid: false,
      validCodes,
      suggestion: validCodes[0] ?? null,
      note: scopeMatched
        ? "kodepos tidak cocok dengan kecamatan"
        : "kodepos tidak cocok (kota tidak persis, dicek via kecamatan)",
    };
  });
}

/**
 * Pilih kandidat alamat tujuan terbaik dari hasil `/address/search?keyword=<kodepos>` Mengantar:
 * utamakan kecocokan (kota + kecamatan), lalu kecamatan, lalu kota (untuk kecamatan pemekaran),
 * baru fallback kandidat pertama dengan kodepos sama.
 */
export function pickBestMengantarAddress<
  T extends { ZIP_CODE?: string; DISTRICT_NAME?: string; CITY_NAME?: string },
>(
  rows: T[],
  opts: { postalCode: string; kecamatan?: string | null; city?: string | null },
): T | null {
  const zip = zip5(opts.postalCode);
  const byZip = zip ? rows.filter((r) => zip5(r.ZIP_CODE) === zip) : [];
  const pool = byZip.length ? byZip : rows;
  if (pool.length === 0) return null;

  const kecSet = new Set(nameVariants(opts.kecamatan, false));
  const citySet = new Set(nameVariants(opts.city, true));
  const matchesKec = (r: T) => {
    const d = normalizeName(r.DISTRICT_NAME);
    return Boolean(d && (kecSet.has(d) || kecSet.has(d.replace(/\s+/g, ""))));
  };
  const matchesCity = (r: T) => {
    const c = normalizeCity(r.CITY_NAME);
    return Boolean(c && (citySet.has(c) || citySet.has(c.replace(/\s+/g, ""))));
  };

  return (
    (citySet.size > 0 && kecSet.size > 0 ? pool.find((r) => matchesKec(r) && matchesCity(r)) : undefined) ??
    (kecSet.size > 0 ? pool.find((r) => matchesKec(r)) : undefined) ??
    (citySet.size > 0 ? pool.find((r) => matchesCity(r)) : undefined) ??
    pool[0]
  );
}

export type KodeposCandidate = { kodepos: string; kelurahan: string; kecamatan: string; city: string };

/**
 * Daftar kandidat kodepos (beserta nama kelurahan/kecamatan) untuk (kota, kecamatan) order —
 * dipakai buat isian kodepos di tab "Kodepos Bermasalah" & "Perlu Dicek" (autocomplete: langsung
 * kasih saran begitu tampil, dan tampilkan pilihan lain pas diketik). Pola pencocokan SAMA
 * dengan validateKodeposBatch() (kota+kecamatan dulu, fallback kecamatan saja) supaya konsisten.
 */
export async function suggestKodeposCandidates(
  prisma: PrismaClient,
  inputs: { city?: string | null; kecamatan?: string | null }[],
  directRows?: Array<{
    cityKey: string;
    kecKey: string;
    kodepos: string;
    kecamatan: string;
    kelurahan: string;
    city: string;
  }>,
): Promise<KodeposCandidate[][]> {
  const perInput = inputs.map((o) => ({
    cityKeys: nameVariants(o.city, true),
    kecKeys: nameVariants(o.kecamatan, false),
  }));
  const allKecKeys = [...new Set(perInput.flatMap((p) => p.kecKeys))];
  if (allKecKeys.length === 0) return inputs.map(() => []);

  const rows = directRows ?? await prisma.kodeposRef.findMany({
    where: { kecKey: { in: allKecKeys } },
    select: { cityKey: true, kecKey: true, kodepos: true, kecamatan: true, kelurahan: true, city: true },
  });

  const byCityKec = new Map<string, KodeposCandidate[]>();
  const byKec = new Map<string, KodeposCandidate[]>();
  for (const r of rows) {
    const cand: KodeposCandidate = { kodepos: r.kodepos, kelurahan: r.kelurahan, kecamatan: r.kecamatan, city: r.city };
    const k1 = `${r.cityKey}|${r.kecKey}`;
    (byCityKec.get(k1) ?? byCityKec.set(k1, []).get(k1)!).push(cand);
    (byKec.get(r.kecKey) ?? byKec.set(r.kecKey, []).get(r.kecKey)!).push(cand);
  }

  const dedupeSort = (list: KodeposCandidate[]): KodeposCandidate[] => {
    const seen = new Set<string>();
    const out: KodeposCandidate[] = [];
    for (const c of [...list].sort((a, b) => (a.kodepos < b.kodepos ? -1 : a.kodepos > b.kodepos ? 1 : 0))) {
      const key = `${c.kodepos}|${c.kelurahan}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
    return out;
  };

  const sortedByCityKec = new Map<string, KodeposCandidate[]>();
  const sortedByKec = new Map<string, KodeposCandidate[]>();

  return perInput.map((p) => {
    for (const ck of p.cityKeys) {
      for (const kk of p.kecKeys) {
        const key = `${ck}|${kk}`;
        const cached = sortedByCityKec.get(key);
        if (cached) return cached;
        const list = byCityKec.get(key);
        if (list && list.length) {
          const sorted = dedupeSort(list);
          sortedByCityKec.set(key, sorted);
          return sorted;
        }
      }
    }
    for (const kk of p.kecKeys) {
      const cached = sortedByKec.get(kk);
      if (cached) return cached;
      const list = byKec.get(kk);
      if (list && list.length) {
        const sorted = dedupeSort(list);
        sortedByKec.set(kk, sorted);
        return sorted;
      }
    }
    return [];
  });
}

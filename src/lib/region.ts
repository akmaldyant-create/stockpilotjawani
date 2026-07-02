import { normalizeName } from "@/lib/kodepos";

// Jawa + Bali: ongkir lebih murah & RTS lebih jarang, jadi skor penerima buruk di luar
// region ini lebih berisiko (biaya RTS antar-pulau lebih mahal).
const JAVA_BALI_PROVINCES = new Set([
  "dki jakarta",
  "jakarta",
  "jawa barat",
  "jawa tengah",
  "jawa timur",
  "banten",
  "di yogyakarta",
  "daerah istimewa yogyakarta",
  "yogyakarta",
  "bali",
]);

export function isJavaBaliProvince(province: string | null | undefined): boolean {
  return JAVA_BALI_PROVINCES.has(normalizeName(province));
}

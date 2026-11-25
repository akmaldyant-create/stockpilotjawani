/**
 * Env Scalev dibaca saat dipanggil, bukan saat modul di-import.
 * Fallback identik dengan konstanta lama di scalev-client.ts:
 * `SCALEV_API_URL` kosong setelah trim tetap string kosong (`??`, bukan `||`).
 * Tidak ada `SCALEV_BASE_URL`.
 */
export function getScalevConfig(): { apiUrl: string; token: string | undefined } {
  return {
    apiUrl: process.env.SCALEV_API_URL?.replace(/\\n$/, "").trim() ?? "https://api.scalev.com/v3",
    token: process.env.SCALEV_API_KEY?.replace(/\\n$/, "").trim(),
  };
}

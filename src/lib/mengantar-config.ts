/**
 * Env Mengantar create dibaca saat dipanggil, bukan saat modul di-import.
 * Fallback identik dengan konstanta lama: tidak ada nilai → string kosong.
 */
export function getMengantarConfig(): { apiKey: string; baseUrl: string } {
  return {
    apiKey: process.env.MENGANTAR_API_KEY?.replace(/\\n$/, "").trim() ?? "",
    baseUrl: process.env.MENGANTAR_BASE_URL?.replace(/\\n$/, "").trim() ?? "",
  };
}

/**
 * Host yang menolak mode --write.
 * Tiga host pertama adalah domain produksi project Vercel inventory-app.
 * stokin.bosbot.id tercatat di dokumen repo sebagai domain aplikasi yang sama;
 * DNS-nya belum tentu hidup, tetapi mode tulis tetap ditolak.
 */
export const PRODUCTION_HOSTS = [
  "stockpilot.my.id",
  "www.stockpilot.my.id",
  "inventory-app-zeta-tawny.vercel.app",
  "stokin.bosbot.id",
  "www.stokin.bosbot.id",
] as const;

const PRODUCTION = new Set<string>(PRODUCTION_HOSTS);

export function hostnameOf(base: string): string {
  return new URL(base).hostname.toLowerCase();
}

export function isProductionBase(base: string): boolean {
  return PRODUCTION.has(hostnameOf(base));
}

export function assertOriginBase(base: string): URL {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error("Nilai --base bukan URL yang valid.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("--base harus http atau https.");
  }
  if (url.username || url.password) {
    throw new Error("--base tidak boleh memuat user atau password.");
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("--base harus origin saja, tanpa path.");
  }
  if (url.search || url.hash) {
    throw new Error("--base tidak boleh memuat query atau hash.");
  }
  return url;
}

export function joinUrl(base: string, pathAndQuery: string): string {
  const origin = assertOriginBase(base).origin;
  return new URL(pathAndQuery, origin).toString();
}

import { createHash, timingSafeEqual } from "node:crypto";

type ServerApiRequest = {
  method: string;
  headers: { get(name: string): string | null };
  nextUrl?: { pathname: string };
  url: string;
};

const CRON_GET_PATHS = new Set([
  "/api/mengantar/returns/sync",
  "/api/mengantar/sync",
  "/api/scalev/sync",
]);

function requestPath(request: ServerApiRequest): string {
  return request.nextUrl?.pathname ?? new URL(request.url).pathname;
}

function matchesConfiguredBearer(
  request: { headers: { get(name: string): string | null } },
  secret: string | undefined,
): boolean {
  if (!secret) return false;
  const auth = request.headers.get("authorization");
  if (!auth) return false;
  const a = createHash("sha256").update(auth).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

/**
 * Verifikasi Bearer CRON_SECRET secara fail-closed dan constant-time untuk
 * seluruh endpoint GET cron (Scalev, Mengantar pickup, Mengantar RTS).
 */
export function isCronAuthorized(req: { headers: { get(name: string): string | null } }): boolean {
  return matchesConfiguredBearer(req, process.env.CRON_SECRET);
}

/**
 * Token katalog hanya boleh membuka GET /api/products. Route handler tetap
 * memverifikasi token ini lagi sebelum mengembalikan katalog SKU, pencarian
 * produk, atau biaya reporting iklan. Token tidak pernah membuka POST maupun
 * route lain.
 */
export function isStockpilotReadOnlyRequest(request: ServerApiRequest): boolean {
  return (
    request.method === "GET" &&
    requestPath(request) === "/api/products" &&
    matchesConfiguredBearer(request, process.env.STOCKPILOT_READONLY_TOKEN)
  );
}

/**
 * Token write JDM hanya melewati satu endpoint khusus provisioning dan
 * penghapusan artefak yang sebelumnya dibuat oleh provisioning tersebut.
 * Route handler tujuan wajib memeriksa token yang sama sekali lagi.
 */
export function isJdmProductProvisioningRequest(request: ServerApiRequest): boolean {
  return (
    (request.method === "POST" || request.method === "DELETE") &&
    requestPath(request) === "/api/integrations/jdm/product-provisioning" &&
    matchesConfiguredBearer(request, process.env.STOCKPILOT_JDM_WRITE_TOKEN)
  );
}

/**
 * CRON_SECRET tidak lagi menjadi bypass global. Ia hanya melewati proxy untuk
 * endpoint GET cron yang juga melakukan pemeriksaan token di route handler.
 */
export function isCronBearerRequest(request: ServerApiRequest): boolean {
  return (
    request.method === "GET" &&
    CRON_GET_PATHS.has(requestPath(request)) &&
    matchesConfiguredBearer(request, process.env.CRON_SECRET)
  );
}

/**
 * Katalog peran Bosbot. Semua method dilewatkan supaya route yang menjawab:
 * bearer salah 401 JSON, method selain GET 405 JSON, bukan redirect login.
 */
export function isBosbotRolesRequest(request: ServerApiRequest): boolean {
  return requestPath(request) === "/api/bosbot/roles";
}

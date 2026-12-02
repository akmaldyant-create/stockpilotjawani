export const BOSBOT_SSO_COOKIE = "bosbot_sso";
export const BOSBOT_HQ_URL = "https://app.bosbot.id";
export const BOSBOT_APP_ID = "stokin";
export const BOSBOT_SSO_INVALID_ROLE = "invalid_role";
export const BOSBOT_SSO_MISSING_WAREHOUSE = "missing_warehouse";
export const BOSBOT_SSO_PASSWORD_CHANGE_REQUIRED = "password_change_required";

const MAX_SSO_TOKEN_LENGTH = 4096;
const MAX_SSO_TOKEN_AGE_SECONDS = 30 * 86400 + 60;
const SSO_IAT_FUTURE_SKEW_SECONDS = 60;

export const VALID_STOKIN_ROLES = [
  "OWNER",
  "OPS_ADMIN",
  "WAREHOUSE_STAFF",
  "PACKER",
  "INPUT_STAFF",
  "HEAD_ADVERTISER",
  "FINANCE",
  "STOCK_VIEWER",
] as const;

export type StokinRole = (typeof VALID_STOKIN_ROLES)[number];

export type BosbotSsoPayload = {
  sub: string;
  email: string;
  name?: string;
  role?: "admin" | "member";
  apps?: string[];
  app_roles?: Record<string, string>;
  ver?: number;
  iss?: string;
  iat?: number;
  exp: number;
};

export type BosbotSsoResult =
  | { status: "ok"; payload: BosbotSsoPayload }
  | { status: "missing" }
  | { status: "invalid" }
  | { status: "forbidden"; payload: BosbotSsoPayload };

const enc = new TextEncoder();
const dec = new TextDecoder();

export function getBosbotSsoSecret(): string | null {
  const secret = process.env.BOSBOT_SSO_SECRET?.trim();
  return secret ? secret : null;
}

export function isBosbotSsoEnabled(): boolean {
  return getBosbotSsoSecret() !== null;
}

export function isBosbotDomain(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "bosbot.id" || host.endsWith(".bosbot.id");
}

function stripPort(hostHeader: string): string {
  const first = hostHeader.split(",")[0]?.trim() ?? "";
  if (!first) return "";
  if (first.startsWith("[")) {
    const end = first.indexOf("]");
    return end > 0 ? first.slice(0, end + 1) : first;
  }
  const colon = first.indexOf(":");
  return colon > 0 ? first.slice(0, colon) : first;
}

export function getRequestHostname(headers: Headers, fallbackHostname: string): string {
  const host = headers.get("host");
  if (host) {
    const parsed = stripPort(host);
    if (parsed) return parsed.toLowerCase();
  }
  const forwarded = headers.get("x-forwarded-host");
  if (forwarded) {
    const parsed = stripPort(forwarded);
    if (parsed) return parsed.toLowerCase();
  }
  return fallbackHostname.toLowerCase();
}

export function buildPublicRequestUrl(
  headers: Headers,
  fallbackHostname: string,
  pathnameAndSearch: string
): string {
  const rawProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const proto = rawProto === "http" || rawProto === "https" ? rawProto : "https";
  const hostname = getRequestHostname(headers, fallbackHostname);
  return `${proto}://${hostname}${pathnameAndSearch}`;
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function readBosbotCookieFromHeader(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq > 0 && trimmed.slice(0, eq) === BOSBOT_SSO_COOKIE) {
      const value = trimmed.slice(eq + 1).trim();
      return value || null;
    }
  }
  return null;
}

/** Format key peran Stokin. Keanggotaan katalog dicek ke RoleDefinition, bukan di sini. */
const STOKIN_ROLE_KEY = /^[A-Z][A-Z0-9_]{1,31}$/;

export function readStokinAppRole(payload: Pick<BosbotSsoPayload, "app_roles">): string | null {
  const candidate = payload.app_roles?.stokin;
  if (typeof candidate !== "string") return null;
  const role = candidate.trim();
  if (!STOKIN_ROLE_KEY.test(role)) return null;
  return role;
}

export function stokinRoleRequiresWarehouse(role: string | null | undefined): boolean {
  return role === "WAREHOUSE_STAFF" || role === "PACKER";
}

export function isBosbotSsoSessionStale(input: {
  ssoEmail: string | null;
  ssoSub: string | null;
  ssoRole: string | null;
  ssoVer?: number | null;
  sessionEmail: string | null;
  sessionSub: string | null;
  sessionVer?: number | null;
  /** Peran efektif sesi (`roleKey ?? role`). */
  sessionRole: string | null;
  sessionWarehouseId: string | null;
  /**
   * Flag gudang dari token. Kalau belum ada (cookie sebelum 1b), kembali ke
   * nama peran SSO supaya Staff Gudang / Packer tanpa gudang tetap dianggap basi.
   */
  sessionWarehouseScoped?: boolean | null;
}): boolean {
  if (!input.ssoEmail && !input.ssoSub) return false;

  if (input.ssoEmail) {
    const ssoEmail = input.ssoEmail.trim().toLowerCase();
    const sessionEmail = (input.sessionEmail ?? "").trim().toLowerCase();
    if (sessionEmail !== ssoEmail) return true;
  }

  const ssoSub = input.ssoSub?.trim() ?? "";
  const sessionSub = input.sessionSub?.trim() ?? "";
  if (ssoSub && sessionSub && ssoSub !== sessionSub) return true;

  if (typeof input.ssoVer === "number" && input.sessionVer !== input.ssoVer) {
    return true;
  }

  if (!input.ssoRole || input.sessionRole !== input.ssoRole) return true;
  const needsWarehouse = typeof input.sessionWarehouseScoped === "boolean"
    ? input.sessionWarehouseScoped
    : stokinRoleRequiresWarehouse(input.ssoRole);
  if (needsWarehouse && !input.sessionWarehouseId) return true;
  return false;
}

export async function verifyBosbotSsoToken(
  token: string | null | undefined,
  secret: string | null | undefined,
  requiredApp = BOSBOT_APP_ID,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<BosbotSsoResult> {
  if (!secret || !token) return { status: "missing" };
  if (token.length > MAX_SSO_TOKEN_LENGTH) return { status: "invalid" };

  const parts = token.split(".");
  if (parts.length !== 3) return { status: "invalid" };

  try {
    const header = JSON.parse(dec.decode(fromBase64Url(parts[0]))) as { alg?: unknown };
    if (header?.alg !== "HS256") return { status: "invalid" };

    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sig = fromBase64Url(parts[2]);
    const data = enc.encode(`${parts[0]}.${parts[1]}`);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      sig.buffer.slice(sig.byteOffset, sig.byteOffset + sig.byteLength) as ArrayBuffer,
      data
    );
    if (!ok) return { status: "invalid" };

    const payload = JSON.parse(dec.decode(fromBase64Url(parts[1]))) as BosbotSsoPayload;
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= nowSeconds) {
      return { status: "invalid" };
    }
    if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) {
      return { status: "invalid" };
    }
    if (payload.iat > nowSeconds + SSO_IAT_FUTURE_SKEW_SECONDS) {
      return { status: "invalid" };
    }
    if (payload.exp - payload.iat > MAX_SSO_TOKEN_AGE_SECONDS) {
      return { status: "invalid" };
    }
    if (payload.iss !== BOSBOT_HQ_URL) {
      return { status: "invalid" };
    }
    if (!payload.sub || typeof payload.sub !== "string" || !payload.sub.trim()) {
      return { status: "invalid" };
    }
    if (!payload.email || typeof payload.email !== "string" || !payload.email.trim()) {
      return { status: "invalid" };
    }
    if (
      payload.ver !== undefined
      && (typeof payload.ver !== "number" || !Number.isInteger(payload.ver) || payload.ver < 1)
    ) {
      return { status: "invalid" };
    }

    if (!requiredApp) {
      return { status: "ok", payload };
    }
    const apps = Array.isArray(payload.apps) ? payload.apps : [];
    if (!apps.includes(requiredApp)) {
      return { status: "forbidden", payload };
    }

    return { status: "ok", payload };
  } catch {
    return { status: "invalid" };
  }
}

export async function verifyBosbotSsoRequest(
  request: Request,
  requiredApp = BOSBOT_APP_ID
): Promise<BosbotSsoResult> {
  const secret = getBosbotSsoSecret();
  if (!secret) return { status: "missing" };
  const token = readBosbotCookieFromHeader(request.headers.get("cookie"));
  if (!token) return { status: "missing" };
  return verifyBosbotSsoToken(token, secret, requiredApp);
}

export function buildBosbotHqLoginUrl(nextUrl?: string | null): string {
  if (!nextUrl) return `${BOSBOT_HQ_URL}/login`;
  return `${BOSBOT_HQ_URL}/login?next=${encodeURIComponent(nextUrl)}`;
}

export function buildBosbotHqChangePasswordUrl(nextUrl?: string | null): string {
  const base = `${BOSBOT_HQ_URL}/?action=change-password`;
  if (!nextUrl) return base;
  return `${base}&next=${encodeURIComponent(nextUrl)}`;
}

export function buildClearBosbotCookieHeader(hostname: string): string {
  const domainPart = isBosbotDomain(hostname) ? "; Domain=.bosbot.id" : "";
  return `${BOSBOT_SSO_COOKIE}=${domainPart}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function sanitizeCallbackPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  try {
    const parsed = new URL(trimmed, "https://stokin.invalid");
    if (parsed.origin !== "https://stokin.invalid") return null;
    if (parsed.pathname === "/login" || parsed.pathname.startsWith("/login/")) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

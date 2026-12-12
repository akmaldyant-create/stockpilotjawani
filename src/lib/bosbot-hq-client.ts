import { createHash, timingSafeEqual } from "node:crypto";

const enc = new TextEncoder();
const APP_ID = "stokin";
const CACHE_TTL_MS = 30_000;
const GRACE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 500;
const GLOBAL_RUNTIME_KEY = "__stokinBosbotHqRuntime";

export type HqServiceBinding = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
};

export type BosbotHqRuntimeConfig = {
  service?: HqServiceBinding | null;
  publicUrl?: string | null;
  ssoSecret?: string | null;
};

export type HqSessionUser = {
  active: boolean;
  sub: string;
  email: string;
  name: string;
  role: "admin" | "member";
  apps: string[];
  app_roles: Record<string, string>;
  must_change_password: boolean;
  token_version: number;
};

export type HqVerifyResult =
  | { verified: true; skipped?: boolean; grace?: boolean; data?: HqSessionUser }
  | { verified: false; reason: string };

export type HqAppMember = {
  sub: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
};

type CachedEntry = {
  data: HqSessionUser;
  fetchedAt: number;
};

const sessionCache = new Map<string, CachedEntry>();

function runtimeStore(): BosbotHqRuntimeConfig {
  const g = globalThis as Record<string, unknown>;
  const existing = g[GLOBAL_RUNTIME_KEY];
  if (existing && typeof existing === "object") {
    return existing as BosbotHqRuntimeConfig;
  }
  const initial: BosbotHqRuntimeConfig = {};
  g[GLOBAL_RUNTIME_KEY] = initial;
  return initial;
}

/** Simpan binding Worker / URL Bosbot HQ agar route & callback Auth dapat memakainya tanpa mengimpor OpenNext di Node. */
export function configureBosbotHqRuntime(config: BosbotHqRuntimeConfig | null) {
  const store = runtimeStore();
  if (!config) {
    store.service = null;
    store.publicUrl = null;
    store.ssoSecret = null;
    sessionCache.clear();
    return;
  }
  if ("service" in config) store.service = config.service ?? null;
  if ("publicUrl" in config) store.publicUrl = config.publicUrl ?? null;
  if ("ssoSecret" in config) store.ssoSecret = config.ssoSecret ?? null;
}

export function configureBosbotHqForTest(config: BosbotHqRuntimeConfig | null) {
  configureBosbotHqRuntime(config);
  sessionCache.clear();
}

export function clearBosbotHqCacheForTest() {
  sessionCache.clear();
}

function resolveRuntimeEnv() {
  const store = runtimeStore();
  const service = store.service && typeof store.service.fetch === "function" ? store.service : null;
  const publicUrl = (store.publicUrl || process.env.BOSBOT_HQ_PUBLIC_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const secret = (store.ssoSecret || process.env.BOSBOT_SSO_SECRET || "").trim();
  return { service, publicUrl, secret };
}

export async function isBosbotHqConfigured(): Promise<boolean> {
  const env = resolveRuntimeEnv();
  return Boolean(env.service || env.publicUrl);
}

function bytesToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

export async function bosbotS2sToken(secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`bosbot-s2s-v1:${APP_ID}`));
  return bytesToHex(sig);
}

export async function bosbotS2sBearerMatches(authorization: string | null, secret: string): Promise<boolean> {
  if (!secret || !authorization?.startsWith("Bearer ")) return false;
  const provided = authorization.slice("Bearer ".length).trim();
  if (!provided) return false;
  const expected = await bosbotS2sToken(secret);
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

async function hqFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const env = resolveRuntimeEnv();
  if (!env.secret) throw new Error("BOSBOT_SSO_SECRET belum dikonfigurasi");
  const token = await bosbotS2sToken(env.secret);
  const headers = new Headers(init.headers);
  headers.set("X-Bosbot-App", APP_ID);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (env.service) {
    return env.service.fetch(new Request(`https://bosbot-hq.internal${path}`, { ...init, headers }));
  }
  if (!env.publicUrl) throw new Error("BOSBOT_HQ_PUBLIC_URL belum dikonfigurasi");
  return fetch(`${env.publicUrl}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(4000),
  });
}

function validatePayload(
  data: HqSessionUser,
  expectedTokenVersion?: number | null,
): { ok: true } | { ok: false; reason: string } {
  if (!data.active) return { ok: false, reason: "user_inactive" };
  if (data.must_change_password) return { ok: false, reason: "password_change_required" };
  if (!Array.isArray(data.apps) || !data.apps.includes(APP_ID)) {
    return { ok: false, reason: "app_revoked" };
  }
  if (expectedTokenVersion !== undefined) {
    if (
      expectedTokenVersion === null
      || !Number.isInteger(expectedTokenVersion)
      || expectedTokenVersion < 1
      || Number(data.token_version) !== Number(expectedTokenVersion)
    ) {
      return { ok: false, reason: "token_revoked" };
    }
  }
  return { ok: true };
}

function setCache(sub: string, data: HqSessionUser, now: number) {
  if (sessionCache.size >= MAX_CACHE_ENTRIES && !sessionCache.has(sub)) {
    const oldest = sessionCache.keys().next().value;
    if (oldest) sessionCache.delete(oldest);
  }
  sessionCache.set(sub, { data, fetchedAt: now });
}

/** Verifikasi sesi aktif pengguna Stokin ke Bosbot HQ (cache 30 detik, grace 5 menit). */
export async function verifyHqSession(
  sub: string,
  expectedTokenVersion?: number | null,
): Promise<HqVerifyResult> {
  if (!sub) return { verified: true, skipped: true };
  const env = resolveRuntimeEnv();
  if (!env.service && !env.publicUrl) {
    return { verified: true, skipped: true };
  }
  if (!env.secret) {
    return { verified: false, reason: "missing_secret" };
  }

  const now = Date.now();
  const cached = sessionCache.get(sub);
  if (cached && now - cached.fetchedAt <= CACHE_TTL_MS) {
    const check = validatePayload(cached.data, expectedTokenVersion);
    return check.ok ? { verified: true, data: cached.data } : { verified: false, reason: check.reason };
  }

  try {
    const res = await hqFetch(`/api/bosbot/session-status?sub=${encodeURIComponent(sub)}`, { method: "GET" });
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      sessionCache.delete(sub);
      return { verified: false, reason: "hq_rejected" };
    }
    if (!res.ok) {
      if (cached && now - cached.fetchedAt <= GRACE_TTL_MS) {
        const check = validatePayload(cached.data, expectedTokenVersion);
        if (check.ok) return { verified: true, grace: true, data: cached.data };
      }
      return { verified: false, reason: "hq_unavailable" };
    }
    const body = (await res.json()) as Partial<HqSessionUser>;
    if (!body || body.active === false) {
      sessionCache.delete(sub);
      return { verified: false, reason: "user_inactive" };
    }
    const normalized: HqSessionUser = {
      active: true,
      sub: String(body.sub || sub),
      email: String(body.email || ""),
      name: String(body.name || ""),
      role: body.role === "admin" ? "admin" : "member",
      apps: Array.isArray(body.apps) ? body.apps.map(String) : [],
      app_roles: body.app_roles && typeof body.app_roles === "object"
        ? body.app_roles as Record<string, string>
        : {},
      must_change_password: body.must_change_password === true || Number(body.must_change_password) === 1,
      token_version: Number(body.token_version ?? 1),
    };
    const check = validatePayload(normalized, expectedTokenVersion);
    if (!check.ok) {
      sessionCache.delete(sub);
      return { verified: false, reason: check.reason };
    }
    setCache(sub, normalized, now);
    return { verified: true, data: normalized };
  } catch {
    if (cached && now - cached.fetchedAt <= GRACE_TTL_MS) {
      const check = validatePayload(cached.data, expectedTokenVersion);
      if (check.ok) return { verified: true, grace: true, data: cached.data };
    }
    return { verified: false, reason: "hq_unreachable" };
  }
}

/** Cabut token sesi Bosbot HQ saat user logout dari Stokin. */
export async function revokeHqSession(sub: string): Promise<boolean> {
  if (!sub) return false;
  sessionCache.delete(sub);
  const env = resolveRuntimeEnv();
  if ((!env.service && !env.publicUrl) || !env.secret) return false;
  try {
    const res = await hqFetch("/api/bosbot/revoke-session", {
      method: "POST",
      body: JSON.stringify({ sub }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Tarik daftar anggota aktif aplikasi Stokin langsung dari Bosbot HQ. */
export async function fetchHqAppMembers(): Promise<
  { ok: true; members: HqAppMember[] } | { ok: false; error: string }
> {
  const env = resolveRuntimeEnv();
  if (!env.service && !env.publicUrl) {
    return { ok: false, error: "BOSBOT_HQ belum dikonfigurasi" };
  }
  if (!env.secret) {
    return { ok: false, error: "BOSBOT_SSO_SECRET belum dikonfigurasi" };
  }
  try {
    const res = await hqFetch(`/api/bosbot/apps/${APP_ID}/members`, { method: "GET" });
    if (!res.ok) return { ok: false, error: `Bosbot HQ membalas HTTP ${res.status}` };
    const body = (await res.json()) as { members?: unknown[] };
    const members = Array.isArray(body?.members)
      ? body.members.map((item) => {
        const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return {
          sub: String(row.sub ?? ""),
          email: String(row.email ?? ""),
          name: String(row.name ?? ""),
          role: String(row.role ?? ""),
          active: row.active !== false,
        };
      }).filter((m) => Boolean(m.sub || m.email))
      : [];
    return { ok: true, members };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Gagal menghubungi Bosbot HQ",
    };
  }
}

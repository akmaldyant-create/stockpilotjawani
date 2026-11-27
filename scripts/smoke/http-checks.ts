import type { APIRequestContext, APIResponse } from "playwright";
import { CRON_PATHS, SYNC_BODY_KEYS } from "./matrix";
import { joinUrl } from "./production";
import type { CheckResult } from "./types";

const NO_CREDS = "SKIPPED (no creds)";

export function skip(id: string, name: string, detail = NO_CREDS): CheckResult {
  return { id, name, status: "skip", httpStatus: null, ms: 0, detail };
}

export function result(
  id: string,
  name: string,
  status: CheckResult["status"],
  httpStatus: number | null,
  ms: number,
  detail: string,
): CheckResult {
  return { id, name, status, httpStatus, ms, detail };
}

function safePath(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    if (url.hostname.toLowerCase().includes("mengantar")) return "(path disembunyikan)";
    return url.pathname;
  } catch {
    return "(path)";
  }
}

export function assertReadOnly(method: string, rawUrl: string, allowLoginPost: boolean): void {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "HEAD" || verb === "OPTIONS") return;
  const path = safePath(rawUrl);
  if (allowLoginPost && verb === "POST" && path.startsWith("/api/auth/")) return;
  throw new Error(`Mode readonly menolak ${verb} ${path}`);
}

export async function getNoRedirect(
  request: APIRequestContext,
  url: string,
  timeoutMs: number,
): Promise<{ response: APIResponse; ms: number }> {
  assertReadOnly("GET", url, false);
  const started = performance.now();
  const response = await request.get(url, {
    maxRedirects: 0,
    timeout: timeoutMs,
    failOnStatusCode: false,
  });
  return { response, ms: Math.round(performance.now() - started) };
}

async function readSmallJson(response: APIResponse, maxBytes: number): Promise<{
  bytes: number;
  json: unknown | null;
}> {
  const text = await response.text();
  if (text.length > maxBytes) return { bytes: text.length, json: null };
  try {
    return { bytes: text.length, json: JSON.parse(text) as unknown };
  } catch {
    return { bytes: text.length, json: null };
  }
}

function isUnauthorized(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  return Object.keys(record).length === 1 && record.error === "Unauthorized";
}

function hasSyncKeys(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  return SYNC_BODY_KEYS.some((key) => key in record);
}

export async function checkRedirect(
  request: APIRequestContext,
  base: string,
  id: string,
  path: string,
): Promise<CheckResult> {
  const name = `Tanpa sesi ${path} mengarah ke /login`;
  const url = joinUrl(base, path);
  try {
    const { response, ms } = await getNoRedirect(request, url, 20000);
    const status = response.status();
    const location = response.headers()["location"];
    const target = location ? new URL(location, url) : null;
    const callback = target?.searchParams.get("callbackUrl");
    const ok = status === 307 && target?.pathname === "/login" && callback === path;
    const shown = target ? `${target.pathname}${target.search}` : "(tanpa location)";
    return result(
      id,
      name,
      ok ? "pass" : "fail",
      status,
      ms,
      ok ? `307 ${shown}` : `diharapkan 307 /login?callbackUrl=${encodeURIComponent(path)}, dapat ${status} ${shown}`,
    );
  } catch {
    return result(id, name, "fail", null, 0, "request gagal sebelum status terbaca");
  }
}

export async function checkUnauthorizedApi(
  request: APIRequestContext,
  base: string,
  id: string,
  path: string,
): Promise<CheckResult> {
  const name = `Tanpa sesi ${path} menolak`;
  const url = joinUrl(base, path);
  try {
    const { response, ms } = await getNoRedirect(request, url, 20000);
    const status = response.status();
    const body = await readSmallJson(response, 2048);
    const ok = status === 401 && isUnauthorized(body.json);
    return result(
      id,
      name,
      ok ? "pass" : "fail",
      status,
      ms,
      ok ? "401 {error:Unauthorized}" : `diharapkan 401 body error Unauthorized, dapat ${status}`,
    );
  } catch {
    return result(id, name, "fail", null, 0, "request gagal sebelum status terbaca");
  }
}

export async function checkCronRejected(
  request: APIRequestContext,
  base: string,
  path: string,
): Promise<CheckResult> {
  const id = `G2.${path.split("/").filter(Boolean).slice(-2).join(".")}`;
  const name = `Cron ${path} tanpa bearer`;
  const url = joinUrl(base, path);
  try {
    const { response, ms } = await getNoRedirect(request, url, 15000);
    const status = response.status();
    const body = await readSmallJson(response, 2048);
    const syncLike = body.json === null || hasSyncKeys(body.json);
    const ok = status === 401 && isUnauthorized(body.json) && !syncLike && ms < 15000;
    let detail = "401, body hanya error Unauthorized, tanpa kunci hasil sync";
    if (!ok) {
      detail = syncLike
        ? "respons bukan 401 pendek; tidak diulang agar tidak berisiko menjalankan sync"
        : `diharapkan 401 tanpa hasil sync, dapat ${status} dalam ${ms}ms`;
    }
    return result(id, name, ok ? "pass" : "fail", status, ms, detail);
  } catch {
    return result(
      id,
      name,
      "fail",
      null,
      15000,
      "tidak selesai dalam 15 detik; tidak diulang agar tidak berisiko menjalankan sync",
    );
  }
}

export function cronPaths(): readonly string[] {
  return CRON_PATHS;
}

export async function checkSsoProbe(request: APIRequestContext, base: string): Promise<CheckResult> {
  const name = "GET /api/auth/bosbot-sso tanpa sesi";
  const url = joinUrl(base, "/api/auth/bosbot-sso");
  try {
    const { response, ms } = await getNoRedirect(request, url, 20000);
    const status = response.status();
    const body = await readSmallJson(response, 2048);
    const record = body.json && typeof body.json === "object" && !Array.isArray(body.json)
      ? body.json as Record<string, unknown>
      : null;
    const ok = status === 200
      && typeof record?.enabled === "boolean"
      && typeof record.status === "string";
    return result(
      "A2.probe",
      name,
      ok ? "pass" : "fail",
      status,
      ms,
      ok ? "200, field enabled dan status ada" : `diharapkan 200 JSON enabled+status, dapat ${status}`,
    );
  } catch {
    return result("A2.probe", name, "fail", null, 0, "request gagal sebelum status terbaca");
  }
}

export async function checkPublicStatus(
  request: APIRequestContext,
  base: string,
  id: string,
  name: string,
  path: string,
  expectStatus: number,
  contentTypePrefix?: string,
): Promise<CheckResult> {
  const url = joinUrl(base, path);
  try {
    const { response, ms } = await getNoRedirect(request, url, 20000);
    const status = response.status();
    const type = response.headers()["content-type"] ?? "";
    const typeOk = !contentTypePrefix || type.startsWith(contentTypePrefix);
    const ok = status === expectStatus && typeOk;
    return result(
      id,
      name,
      ok ? "pass" : "fail",
      status,
      ms,
      ok ? `${status} ${type.split(";")[0]}` : `diharapkan ${expectStatus}${contentTypePrefix ? ` ${contentTypePrefix}` : ""}, dapat ${status} ${type.split(";")[0]}`,
    );
  } catch {
    return result(id, name, "fail", null, 0, "request gagal sebelum status terbaca");
  }
}

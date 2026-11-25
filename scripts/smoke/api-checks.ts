import type { APIRequestContext, APIResponse } from "playwright";
import type { ApiSpec } from "./matrix";
import { assertReadOnly, result } from "./http-checks";
import type { CheckResult } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => key in value);
}

function secretFree(value: Record<string, unknown>): boolean {
  return !("password" in value) && !("passwordHash" in value) && !("hashedPassword" in value);
}

export function matchesShape(spec: ApiSpec, body: unknown): boolean {
  if (spec.shape === "array") {
    if (!Array.isArray(body)) return false;
    if (body.length === 0) return true;
    return body.every((item) => isRecord(item) && secretFree(item) && hasKeys(item, spec.keys));
  }
  if (!isRecord(body) || !secretFree(body)) return false;
  if (spec.shape === "inventory") {
    return hasKeys(body, spec.keys) && Array.isArray(body.data);
  }
  if (spec.keys.includes("products") && "products" in body && !Array.isArray(body.products)) return false;
  if (spec.keys.includes("items") && "items" in body && !Array.isArray(body.items)) return false;
  return hasKeys(body, spec.keys);
}

async function bodyOf(response: APIResponse): Promise<unknown | null> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

export async function checkReadApi(
  request: APIRequestContext,
  base: string,
  spec: ApiSpec,
): Promise<CheckResult> {
  const name = `GET ${spec.path.split("?")[0]}`;
  const url = new URL(spec.path, base).toString();
  assertReadOnly("GET", url, false);
  const started = performance.now();
  const timeout = spec.path.startsWith("/api/rop") || spec.path.startsWith("/api/sales") ? 45000 : 30000;
  let response: APIResponse;
  try {
    response = await request.get(url, { maxRedirects: 0, timeout, failOnStatusCode: false });
  } catch {
    return result(`api.${spec.id}`, name, "fail", null, Math.round(performance.now() - started), "request gagal sebelum status terbaca");
  }
  const ms = Math.round(performance.now() - started);
  const status = response.status();
  if (spec.path.startsWith("/api/users") && status === 403) {
    return result(`api.${spec.id}`, name, "pass", status, ms, "403 Forbidden (pengguna hanya untuk OWNER)");
  }
  const body = await bodyOf(response);
  const ok = status === 200 && matchesShape(spec, body);
  return result(
    `api.${spec.id}`,
    name,
    ok ? "pass" : "fail",
    status,
    ms,
    ok ? "200, bentuk JSON sesuai" : `diharapkan 200 dengan bentuk ${spec.shape}, dapat ${status}`,
  );
}

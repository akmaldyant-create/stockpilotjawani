import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";
import { checkReadApi } from "./api-checks";
import { ERROR_MARKERS, type ApiSpec, type PageSpec } from "./matrix";
import { assertReadOnly, result, skip } from "./http-checks";
import type { CheckResult } from "./types";

const LAUNCH_ARGS = ["--no-sandbox", "--disable-dev-shm-usage"];

export async function launchBrowser(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true, channel: "chrome", args: LAUNCH_ARGS });
  } catch {
    return await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  }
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

export async function installReadOnlyRoute(context: BrowserContext, allowAuthPost: { value: boolean }, blocked: string[]) {
  await context.route("**/*", async (route: Route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    const path = safePath(request.url());
    try {
      assertReadOnly(method, request.url(), allowAuthPost.value);
    } catch {
      blocked.push(`${method} ${path}`);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
}

async function bodyHasError(page: Page): Promise<string | null> {
  const text = await page.locator("body").innerText().catch(() => "");
  return ERROR_MARKERS.find((marker) => text.includes(marker)) ?? null;
}

export async function checkLoginScreen(context: BrowserContext, base: string): Promise<CheckResult> {
  const page = await context.newPage();
  const started = performance.now();
  try {
    const response = await page.goto(new URL("/login", base).toString(), {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await page.locator("#email").waitFor({ state: "visible", timeout: 20000 });
    const heading = (await page.getByRole("heading", { level: 1 }).first().innerText()).replace(/\s+/g, " ").trim();
    const marker = await bodyHasError(page);
    const status = response?.status() ?? null;
    const path = new URL(page.url()).pathname;
    const ok = status === 200 && path === "/login" && heading.includes("Masuk ke workspace") && !marker;
    const ms = Math.round(performance.now() - started);
    return result(
      "A1.login",
      "Halaman login menampilkan form",
      ok ? "pass" : "fail",
      status,
      ms,
      ok ? "200, heading dan kolom email tampil" : `form login tidak siap (status ${status ?? "-"}, path ${path}${marker ? `, ${marker}` : ""})`,
    );
  } catch {
    return result("A1.login", "Halaman login menampilkan form", "fail", null, Math.round(performance.now() - started), "form login tidak tampil");
  } finally {
    await page.close();
  }
}

async function openPage(page: Page, base: string, spec: PageSpec): Promise<CheckResult> {
  const started = performance.now();
  const name = `Halaman ${spec.path}`;
  try {
    const response = await page.goto(new URL(spec.path, base).toString(), {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    const heading = page.getByRole("heading", { level: 1 }).first();
    await heading.waitFor({ state: "visible", timeout: 20000 });
    const text = (await heading.innerText()).replace(/\s+/g, " ").trim();
    const marker = await bodyHasError(page);
    const status = response?.status() ?? null;
    const path = new URL(page.url()).pathname;
    const headingOk = spec.headingIncludes.some((part) => text.includes(part));
    const ok = status === 200 && path === spec.path && headingOk && !marker;
    let detail = "200, heading tampil, tanpa error boundary";
    if (!ok) {
      detail = marker
        ? `error boundary: ${marker}`
        : `diharapkan 200 ${spec.path} dengan heading, dapat ${status ?? "-"} ${path}`;
    }
    return result(`ui.${spec.id}`, name, ok ? "pass" : "fail", status, Math.round(performance.now() - started), detail);
  } catch {
    return result(
      `ui.${spec.id}`,
      name,
      "fail",
      null,
      Math.round(performance.now() - started),
      "halaman tidak selesai dimuat atau heading tidak tampil",
    );
  }
}

export async function runAuthenticated(
  context: BrowserContext,
  base: string,
  pages: PageSpec[],
  apis: ApiSpec[],
  user: string,
  pass: string,
  allowAuthPost: { value: boolean },
  blocked: string[],
): Promise<CheckResult[]> {
  const checks: CheckResult[] = [];
  const page = await context.newPage();
  const started = performance.now();
  allowAuthPost.value = true;
  try {
    await page.goto(new URL("/login", base).toString(), { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.locator("#email").waitFor({ state: "visible", timeout: 20000 });
    await page.locator("#email").fill(user);
    await page.locator("#password").fill(pass);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.waitForURL((url) => url.pathname !== "/login", { timeout: 20000 });
    const marker = await bodyHasError(page);
    checks.push(result(
      "A1.session",
      "Login kredensial masuk ke aplikasi",
      marker ? "fail" : "pass",
      200,
      Math.round(performance.now() - started),
      marker ? `error boundary: ${marker}` : "sesi terbentuk, URL meninggalkan /login",
    ));
  } catch {
    checks.push(result(
      "A1.session",
      "Login kredensial masuk ke aplikasi",
      "fail",
      null,
      Math.round(performance.now() - started),
      "login tidak masuk",
    ));
  } finally {
    allowAuthPost.value = false;
  }

  if (checks[0]?.status !== "pass") {
    await page.close();
    for (const spec of pages) checks.push(skip(`ui.${spec.id}`, `Halaman ${spec.path}`, "SKIPPED (login gagal)"));
    for (const spec of apis) checks.push(skip(`api.${spec.id}`, `GET ${spec.path.split("?")[0]}`, "SKIPPED (login gagal)"));
    return checks;
  }

  for (const spec of pages) {
    const before = blocked.length;
    const check = await openPage(page, base, spec);
    if (blocked.length > before) {
      checks.push(result(check.id, check.name, "fail", check.httpStatus, check.ms, `request tulis terblokir: ${blocked[before]}`));
    } else {
      checks.push(check);
    }
  }
  await page.close();

  for (const spec of apis) {
    checks.push(await checkReadApi(context.request, base, spec));
  }
  return checks;
}

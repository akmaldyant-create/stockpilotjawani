import path from "node:path";
import { fileURLToPath } from "node:url";
import { request as playwrightRequest } from "playwright";
import {
  checkLoginScreen,
  installReadOnlyRoute,
  launchBrowser,
  runAuthenticated,
} from "./browser-checks";
import { countDiffs, dbAvailable, loadCountSnapshot, readLiveCounts } from "./counts";
import {
  checkCronRejected,
  checkPublicStatus,
  checkRedirect,
  checkSsoProbe,
  checkUnauthorizedApi,
  cronPaths,
  result,
  skip,
} from "./http-checks";
import { AUTH_PAGES, READ_APIS, WRITE_SCENARIOS } from "./matrix";
import { assertOriginBase, hostnameOf, isProductionBase } from "./production";
import { formatReport, tally, writeJson } from "./report";
import type { CheckResult, CliArgs, SmokeReport } from "./types";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baselinePath = path.join(repoRoot, "docs/migration/baseline-vercel.json");

function printHelp(): void {
  console.log(`Pemakaian: npm run smoke -- --base <url> [--readonly|--write] [--json <file>]

Default --readonly.
SMOKE_USER dan SMOKE_PASS tidak dicetak. Kalau tidak ada, bagian login berstatus SKIPPED (no creds).
--write menolak host produksi dan tidak mengirim request ke sana.`);
}

function parseArgs(argv: string[]): CliArgs {
  let base: string | null = null;
  let mode: CliArgs["mode"] | null = null;
  let jsonPath: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (arg === "--base") {
      base = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--json") {
      jsonPath = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--readonly") {
      if (mode === "write") throw new Error("Pilih salah satu: --readonly atau --write.");
      mode = "readonly";
    } else if (arg === "--write") {
      if (mode === "readonly") throw new Error("Pilih salah satu: --readonly atau --write.");
      mode = "write";
    } else {
      throw new Error(`Argumen tidak dikenal: ${arg}`);
    }
  }
  if (!base) throw new Error("--base wajib diisi.");
  if (jsonPath === "") throw new Error("--json butuh path file.");
  assertOriginBase(base);
  return { base, mode: mode ?? "readonly", jsonPath };
}

function credsPresent(): { user: string; pass: string } | null {
  const user = process.env.SMOKE_USER;
  const pass = process.env.SMOKE_PASS;
  if (typeof user === "string" && user.length > 0 && typeof pass === "string" && pass.length > 0) {
    return { user, pass };
  }
  return null;
}

function finish(args: CliArgs, startedAt: string, checks: CheckResult[], exitCode: number): void {
  const report: SmokeReport = {
    base: args.base,
    mode: args.mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    creds: credsPresent() ? "present" : "absent",
    db: dbAvailable() ? "present" : "absent",
    checks,
  };
  console.log(formatReport(report));
  if (args.jsonPath) writeJson(args.jsonPath, report);
  const counts = tally(checks);
  if (exitCode !== 0) process.exit(exitCode);
  process.exit(counts.fail > 0 ? 1 : 0);
}

async function runWrite(args: CliArgs, startedAt: string): Promise<void> {
  if (isProductionBase(args.base)) {
    finish(args, startedAt, [
      result(
        "write.guard",
        "Mode tulis menolak host produksi",
        "fail",
        null,
        0,
        `Ditolak: ${hostnameOf(args.base)} adalah host produksi. Tidak ada request yang dikirim.`,
      ),
    ], 2);
  }
  const checks = WRITE_SCENARIOS.map((scenario) => skip(
    `write.${scenario.id}`,
    `${scenario.area}: ${scenario.scenario}`,
    `SKIPPED (kerangka S0, belum dijalankan). ${scenario.request}. Diharapkan: ${scenario.expected}`,
  ));
  finish(args, startedAt, checks, 0);
}

function skippedLogin(reason: string): CheckResult[] {
  return [
    skip("A1.session", "Login kredensial masuk ke aplikasi", reason),
    ...AUTH_PAGES.map((spec) => skip(`ui.${spec.id}`, `Halaman ${spec.path}`, reason)),
    ...READ_APIS.map((spec) => skip(`api.${spec.id}`, `GET ${spec.path.split("?")[0]}`, reason)),
  ];
}

async function compareCounts(): Promise<CheckResult> {
  const name = "Bandingkan jumlah baris dengan baseline";
  if (!dbAvailable()) {
    return skip(
      "counts.compare",
      name,
      "SKIPPED (no db). Snapshot dan toleransi ada di docs/migration/baseline-vercel.json; perbandingan jalan kalau DATABASE_URL terpasang.",
    );
  }
  const snapshot = loadCountSnapshot(baselinePath);
  if (!snapshot) {
    return skip("counts.compare", name, "SKIPPED (baseline count belum ada atau tidak lengkap)");
  }
  try {
    const live = await readLiveCounts();
    const diffs = countDiffs(snapshot, live);
    if (diffs.length > 0) {
      return result("counts.compare", name, "fail", null, 0, diffs.join("; "));
    }
    return result(
      "counts.compare",
      name,
      "pass",
      null,
      0,
      `dalam toleransi: product ${live.productTotal}/${live.productActive}, warehouse ${live.warehouseTotal}/${live.warehouseActive}, pending ${live.pendingTotal}`,
    );
  } catch {
    return result("counts.compare", name, "fail", null, 0, "SELECT gagal");
  }
}

async function runReadonly(args: CliArgs, startedAt: string): Promise<void> {
  const checks: CheckResult[] = [];
  const http = await playwrightRequest.newContext();
  try {
    checks.push(await checkRedirect(http, args.base, "A3.dashboard", "/dashboard"));
    checks.push(await checkRedirect(http, args.base, "A3.packing-scan", "/packing-scan"));
    checks.push(await checkUnauthorizedApi(http, args.base, "A3.inventory", "/api/inventory"));
    for (const cronPath of cronPaths()) {
      checks.push(await checkCronRejected(http, args.base, cronPath));
    }
    checks.push(await checkRedirect(http, args.base, "N2.anon", "/s0-tidak-ada"));
    checks.push(await checkPublicStatus(http, args.base, "A1.http", "GET /login", "/login", 200, "text/html"));
    checks.push(await checkSsoProbe(http, args.base));
    checks.push(await checkRedirect(http, args.base, "M1.manifest", "/manifest.json"));
    checks.push(await checkPublicStatus(http, args.base, "M1.favicon", "Ikon favicon", "/favicon.ico", 200, "image/"));
    checks.push(await checkPublicStatus(http, args.base, "M1.apple", "Apple touch icon", "/apple-touch-icon.png", 200, "image/png"));
    checks.push(await checkPublicStatus(http, args.base, "M1.icon192", "Ikon 192", "/icon-192.png", 200, "image/png"));
    checks.push(await checkPublicStatus(http, args.base, "M1.icon512", "Ikon 512", "/icon-512.png", 200, "image/png"));
    checks.push(await checkPublicStatus(http, args.base, "M1.maskable", "Ikon maskable", "/maskable-512.png", 200, "image/png"));
  } finally {
    await http.dispose();
  }

  const creds = credsPresent();
  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
  let loginNoted = false;
  try {
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const allowAuthPost = { value: false };
    const blocked: string[] = [];
    await installReadOnlyRoute(context, allowAuthPost, blocked);
    const loginScreen = await checkLoginScreen(context, args.base);
    if (blocked.length > 0 && loginScreen.status === "pass") {
      loginScreen.status = "fail";
      loginScreen.detail = `request tulis terblokir: ${blocked[0]}`;
    }
    checks.push(loginScreen);
    if (!creds) {
      checks.push(...skippedLogin("SKIPPED (no creds)"));
    } else {
      checks.push(...await runAuthenticated(
        context,
        args.base,
        AUTH_PAGES,
        READ_APIS,
        creds.user,
        creds.pass,
        allowAuthPost,
        blocked,
      ));
    }
    loginNoted = true;
  } catch {
    checks.push(result("browser", "Browser headless", "fail", null, 0, "browser tidak bisa dibuka"));
    if (!loginNoted) checks.push(...skippedLogin(creds ? "SKIPPED (browser gagal)" : "SKIPPED (no creds)"));
  } finally {
    await browser?.close().catch(() => undefined);
  }

  checks.push(await compareCounts());
  finish(args, startedAt, checks, 0);
}

async function main(): Promise<void> {
  const startedAt = new Date().toISOString();
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Argumen tidak valid.";
    console.error(message);
    process.exit(1);
  }
  if (args.mode === "write") {
    await runWrite(args, startedAt);
    return;
  }
  await runReadonly(args, startedAt);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Smoke gagal.";
  console.error(message);
  process.exit(1);
});

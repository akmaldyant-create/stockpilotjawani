import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { countDiffs, parseCountSnapshot, type CountSnapshot, type LiveCounts } from "./counts";
import { assertReadOnly } from "./http-checks";
import { CRON_PATHS, READ_APIS, WRITE_SCENARIOS } from "./matrix";
import { assertOriginBase, isProductionBase } from "./production";
import { formatReport, sanitize } from "./report";
import type { SmokeReport } from "./types";

const snapshot: CountSnapshot = {
  product: { total: 3838, active: 3740 },
  warehouse: { total: 3, active: 3 },
  pendingReturnBelumDiterima: {
    total: 75,
    byWarehouse: { Bogor: 4, Depok: 15, Kediri: 56 },
  },
  tolerance: {
    productTotal: { abs: 50 },
    productActive: { abs: 50 },
    warehouseTotal: { abs: 0 },
    warehouseActive: { abs: 0 },
    pendingReturnBelumDiterima: { abs: 20, pct: 0.25, mode: "max" },
    pendingReturnByWarehouse: { abs: 3, pct: 0.5, mode: "max" },
  },
};

function live(overrides: Partial<LiveCounts> = {}): LiveCounts {
  return {
    productTotal: 3838,
    productActive: 3740,
    warehouseTotal: 3,
    warehouseActive: 3,
    pendingTotal: 75,
    pendingByWarehouse: { Bogor: 4, Depok: 15, Kediri: 56 },
    ...overrides,
  };
}

test("host produksi ditolak untuk mode tulis", () => {
  assert.equal(isProductionBase("https://stockpilot.my.id"), true);
  assert.equal(isProductionBase("https://www.stockpilot.my.id/"), true);
  assert.equal(isProductionBase("https://inventory-app-zeta-tawny.vercel.app"), true);
  assert.equal(isProductionBase("https://stokin.bosbot.id"), true);
  assert.equal(isProductionBase("http://localhost:3000"), false);
  assert.equal(isProductionBase("https://inventory-app-git-preview-team.vercel.app"), false);
});

test("base harus origin tanpa rahasia", () => {
  assert.equal(assertOriginBase("https://stockpilot.my.id").hostname, "stockpilot.my.id");
  assert.throws(() => assertOriginBase("https://stockpilot.my.id/dashboard"));
  assert.throws(() => assertOriginBase("https://user:pass@stockpilot.my.id"));
});

test("readonly hanya mengizinkan GET dan POST login", () => {
  assert.doesNotThrow(() => assertReadOnly("GET", "https://stockpilot.my.id/api/inventory", false));
  assert.throws(() => assertReadOnly("POST", "https://stockpilot.my.id/api/packing-scan", false));
  assert.throws(() => assertReadOnly("DELETE", "https://stockpilot.my.id/api/products/1", true));
  assert.doesNotThrow(() => assertReadOnly("POST", "https://stockpilot.my.id/api/auth/callback/credentials", true));
  assert.throws(() => assertReadOnly("POST", "https://stockpilot.my.id/api/auth/callback/credentials", false));
});

test("GET cron tidak ada di daftar API read-only", () => {
  for (const api of READ_APIS) {
    for (const cronPath of CRON_PATHS) {
      assert.equal(api.path === cronPath || api.path.startsWith(`${cronPath}?`), false);
    }
  }
  assert.equal(new Set(WRITE_SCENARIOS.map((item) => item.id)).size, WRITE_SCENARIOS.length);
});

test("toleransi count mengikuti snapshot live, bukan exact match", () => {
  assert.deepEqual(countDiffs(snapshot, live()), []);
  assert.deepEqual(countDiffs(snapshot, live({ pendingTotal: 95 })), []);
  assert.equal(countDiffs(snapshot, live({ pendingTotal: 96 })).length, 1);
  assert.deepEqual(countDiffs(snapshot, live({ pendingByWarehouse: { Bogor: 7, Depok: 15, Kediri: 56 } })), []);
  assert.equal(countDiffs(snapshot, live({ pendingByWarehouse: { Bogor: 8, Depok: 15, Kediri: 56 } })).length, 1);
  assert.equal(countDiffs(snapshot, live({ productTotal: 3888 })).length, 0);
  assert.equal(countDiffs(snapshot, live({ productTotal: 3889 })).length, 1);
  assert.equal(countDiffs(snapshot, live({ warehouseTotal: 4 })).length, 1);
});

test("parser snapshot menolak bentuk yang tidak lengkap", () => {
  assert.equal(parseCountSnapshot(snapshot), null);
  const parsed = parseCountSnapshot({
    counts: {
      ...snapshot,
      product: { total: 1, active: 1 },
      warehouse: { total: 1, active: 1 },
      pendingReturnBelumDiterima: { total: 1, byWarehouse: { Kediri: 1 } },
    },
  });
  assert.equal(parsed?.pendingReturnBelumDiterima.byWarehouse.Kediri, 1);
  assert.equal(parseCountSnapshot({ counts: { product: { total: 1 } } }), null);
});

test("stdout smoke memakai sanitasi yang sama dengan file JSON", () => {
  const report: SmokeReport = {
    base: "https://stockpilot.my.id",
    mode: "readonly",
    startedAt: "2026-11-26T00:00:00.000Z",
    finishedAt: "2026-11-26T00:00:00.100Z",
    creds: "absent",
    db: "absent",
    checks: [
      {
        id: "contoh",
        name: "Catatan gagal",
        status: "fail",
        httpStatus: 500,
        ms: 3,
        detail: "Authorization Bearer abc.def.ghi lihat https://api.mengantar.id/v1/secret?token=rahasia",
      },
    ],
  };
  const stdout = formatReport(report);
  const json = JSON.stringify(sanitize(report));
  assert.equal(stdout.includes("abc.def"), false);
  assert.equal(stdout.includes("mengantar"), false);
  assert.equal(stdout.includes("rahasia"), false);
  assert.match(stdout, /Bearer \(disembunyikan\)/);
  assert.match(stdout, /\(url disembunyikan\)/);
  assert.equal(json.includes("abc.def"), false);
  assert.equal(json.includes("mengantar"), false);
  assert.equal(formatReport(report), formatReport(sanitize(report) as SmokeReport));
  const source = fs.readFileSync(new URL("./run.ts", import.meta.url), "utf8");
  assert.match(source, /console\.log\(formatReport\(report\)\)/);
});

test("laporan menyembunyikan rahasia dan URL Mengantar", () => {
  const clean = sanitize({
    password: "jangan-cetak",
    note: "Bearer abc.def dan https://api.mengantar.id/v1/secret",
    nested: { authorization: "x", ok: true },
  }) as { password?: string; note: string; nested: { authorization?: string; ok: boolean } };
  assert.equal(clean.password, undefined);
  assert.equal(clean.nested.authorization, undefined);
  assert.equal(clean.nested.ok, true);
  assert.equal(clean.note.includes("abc.def"), false);
  assert.equal(clean.note.includes("mengantar"), false);
});

test("baseline S0 menyimpan angka Riz dan hasil smoke", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/migration/baseline-vercel.json");
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
    summary: { pass: number; fail: number; skip: number };
    login: { status: string; note: string };
    counts: {
      product: { total: number; active: number };
      warehouse: { total: number; active: number };
      pendingReturnBelumDiterima: { total: number; byWarehouse: Record<string, number> };
      capturedAt: string;
    };
    checks: Array<{ status: string }>;
  };
  assert.equal(raw.summary.fail, 0);
  assert.equal(raw.summary.pass, raw.checks.filter((item) => item.status === "pass").length);
  assert.equal(raw.login.status, "pending");
  assert.equal(raw.counts.product.total, 3838);
  assert.equal(raw.counts.product.active, 3740);
  assert.equal(raw.counts.warehouse.total, 3);
  assert.equal(raw.counts.warehouse.active, 3);
  assert.equal(raw.counts.pendingReturnBelumDiterima.total, 75);
  assert.deepEqual(raw.counts.pendingReturnBelumDiterima.byWarehouse, { Bogor: 4, Depok: 15, Kediri: 56 });
  assert.equal(raw.counts.capturedAt, "2026-11-26T02:08:39+07:00");
  const parsed = parseCountSnapshot(raw);
  assert.ok(parsed);
  assert.deepEqual(countDiffs(parsed, live()), []);
});

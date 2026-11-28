import fs from "node:fs";
import type { CheckResult, SmokeReport } from "./types";

const SECRET_KEY = /cookie|token|password|authorization|secret|set-cookie/i;

export function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) continue;
      out[key] = sanitize(item);
    }
    return out;
  }
  if (typeof value === "string") {
    return value
      .replace(/bearer\s+\S+/gi, "Bearer (disembunyikan)")
      .replace(/https?:\/\/\S*mengantar\S*/gi, "(url disembunyikan)");
  }
  return value;
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

export function formatReport(report: SmokeReport): string {
  const clean = sanitize(report) as SmokeReport;
  const lines = [
    `mode: ${clean.mode}`,
    `base: ${clean.base}`,
    `creds: ${clean.creds === "present" ? "ada" : "tidak ada"}`,
    `db: ${clean.db === "present" ? "ada" : "tidak ada"}`,
    "",
    `${pad("cek", 34)} ${pad("status", 6)} ${pad("http", 6)} ${pad("ms", 8)} catatan`,
  ];
  for (const check of clean.checks) {
    const http = check.httpStatus === null ? "-" : String(check.httpStatus);
    lines.push(
      `${pad(check.id, 34)} ${pad(check.status, 6)} ${pad(http, 6)} ${pad(String(check.ms), 8)} ${check.detail}`,
    );
  }
  const pass = clean.checks.filter((item) => item.status === "pass").length;
  const fail = clean.checks.filter((item) => item.status === "fail").length;
  const skip = clean.checks.filter((item) => item.status === "skip").length;
  lines.push("");
  lines.push(`ringkasan: ${pass} pass, ${fail} fail, ${skip} skip`);
  return lines.join("\n");
}

export function writeJson(path: string, report: SmokeReport): void {
  const clean = sanitize(report);
  fs.writeFileSync(path, `${JSON.stringify(clean, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

export function tally(checks: CheckResult[]): { pass: number; fail: number; skip: number } {
  return {
    pass: checks.filter((item) => item.status === "pass").length,
    fail: checks.filter((item) => item.status === "fail").length,
    skip: checks.filter((item) => item.status === "skip").length,
  };
}

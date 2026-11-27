export type CheckStatus = "pass" | "fail" | "skip";

export interface CheckResult {
  id: string;
  name: string;
  status: CheckStatus;
  httpStatus: number | null;
  ms: number;
  detail: string;
}

export type SmokeMode = "readonly" | "write";

export interface SmokeReport {
  base: string;
  mode: SmokeMode;
  startedAt: string;
  finishedAt: string;
  creds: "present" | "absent";
  db: "present" | "absent";
  checks: CheckResult[];
}

export interface CliArgs {
  base: string;
  mode: SmokeMode;
  jsonPath: string | null;
}

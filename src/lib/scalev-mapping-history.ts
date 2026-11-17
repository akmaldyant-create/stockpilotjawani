export type ScalevHistoryChoice = "new-only" | "all-history" | "from-date";

export type ScalevHistoryScope =
  | { kind: "omit" }
  | { kind: "set"; applyToHistory: boolean; applyFrom: Date | null }
  | { kind: "error"; error: string };

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseScalevApplyFrom(value: unknown): Date | null | "invalid" {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "invalid";
    const date = value.toISOString().slice(0, 10);
    return parseScalevApplyFrom(date);
  }
  if (typeof value !== "string") return "invalid";
  const match = DATE_PATTERN.exec(value.trim());
  if (!match) return "invalid";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) {
    return "invalid";
  }
  return date;
}

export function formatScalevApplyFrom(value: unknown): string | null {
  const parsed = parseScalevApplyFrom(value);
  if (parsed == null || parsed === "invalid") return null;
  return parsed.toISOString().slice(0, 10);
}

export function parseScalevHistoryScope(input: {
  applyToHistory?: unknown;
  applyFrom?: unknown;
}): ScalevHistoryScope {
  const historyProvided = input.applyToHistory !== undefined;
  const fromProvided = input.applyFrom !== undefined && input.applyFrom !== null && input.applyFrom !== "";
  if (!historyProvided && !fromProvided) return { kind: "omit" };
  if (!historyProvided || typeof input.applyToHistory !== "boolean") {
    return { kind: "error", error: "Pilihan koreksi pesanan lama tidak valid" };
  }
  const applyFrom = parseScalevApplyFrom(input.applyFrom);
  if (applyFrom === "invalid") {
    return { kind: "error", error: "Tanggal mulai harus berupa tanggal yang valid" };
  }
  if (!input.applyToHistory && applyFrom) {
    return { kind: "error", error: "Tanggal mulai hanya untuk koreksi pesanan lama" };
  }
  return { kind: "set", applyToHistory: input.applyToHistory, applyFrom };
}

export function payloadForScalevHistoryChoice(
  choice: ScalevHistoryChoice,
  fromDate: string,
): { ok: true; applyToHistory: boolean; applyFrom: string | null } | { ok: false; error: string } {
  if (choice === "new-only") return { ok: true, applyToHistory: false, applyFrom: null };
  if (choice === "all-history") return { ok: true, applyToHistory: true, applyFrom: null };
  const parsed = parseScalevHistoryScope({ applyToHistory: true, applyFrom: fromDate });
  if (parsed.kind !== "set" || !parsed.applyFrom) {
    return {
      ok: false,
      error: parsed.kind === "error" ? parsed.error : "Tanggal mulai harus berupa tanggal yang valid",
    };
  }
  return { ok: true, applyToHistory: true, applyFrom: parsed.applyFrom.toISOString().slice(0, 10) };
}

export function historyFieldsForSave(
  mode: "replace" | "append",
  choice: ScalevHistoryChoice,
  fromDate: string,
): { ok: true; fields?: { applyToHistory: boolean; applyFrom: string | null } } | { ok: false; error: string } {
  const payload = payloadForScalevHistoryChoice(choice, fromDate);
  if (!payload.ok) return payload;
  // Append (tambah SKU) dengan "hanya pesanan baru" tidak boleh menimpa
  // applyToHistory/applyFrom yang sudah tersimpan di baris lain item yang sama.
  if (mode === "append" && !payload.applyToHistory) return { ok: true };
  return {
    ok: true,
    fields: { applyToHistory: payload.applyToHistory, applyFrom: payload.applyFrom },
  };
}

export function scalevHistoryColumns(scope: ScalevHistoryScope): {
  applyToHistory?: boolean;
  applyFrom?: Date | null;
} {
  if (scope.kind !== "set") return {};
  return { applyToHistory: scope.applyToHistory, applyFrom: scope.applyFrom };
}

export function shouldAskScalevHistory(input: {
  channel: string;
  itemName: string;
  replacedItemNames: Iterable<string>;
  existingItemNames: Iterable<string>;
}): boolean {
  if (input.channel !== "scalev" && input.channel !== "mengantar") return false;
  for (const name of input.replacedItemNames) {
    if (name === input.itemName) return true;
  }
  for (const name of input.existingItemNames) {
    if (name === input.itemName) return true;
  }
  return false;
}

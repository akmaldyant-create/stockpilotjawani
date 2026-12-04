export function formatDate(d: string | null, includeYear = true) {
  if (!d) return "-";
  const opts: Intl.DateTimeFormatOptions = includeYear
    ? { day: "numeric", month: "short", year: "numeric" }
    : { day: "numeric", month: "short" };
  return new Date(d).toLocaleDateString("id-ID", opts);
}

export function formatRp(n: number) {
  return new Intl.NumberFormat("id-ID").format(Math.round(n));
}

export function formatRpCompact(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const abs = Math.abs(Math.round(n));
  if (abs === 0) return "0";
  const sign = n < 0 ? "-" : "";

  const formatScaled = (divisor: number, suffix: string) => {
    const fixed = (abs / divisor).toFixed(1).replace(/\.0$/, "").replace(".", ",");
    return `${sign}${fixed}${suffix}`;
  };

  if (abs >= 999_500_000) {
    return formatScaled(1_000_000_000, "M");
  }
  if (abs >= 999_500) {
    return formatScaled(1_000_000, "jt");
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)}rb`;
  }
  return `${sign}${abs}`;
}

export function formatRpCurrency(n: number, compact = false): string {
  if (!Number.isFinite(n)) return "Rp 0";
  const rounded = Math.round(n);
  const abs = Math.abs(rounded);
  const formatted = compact ? formatRpCompact(abs) : formatRp(abs);
  return rounded < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

export function todayStr() {
  return new Date().toISOString().split("T")[0];
}

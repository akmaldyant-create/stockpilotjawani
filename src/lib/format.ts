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

export function todayStr() {
  return new Date().toISOString().split("T")[0];
}

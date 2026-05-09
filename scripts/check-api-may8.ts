/**
 * Cek API Mengantar: berapa banyak resi RTS dengan lastStatusChange tanggal 8 Mei?
 * Dan apa pod_code-nya?
 */
export {};

interface MengantarOrder {
  cnote_no: string;
  pod_code?: string;
  status?: string;
  lastStatusChange?: string;
  SHIPPER_NAME?: string;
  GOODS_DESC?: string;
}

interface Resp { success: boolean; data: MengantarOrder[] }

async function fetchAll(baseUrl: string, apiKey: string, category: string, start: Date, end: Date) {
  const all: MengantarOrder[] = [];
  for (let page = 1; page <= 200; page++) {
    const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
    url.searchParams.set("category", category);
    url.searchParams.set("page", String(page));
    url.searchParams.set("size", "50");
    url.searchParams.set("dateRange", JSON.stringify({ startDate: start.toISOString(), endDate: end.toISOString() }));
    const res = await fetch(url.toString(), { method: "GET", cache: "no-store" });
    if (!res.ok) break;
    const json = (await res.json()) as Resp;
    if (!json.success) break;
    if (json.data.length === 0) break;
    all.push(...json.data);
  }
  return all;
}

async function main() {
  const apiKey = process.env.MENGANTAR_API_KEY!;
  const baseUrl = process.env.MENGANTAR_BASE_URL!;
  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() - 14);

  const orders = await fetchAll(baseUrl, apiKey, "rts", start, now);
  console.log(`\nTotal RTS 14 hari terakhir: ${orders.length}`);

  // Group by date (UTC) of lastStatusChange
  const byDate = new Map<string, Map<string, number>>(); // date -> pod_code -> count
  for (const o of orders) {
    if (!o.lastStatusChange) continue;
    const d = new Date(o.lastStatusChange);
    if (isNaN(d.getTime())) continue;
    // Date in WIB (since Mengantar tag Z but actually WIB)
    const dateStr = d.toISOString().slice(0, 10); // raw value (WIB karena Z marker palsu)
    const pod = o.pod_code ?? "(none)";
    const inner = byDate.get(dateStr) ?? new Map<string, number>();
    inner.set(pod, (inner.get(pod) ?? 0) + 1);
    byDate.set(dateStr, inner);
  }

  const sortedDates = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  console.log(`\nBreakdown by tanggal (WIB) lastStatusChange × pod_code:`);
  for (const [date, pods] of sortedDates) {
    const total = [...pods.values()].reduce((s, c) => s + c, 0);
    console.log(`  ${date}: ${total} resi  ${[...pods.entries()].map(([k, v]) => `${k}=${v}`).join("  ")}`);
  }

  console.log(`\n\nDetail resi tanggal 2026-05-08:`);
  const may8 = orders.filter((o) => {
    if (!o.lastStatusChange) return false;
    return o.lastStatusChange.startsWith("2026-05-08");
  });
  for (const o of may8) {
    const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
    console.log(`  resi=${resi}`);
    console.log(`    pod_code=${o.pod_code}  status=${o.status}  lastStatusChange=${o.lastStatusChange}`);
    console.log(`    SHIPPER_NAME=${o.SHIPPER_NAME}`);
    console.log(`    GOODS_DESC=${o.GOODS_DESC}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

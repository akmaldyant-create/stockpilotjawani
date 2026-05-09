/**
 * Cek pattern retur Lion Parcel: pod_code, status, history.
 * Lion punya 16 entries di category=rts dengan pod_code "POD" tapi status mixed
 * (DELIVERED + RTS). Coba lihat per resi seperti apa.
 */
export {};

interface History { date: string; desc: string; code: string; }
interface Order {
  cnote_no: string;
  courier?: string;
  pod_code?: string;
  status?: string;
  history?: History[];
  lastStatusChange?: string;
  SHIPPER_NAME?: string;
}
interface Resp { success: boolean; data: Order[] }

async function fetchAll(baseUrl: string, apiKey: string, category: string, start: Date, end: Date) {
  const all: Order[] = [];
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

async function fetchOne(baseUrl: string, apiKey: string, resi: string): Promise<Order | null> {
  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("tracking_id", resi);
  const res = await fetch(url.toString());
  const json = await res.json();
  return json.data?.[0] ?? null;
}

async function main() {
  const apiKey = process.env.MENGANTAR_API_KEY!;
  const baseUrl = process.env.MENGANTAR_BASE_URL!;
  const now = new Date();
  const r90 = new Date(now); r90.setDate(r90.getDate() - 90);

  // Lion muncul di banyak kategori, fokus pada status=RTS aja
  console.log("Cari Lion dengan status=RTS dari kategori rts:");
  const rtsAll = await fetchAll(baseUrl, apiKey, "rts", r90, now);
  const lionRts = rtsAll.filter((o) => o.courier === "lion" && o.status === "RTS");
  console.log(`  Total Lion status=RTS: ${lionRts.length}\n`);

  for (const o of lionRts) {
    const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
    const full = await fetchOne(baseUrl, apiKey, resi);
    if (!full) continue;
    const hist = full.history ?? [];
    console.log(`\n=== ${resi} ===`);
    console.log(`pod_code=${full.pod_code}  status=${full.status}  shipper=${full.SHIPPER_NAME}`);
    console.log(`Full history (${hist.length} events):`);
    for (const h of hist) {
      console.log(`  ${h.date}  [${h.code}]  ${h.desc}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

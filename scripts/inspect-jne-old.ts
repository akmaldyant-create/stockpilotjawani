/**
 * Cek JNE retur yang udah lama (CR1 > 14 hari lalu) — apa pattern terakhir history-nya
 * saat paket sudah sampai shipper.
 */
export {};

interface History {
  date: string;
  desc: string;
  code: string;
}

interface Order {
  cnote_no: string;
  courier?: string;
  pod_code?: string;
  status?: string;
  history?: History[];
  cnote_no_fwd?: string;
  cnote_no_rts?: string;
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

  // Ambil JNE R10 paling tua (sudah 30+ hari di RTS)
  const all = await fetchAll(baseUrl, apiKey, "rts", r90, now);
  const jneR10 = all
    .filter((o) => o.courier === "JNE" && o.pod_code === "R10")
    .sort((a, b) => new Date((a as { lastStatusChange?: string }).lastStatusChange ?? "").getTime() - new Date((b as { lastStatusChange?: string }).lastStatusChange ?? "").getTime())
    .slice(0, 3);

  console.log(`\n3 JNE R10 paling tua dari 90 hari:`);
  for (const o of jneR10) {
    const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
    const full = await fetchOne(baseUrl, apiKey, resi);
    if (!full) continue;
    const hist = full.history ?? [];
    console.log(`\n=== ${resi} (pod_code=${full.pod_code}) ===`);
    console.log(`cnote_no_fwd=${full.cnote_no_fwd}  cnote_no_rts=${full.cnote_no_rts}`);
    console.log(`Last 7 events:`);
    for (const h of hist.slice(-7)) {
      console.log(`  ${h.date}  [${h.code}]  ${h.desc}`);
    }
  }

  // Cari JNE di category lain yang mungkin "sampai shipper"
  console.log(`\n\nFetch category=delivered (cek JNE retur yang sudah final):`);
  const delivered = await fetchAll(baseUrl, apiKey, "delivered", r90, now);
  const jneDelivered = delivered.filter((o) => o.courier === "JNE").slice(0, 3);
  console.log(`Total delivered JNE: ${delivered.filter((o) => o.courier === "JNE").length}`);
  for (const o of jneDelivered) {
    const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
    const full = await fetchOne(baseUrl, apiKey, resi);
    if (!full) continue;
    const hist = full.history ?? [];
    console.log(`\n=== ${resi} (pod_code=${full.pod_code}) status=${full.status} ===`);
    console.log(`Last 5 events:`);
    for (const h of hist.slice(-5)) {
      console.log(`  ${h.date}  [${h.code}]  ${h.desc}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

/**
 * Analisa code R0x di history JNE retur — apa artinya masing2 dan mana yang sampai gudang.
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

  // Ambil JNE resi paling tua (high chance sudah completion cycle)
  console.log("Fetch JNE RTS list…");
  const all = await fetchAll(baseUrl, apiKey, "rts", r90, now);
  const jne = all.filter((o) => o.courier === "JNE") as (Order & { SHIPPER_NAME?: string })[];
  console.log(`  Total JNE RTS: ${jne.length}`);

  // Group by shipper biar variety
  const byShipper = new Map<string, typeof jne>();
  for (const o of jne) {
    const ship = o.SHIPPER_NAME ?? "(unknown)";
    const arr = byShipper.get(ship) ?? [];
    arr.push(o);
    byShipper.set(ship, arr);
  }

  console.log(`\nShippers di JNE RTS:`);
  for (const [ship, arr] of byShipper) console.log(`  ${ship}: ${arr.length}`);

  // Sort each shipper's list oldest first, ambil top 50 per shipper
  const sample: typeof jne = [];
  for (const [, arr] of byShipper) {
    arr.sort((a, b) => new Date(a.lastStatusChange ?? "").getTime() - new Date(b.lastStatusChange ?? "").getTime());
    sample.push(...arr.slice(0, 50));
  }
  console.log(`\nFetching ${sample.length} tracking_id (50 oldest per shipper)…\n`);
  // Group by last R0x code, plus shipper info
  const byCode = new Map<string, { count: number; samples: { resi: string; date: string; desc: string; shipper: string }[] }>();
  let noRCount = 0;
  for (const o of sample) {
    const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
    const full = await fetchOne(baseUrl, apiKey, resi);
    if (!full) continue;
    const hist = full.history ?? [];
    // Cari history events dengan code R0x (R01-R09)
    const rEvents = hist.filter((h) => /^R0\d$/i.test(h.code));
    if (rEvents.length === 0) {
      noRCount++;
      continue;
    }
    const lastR = rEvents[rEvents.length - 1];
    const cell = byCode.get(lastR.code) ?? { count: 0, samples: [] };
    cell.count++;
    if (cell.samples.length < 10) {
      cell.samples.push({ resi, date: lastR.date, desc: lastR.desc, shipper: o.SHIPPER_NAME ?? "?" });
    }
    byCode.set(lastR.code, cell);
  }

  console.log(`Hasil dari ${sample.length} JNE RTS sample:`);
  console.log(`  Tidak ada R0x di history: ${noRCount} (paket masih in-transit, belum sampai shipper)`);
  console.log(`  Punya R0x event: ${sample.length - noRCount}\n`);

  for (const [code, stats] of [...byCode.entries()].sort()) {
    console.log(`\n=== ${code} (${stats.count} resi) ===`);
    for (const s of stats.samples) {
      console.log(`  ${s.resi}  ${s.date}  shipper=${s.shipper}  desc="${s.desc}"`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

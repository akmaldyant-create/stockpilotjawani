/**
 * Audit semua pod_code yang muncul di kategori RTS API Mengantar (90 hari).
 * Tujuan: identifikasi pod_code yang "benar-benar sampai gudang" supaya filter
 * ALLOWED_POD_CODES akurat.
 */
export {};

interface MengantarOrder {
  cnote_no: string;
  pod_code?: string;
  status?: string;
  lastStatusChange?: string;
  SHIPPER_NAME?: string;
  GOODS_DESC?: string;
  createdAt?: string;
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
  const r90 = new Date(now); r90.setDate(r90.getDate() - 90);

  console.log(`\nFetching RTS 90 hari…`);
  const rts = await fetchAll(baseUrl, apiKey, "rts", r90, now);
  console.log(`  Total: ${rts.length} orders\n`);

  // Group by pod_code
  type Stats = { count: number; statuses: Set<string>; samples: MengantarOrder[]; shippers: Set<string> };
  const byPod = new Map<string, Stats>();
  for (const o of rts) {
    const pod = o.pod_code ?? "(none)";
    const s = byPod.get(pod) ?? { count: 0, statuses: new Set(), samples: [], shippers: new Set() };
    s.count++;
    if (o.status) s.statuses.add(o.status);
    if (o.SHIPPER_NAME) s.shippers.add(o.SHIPPER_NAME);
    if (s.samples.length < 3) s.samples.push(o);
    byPod.set(pod, s);
  }

  console.log(`Pod codes found in category=rts (sorted by frequency):\n`);
  console.log("POD_CODE".padEnd(25) + "COUNT".padStart(6) + "  STATUS".padEnd(30) + "  HAVANA SHIPPER?");
  console.log("-".repeat(90));
  const allowedNow = new Set(["R10", "402", "RETURN TO SHIPPER", "Return POD Scan", "Returned to Sender"]);
  const sorted = [...byPod.entries()].sort((a, b) => b[1].count - a[1].count);
  for (const [pod, stats] of sorted) {
    const havana = [...stats.shippers].filter((s) => s.toUpperCase().includes("HAVANA")).length;
    const allowed = allowedNow.has(pod) ? " ✅" : " ❌";
    const statuses = [...stats.statuses].slice(0, 3).join("|");
    console.log(
      `${pod.slice(0, 23).padEnd(25)}${String(stats.count).padStart(6)}${allowed}  ${statuses.padEnd(28)}  ${havana}/${stats.shippers.size} havana`
    );
  }

  console.log(`\n\nDetail sample untuk tiap pod_code:`);
  for (const [pod, stats] of sorted) {
    console.log(`\n=== ${pod} (${stats.count} resi) ===`);
    console.log(`  status values: ${[...stats.statuses].join(", ")}`);
    console.log(`  shippers (first 5): ${[...stats.shippers].slice(0, 5).join(" | ")}`);
    for (const s of stats.samples) {
      const resi = (s.cnote_no ?? "").replace(/^'/, "").trim();
      console.log(`  ${resi}  status=${s.status}  lastStatusChange=${s.lastStatusChange}  shipper=${s.SHIPPER_NAME}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

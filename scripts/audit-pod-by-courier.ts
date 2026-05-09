/**
 * Audit pod_code per courier biar bisa identifikasi mapping "sampai gudang" per ekspedisi.
 */
export {};

interface MengantarOrder {
  cnote_no: string;
  pod_code?: string;
  status?: string;
  courier?: string;
  lastStatusChange?: string;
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

  console.log(`Fetching RTS 90 hari…`);
  const rts = await fetchAll(baseUrl, apiKey, "rts", r90, now);
  console.log(`  Total: ${rts.length} orders\n`);

  // Group by courier × pod_code
  const matrix = new Map<string, Map<string, { count: number; samples: string[]; statuses: Set<string> }>>();
  for (const o of rts) {
    const courier = o.courier ?? "(none)";
    const pod = o.pod_code ?? "(none)";
    const inner = matrix.get(courier) ?? new Map();
    const cell = inner.get(pod) ?? { count: 0, samples: [], statuses: new Set<string>() };
    cell.count++;
    if (o.status) cell.statuses.add(o.status);
    if (cell.samples.length < 3) {
      const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
      cell.samples.push(resi);
    }
    inner.set(pod, cell);
    matrix.set(courier, inner);
  }

  console.log(`Pod codes per courier (sorted by frequency):\n`);
  for (const [courier, pods] of [...matrix.entries()].sort((a, b) => {
    const aSum = [...a[1].values()].reduce((s, c) => s + c.count, 0);
    const bSum = [...b[1].values()].reduce((s, c) => s + c.count, 0);
    return bSum - aSum;
  })) {
    const total = [...pods.values()].reduce((s, c) => s + c.count, 0);
    console.log(`\n=== ${courier} (${total} orders) ===`);
    for (const [pod, cell] of [...pods.entries()].sort((a, b) => b[1].count - a[1].count)) {
      const statuses = [...cell.statuses].join("|");
      console.log(`  ${pod.padEnd(25)} ${String(cell.count).padStart(5)}  status=${statuses.padEnd(20)}  samples: ${cell.samples.join(", ")}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

/**
 * Cek resi RTS dari API Mengantar yang lastStatusChange di tanggal tertentu (default: 2026-04-08).
 * Output: tabel resi + pod_code (status) + lastStatusChange + shipper + goods.
 *
 * Run: npx tsx --env-file=.env scripts/check-stale-rts.ts [YYYY-MM-DD]
 */
export {};

interface MengantarOrder {
  cnote_no: string;
  GOODS_DESC?: string;
  SHIPPER_NAME?: string;
  pod_code?: string;
  status?: string;
  lastStatusChange?: string;
  createdAt?: string;
}

interface MengantarResponse {
  success: boolean;
  data: MengantarOrder[];
}

async function fetchAllPages(
  baseUrl: string,
  apiKey: string,
  category: string,
  startDate: Date,
  endDate: Date
): Promise<MengantarOrder[]> {
  const all: MengantarOrder[] = [];
  for (let page = 1; page <= 200; page++) {
    const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
    url.searchParams.set("category", category);
    url.searchParams.set("page", String(page));
    url.searchParams.set("size", "50");
    url.searchParams.set("dateRange", JSON.stringify({
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
    }));
    const res = await fetch(url.toString(), { method: "GET", cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Mengantar API ${category} ${res.status}: ${await res.text().catch(() => "")}`);
    }
    const json = (await res.json()) as MengantarResponse;
    if (!json.success) throw new Error(`Mengantar ${category} returned success=false`);
    const data = json.data ?? [];
    if (data.length === 0) break;
    all.push(...data);
  }
  return all;
}

function isoDateOnly(d: Date | string | undefined): string {
  if (!d) return "";
  return new Date(d).toISOString().slice(0, 10);
}

async function main() {
  const arg = process.argv[2] ?? "2026-04-08";
  const targetDate = arg; // YYYY-MM-DD

  const apiKey = process.env.MENGANTAR_API_KEY;
  const baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) {
    console.error("MENGANTAR_API_KEY / MENGANTAR_BASE_URL belum di-set di env.");
    console.error("Coba: npx tsx --env-file=.env scripts/check-stale-rts.ts");
    process.exit(1);
  }

  // Range fetch: 90 hari terakhir biar nyangkup tanggal target
  const now = new Date();
  const apiStart = new Date(now);
  apiStart.setDate(apiStart.getDate() - 90);

  console.log(`\nFetch RTS dari Mengantar (range 90 hari)…`);
  const rts = await fetchAllPages(baseUrl, apiKey, "rts", apiStart, now);
  console.log(`  Total RTS dapat: ${rts.length}`);

  const matched = rts.filter((o) => isoDateOnly(o.lastStatusChange) === targetDate);
  console.log(`  Yang lastStatusChange = ${targetDate}: ${matched.length}\n`);

  if (matched.length === 0) {
    console.log("Tidak ada resi RTS dengan lastStatusChange di tanggal itu.");
    return;
  }

  // Group by pod_code biar gampang dibaca
  const byPod = new Map<string, MengantarOrder[]>();
  for (const o of matched) {
    const k = o.pod_code ?? "(kosong)";
    const arr = byPod.get(k) ?? [];
    arr.push(o);
    byPod.set(k, arr);
  }

  console.log("Breakdown by pod_code (status terakhir):");
  for (const [pod, orders] of [...byPod.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${pod.padEnd(25)} : ${orders.length} resi`);
  }
  console.log();

  console.log(
    "RESI".padEnd(20) +
      "POD_CODE".padEnd(25) +
      "LAST_STATUS_CHANGE".padEnd(22) +
      "SHIPPER".padEnd(20) +
      "GOODS"
  );
  console.log("-".repeat(140));
  for (const o of matched) {
    const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
    console.log(
      resi.padEnd(20) +
        (o.pod_code ?? "-").padEnd(25) +
        (o.lastStatusChange ?? "-").slice(0, 19).padEnd(22) +
        (o.SHIPPER_NAME ?? "-").slice(0, 18).padEnd(20) +
        (o.GOODS_DESC ?? "-").slice(0, 60)
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

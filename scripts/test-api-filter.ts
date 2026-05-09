/**
 * Test berbagai parameter filter API Mengantar untuk lihat behavior-nya.
 */
export {};

interface MengantarOrder {
  cnote_no: string;
  pod_code?: string;
  lastStatusChange?: string;
  createdAt?: string;
}

async function fetchOnce(baseUrl: string, apiKey: string, extraParams: Record<string, string>) {
  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("category", "rts");
  url.searchParams.set("page", "1");
  url.searchParams.set("size", "50");
  for (const [k, v] of Object.entries(extraParams)) url.searchParams.set(k, v);
  const res = await fetch(url.toString(), { method: "GET", cache: "no-store" });
  if (!res.ok) return { ok: false, status: res.status, body: await res.text() };
  const json = await res.json() as { success: boolean; data: MengantarOrder[] };
  return { ok: true, count: json.data?.length ?? 0, sample: json.data?.slice(0, 3) ?? [] };
}

async function main() {
  const apiKey = process.env.MENGANTAR_API_KEY!;
  const baseUrl = process.env.MENGANTAR_BASE_URL!;
  const now = new Date();
  const r30 = new Date(now); r30.setDate(r30.getDate() - 30);
  const r90 = new Date(now); r90.setDate(r90.getDate() - 90);

  const drangeWide = JSON.stringify({ startDate: r90.toISOString(), endDate: now.toISOString() });
  const drangeNarrow = JSON.stringify({ startDate: r30.toISOString(), endDate: now.toISOString() });

  console.log("\n--- Test 1: dateRange 30 days, no_update_after_hour=24 ---");
  let r = await fetchOnce(baseUrl, apiKey, { dateRange: drangeNarrow, no_update_after_hour: "24" });
  console.log(JSON.stringify(r, null, 2).slice(0, 500));

  console.log("\n--- Test 2: dateRange 30 days, no_update_after_hour=2 ---");
  r = await fetchOnce(baseUrl, apiKey, { dateRange: drangeNarrow, no_update_after_hour: "2" });
  console.log(JSON.stringify(r, null, 2).slice(0, 500));

  console.log("\n--- Test 3: dateRange 90 days no filter ---");
  r = await fetchOnce(baseUrl, apiKey, { dateRange: drangeWide });
  console.log(`count=${r.ok ? r.count : "ERR"}`);
  if (r.ok && r.sample) {
    for (const o of r.sample) {
      console.log(`  ${o.cnote_no}  createdAt=${o.createdAt}  lastStatusChange=${o.lastStatusChange}  pod=${o.pod_code}`);
    }
  }

  console.log("\n--- Test 4: dateRange 30 days no filter ---");
  r = await fetchOnce(baseUrl, apiKey, { dateRange: drangeNarrow });
  console.log(`count=${r.ok ? r.count : "ERR"}`);

  // Test pagination behavior
  console.log("\n--- Test 5: dateRange 30 days, FULL PAGINATION ---");
  let totalPages = 0;
  let totalCount = 0;
  for (let page = 1; page <= 50; page++) {
    const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
    url.searchParams.set("category", "rts");
    url.searchParams.set("page", String(page));
    url.searchParams.set("size", "50");
    url.searchParams.set("dateRange", drangeNarrow);
    const t = Date.now();
    const res = await fetch(url.toString(), { method: "GET", cache: "no-store" });
    const elapsed = Date.now() - t;
    if (!res.ok) { console.log(`  page ${page}: HTTP ${res.status} (${elapsed}ms)`); break; }
    const json = await res.json() as { success: boolean; data: MengantarOrder[] };
    const c = json.data?.length ?? 0;
    if (c === 0) { console.log(`  page ${page}: 0 results — stop (${elapsed}ms)`); break; }
    totalPages = page;
    totalCount += c;
    console.log(`  page ${page}: ${c} results (${elapsed}ms)`);
  }
  console.log(`Total: ${totalCount} orders in ${totalPages} pages`);
}

main().catch((e) => { console.error(e); process.exit(1); });

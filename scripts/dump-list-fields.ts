/**
 * Dump 1 entry dari category=rts dengan SEMUA field — lihat apa yang available di list endpoint.
 */
export {};

async function main() {
  const apiKey = process.env.MENGANTAR_API_KEY!;
  const baseUrl = process.env.MENGANTAR_BASE_URL!;
  const now = new Date();
  const r30 = new Date(now); r30.setDate(r30.getDate() - 30);

  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("category", "rts");
  url.searchParams.set("page", "1");
  url.searchParams.set("size", "5");
  url.searchParams.set("dateRange", JSON.stringify({ startDate: r30.toISOString(), endDate: now.toISOString() }));
  const res = await fetch(url.toString());
  const json = await res.json();
  if (json.data?.[0]) {
    console.log(JSON.stringify(json.data[0], null, 2));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

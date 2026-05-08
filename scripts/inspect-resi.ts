/**
 * Cek satu resi spesifik di API Mengantar (semua kategori) untuk diagnosa.
 * Run: MENGANTAR_API_KEY=... MENGANTAR_BASE_URL=... npx tsx scripts/inspect-resi.ts <resi>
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
    if (!res.ok) break;
    const json = (await res.json()) as MengantarResponse;
    if (!json.success) break;
    const data = json.data ?? [];
    if (data.length === 0) break;
    all.push(...data);
  }
  return all;
}

async function main() {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: npx tsx scripts/inspect-resi.ts <resi>");
    process.exit(1);
  }
  const apiKey = process.env.MENGANTAR_API_KEY;
  const baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) {
    console.error("MENGANTAR_API_KEY / MENGANTAR_BASE_URL belum di-set di env.");
    process.exit(1);
  }

  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() - 90);

  for (const cat of ["rts", "pending_pickup", "delivered"]) {
    const orders = await fetchAllPages(baseUrl, apiKey, cat, start, now);
    const hit = orders.find((o) => (o.cnote_no ?? "").replace(/^'/, "").trim() === target);
    if (hit) {
      console.log(`\n[${cat}] FOUND:`);
      console.log(JSON.stringify({
        cnote_no: hit.cnote_no,
        pod_code: hit.pod_code,
        status: hit.status,
        lastStatusChange: hit.lastStatusChange,
        createdAt: hit.createdAt,
        SHIPPER_NAME: hit.SHIPPER_NAME,
        GOODS_DESC: hit.GOODS_DESC,
      }, null, 2));
    } else {
      console.log(`[${cat}] not found`);
    }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });

/**
 * Fetch satu resi pakai tracking_id (returns full order with status history).
 */
export {};

async function main() {
  const apiKey = process.env.MENGANTAR_API_KEY!;
  const baseUrl = process.env.MENGANTAR_BASE_URL!;
  const resi = process.argv[2] ?? "3067662600273107"; // CR1 sample

  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("tracking_id", resi);
  const res = await fetch(url.toString());
  const json = await res.json();
  console.log(JSON.stringify(json, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });

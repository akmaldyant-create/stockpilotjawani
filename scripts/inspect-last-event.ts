/**
 * Untuk tiap sample resi, fetch tracking_id dan tampilkan event terakhir.
 * Tujuan: identifikasi pattern "sampai gudang" per ekspedisi.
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

  // Sample resi untuk verify mapping per ekspedisi.
  // Dipilih yang TUA biar status retur sudah final / sampai shipper.
  const samples: { courier: string; resi: string }[] = [
    { courier: "JNE R10 (lama)", resi: "3067662600273107" }, // CR1 case sudah dicek
    { courier: "JT 402", resi: "JO0322466042" },
    { courier: "JT 402 lama", resi: "JO0321661832" },
    { courier: "SiCepat RETURN TO SHIPPER", resi: "999013803695" },
    { courier: "lion POD", resi: "C1DEBBHO" },
    { courier: "iDexpress Return POD Scan", resi: "IDE7003257533660" },
    { courier: "Ninja Returned to Sender", resi: "NXMMF000009506833" },
  ];

  for (const s of samples) {
    const order = await fetchOne(baseUrl, apiKey, s.resi);
    if (!order) { console.log(`\n${s.courier} ${s.resi}: NOT FOUND`); continue; }
    console.log(`\n=== ${s.courier} ${s.resi} ===`);
    console.log(`courier=${order.courier}  pod_code=${order.pod_code}  status=${order.status}`);
    const hist = order.history ?? [];
    console.log(`Last 5 events:`);
    for (const h of hist.slice(-5)) {
      console.log(`  ${h.date}  [${h.code}]  ${h.desc}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

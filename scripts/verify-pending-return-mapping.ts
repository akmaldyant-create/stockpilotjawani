/**
 * Verify: dari resi yang ada di PendingReturn (receivedAt=null), berapa yang
 * sesuai mapping "sampai gudang" baru, berapa yang tidak (= harus di-skip kalau
 * pakai mapping baru).
 *
 * Mapping baru:
 *   J&T:        pod_code = "402"
 *   SiCepat:    pod_code = "RETURN TO SHIPPER"
 *   iDexpress:  pod_code = "Return POD Scan"
 *   Ninja:      pod_code = "Returned to Sender"
 *   JNE:        pod_code = "R10"
 *   Lion:       pod_code = "POD" AND status = "RTS"
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

interface MengantarOrder {
  cnote_no: string;
  courier?: string;
  pod_code?: string;
  status?: string;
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

function isAtWarehouseNewMapping(o: { courier?: string; pod_code?: string; status?: string }): { ok: boolean; reason: string } {
  const c = o.courier ?? "";
  const p = o.pod_code ?? "";
  const s = o.status ?? "";

  if (c === "JT" && p === "402") return { ok: true, reason: "J&T 402" };
  if (c === "SiCepat" && p === "RETURN TO SHIPPER") return { ok: true, reason: "SiCepat RETURN TO SHIPPER" };
  if (c === "iDexpress" && p === "Return POD Scan") return { ok: true, reason: "iDexpress Return POD Scan" };
  if (c === "Ninja" && p === "Returned to Sender") return { ok: true, reason: "Ninja Returned to Sender" };
  if (c === "JNE" && p === "R10") return { ok: true, reason: "JNE R10" };
  if (c === "lion" && p === "POD" && s === "RTS") return { ok: true, reason: "Lion POD+RTS" };

  return { ok: false, reason: `${c}|${p}|${s}` };
}

async function main() {
  const apiKey = process.env.MENGANTAR_API_KEY!;
  const baseUrl = process.env.MENGANTAR_BASE_URL!;
  const now = new Date();
  const r60 = new Date(now); r60.setDate(r60.getDate() - 60);

  console.log("Fetch API RTS 60 hari…");
  const rts = await fetchAll(baseUrl, apiKey, "rts", r60, now);
  console.log(`  Total RTS: ${rts.length}\n`);

  const apiByResi = new Map<string, MengantarOrder>();
  for (const o of rts) {
    const resi = (o.cnote_no ?? "").replace(/^'/, "").trim();
    if (resi) apiByResi.set(resi, o);
  }

  console.log("Query DB: PendingReturn (receivedAt=null) channel=mengantar…");
  const pending = await prisma.pendingReturn.findMany({
    where: { receivedAt: null, channel: "mengantar" },
    select: { id: true, resi: true },
  });
  console.log(`  Total: ${pending.length}\n`);

  let matchNew = 0;
  let mismatchNew = 0;
  let notInApi = 0;
  const reasonStats = new Map<string, number>();
  const mismatchSamples: { resi: string; reason: string }[] = [];

  for (const p of pending) {
    const apiOrder = apiByResi.get(p.resi);
    if (!apiOrder) {
      notInApi++;
      continue;
    }
    const v = isAtWarehouseNewMapping(apiOrder);
    if (v.ok) {
      matchNew++;
      reasonStats.set(v.reason, (reasonStats.get(v.reason) ?? 0) + 1);
    } else {
      mismatchNew++;
      reasonStats.set(`MISMATCH: ${v.reason}`, (reasonStats.get(`MISMATCH: ${v.reason}`) ?? 0) + 1);
      if (mismatchSamples.length < 10) {
        mismatchSamples.push({ resi: p.resi, reason: v.reason });
      }
    }
  }

  console.log(`Hasil verifikasi PendingReturn (${pending.length} total):`);
  console.log(`  ✅ Sesuai mapping baru: ${matchNew}`);
  console.log(`  ❌ TIDAK sesuai mapping baru: ${mismatchNew}`);
  console.log(`  ⚠️  Tidak ada di API: ${notInApi} (mungkin sudah hilang dari pipeline RTS)\n`);

  console.log(`Breakdown by reason:`);
  for (const [reason, count] of [...reasonStats.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${reason.padEnd(40)} : ${count}`);
  }

  if (mismatchSamples.length > 0) {
    console.log(`\nSample 10 resi MISMATCH (akan di-skip kalau pakai mapping baru):`);
    for (const s of mismatchSamples) {
      console.log(`  ${s.resi}  → ${s.reason}`);
    }
  }

  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });

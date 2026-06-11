// Targeted single-resi ingest — bypass fetch RTS yang rapuh. Pakai DETAIL endpoint
// (reliable single-record) lalu create PendingReturn via Prisma (logika cocok rts-sync).
// Jalankan: npx tsx --env-file=.env --env-file=.env.local scripts/mac-sync/ingest-one-resi.ts <resi>
import { prisma } from "../../src/lib/prisma";
import { parseOriginToWarehouse } from "../../src/lib/stock-mutation";

const RESI = process.argv[2] ?? "3067662600340369";

// mirror rts-sync isReturnAtWarehouse
function isReturnAtWarehouse(o: { courier?: string; pod_code?: string; status?: string }) {
  const c = o.courier ?? "", p = o.pod_code ?? "", s = o.status ?? "";
  if (c === "JT" && p === "402") return true;
  if (c === "SiCepat" && p === "RETURN TO SHIPPER") return true;
  if (c === "iDexpress" && p === "Return POD Scan") return true;
  if (c === "Ninja" && p === "Returned to Sender") return true;
  if (c === "JNE" && p === "R10") return true;
  if (c === "lion" && p === "POD" && s === "RTS") return true;
  return false;
}
function parseSingleProduct(desc: string) {
  const m = desc.match(/\((\d+)\s*Pcs\)\s*$/i);
  if (m) return { name: desc.slice(0, m.index!).trim(), qty: parseInt(m[1]) };
  return { name: desc.trim(), qty: 1 };
}
function parseGoods(desc: string) {
  if (!desc.trim()) return [];
  const segs: string[] = []; let rem = desc;
  while (rem.length) {
    const m = rem.match(/\(\d+\s*Pcs\)\s*,\s*/i);
    if (m && m.index !== undefined) {
      segs.push(rem.slice(0, m.index + m[0].trimEnd().length).replace(/,\s*$/, "").trim());
      rem = rem.slice(m.index + m[0].length).trim();
    } else { segs.push(rem.trim()); break; }
  }
  return segs.filter(Boolean).map(parseSingleProduct);
}

(async () => {
  const apiKey = process.env.MENGANTAR_API_KEY, baseUrl = process.env.MENGANTAR_BASE_URL;
  if (!apiKey || !baseUrl) throw new Error("env Mengantar belum di-set");

  // guard: jangan dobel
  const [existPending, existLog] = await Promise.all([
    prisma.pendingReturn.findUnique({ where: { resi: RESI }, select: { id: true } }),
    prisma.returnLog.findUnique({ where: { resi: RESI }, select: { id: true } }),
  ]);
  if (existPending) { console.log(JSON.stringify({ skip: "PendingReturn sudah ada", id: existPending.id })); return; }
  if (existLog) { console.log(JSON.stringify({ skip: "ReturnLog sudah ada (udah discan)", id: existLog.id })); return; }

  // DETAIL fetch (new URL strip \n di env)
  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("tracking_id", RESI);
  const res = await fetch(url.toString(), { cache: "no-store" });
  if (!res.ok) throw new Error(`Mengantar API ${res.status}`);
  const j = await res.json() as { success: boolean; data: any[] };
  const o = (j.data ?? [])[0];
  if (!o) throw new Error("resi tidak ada di Mengantar");
  console.log("FETCHED:", JSON.stringify({ courier: o.courier, status: o.status, pod_code: o.pod_code, SHIPPER_NAME: o.SHIPPER_NAME, GOODS_DESC: o.GOODS_DESC, lastStatusChange: o.lastStatusChange }));

  if (!isReturnAtWarehouse(o)) throw new Error(`bukan return-at-warehouse (courier=${o.courier} pod=${o.pod_code})`);

  const whName = parseOriginToWarehouse(o.SHIPPER_NAME ?? "");
  const wh = whName ? await prisma.warehouse.findFirst({ where: { name: whName, isActive: true }, select: { id: true } }) : null;
  if (!wh) throw new Error(`warehouse tidak resolve dari SHIPPER_NAME='${o.SHIPPER_NAME}'`);

  const goods = (o.GOODS_DESC ?? "").trim();
  const parsed = parseGoods(goods);
  const items: { productId: string; quantity: number }[] = [];
  const unmapped: string[] = [];
  for (const { name, qty } of parsed) {
    if (!name) continue;
    const maps = await prisma.scalevMapping.findMany({
      where: { itemName: { equals: name, mode: "insensitive" } },
      select: { qtyPerOrder: true, product: { select: { id: true } } },
    });
    if (!maps.length) { unmapped.push(name); continue; }
    for (const m of maps) {
      const q = qty * m.qtyPerOrder;
      const ex = items.find(i => i.productId === m.product.id);
      if (ex) ex.quantity += q; else items.push({ productId: m.product.id, quantity: q });
    }
  }
  if (unmapped.length) console.log("UNMAPPED:", JSON.stringify(unmapped));

  const arrivedRaw = o.lastStatusChange ? new Date(o.lastStatusChange) : null;
  const arrivedAt = arrivedRaw && !isNaN(arrivedRaw.getTime()) ? new Date(arrivedRaw.getTime() - 7 * 3600 * 1000) : null;

  const created = await prisma.pendingReturn.create({
    data: {
      resi: RESI, channel: "mengantar", warehouseId: wh.id,
      rawItemName: goods || null, arrivedAt,
      items: { create: items },
    },
    select: { id: true, resi: true, warehouseId: true, arrivedAt: true, items: { select: { productId: true, quantity: true } } },
  });
  console.log("CREATED:", JSON.stringify(created));
})().then(() => process.exit(0)).catch((e) => { console.error("ERR:", e.message); process.exit(1); });

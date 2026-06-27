/**
 * Stopgap: ingest SATU resi RTS lewat tracking_id (single-fetch reliable),
 * lewatin gate + parser + mapping yang SAMA dengan src/lib/rts-sync.ts (doSync),
 * lalu create PendingReturn. Dipakai buat resi yang ke-skip dari window 60 hari
 * (order createdAt > 60 hari tapi baru RTS sekarang) sampai fix kelas jadi.
 *
 * Pakai: tsx --env-file=.env.local scripts/ingest-one-rts.ts <resi> [--apply]
 * Tanpa --apply = dry run (cuma lapor apa yang AKAN dibuat).
 *
 * Logika di bawah dijaga PERSIS sama dengan rts-sync.ts. Kalau rts-sync.ts berubah,
 * sinkronkan (atau lebih baik: hapus script ini begitu fix kelas mendarat).
 */
import { PrismaClient } from "@prisma/client";
import { parseOriginToWarehouse } from "../src/lib/stock-mutation";

const prisma = new PrismaClient();

// --- copy persis dari rts-sync.ts (pure helpers) ---
function isReturnAtWarehouse(o: { courier?: string; pod_code?: string; status?: string }): boolean {
  const c = o.courier ?? "";
  const p = o.pod_code ?? "";
  const s = o.status ?? "";
  if (c === "JT" && p === "402") return true;
  if (c === "SiCepat" && p === "RETURN TO SHIPPER") return true;
  if (c === "iDexpress" && p === "Return POD Scan") return true;
  if (c === "Ninja" && p === "Returned to Sender") return true;
  if (c === "JNE" && p === "R10") return true;
  if (c === "lion" && p === "POD" && s === "RTS") return true;
  return false;
}
function parseSingleProduct(desc: string): { name: string; qty: number } {
  const match = desc.match(/\((\d+)\s*Pcs\)\s*$/i);
  if (match) {
    const name = desc.slice(0, match.index!).trim();
    return { name, qty: parseInt(match[1]) };
  }
  return { name: desc.trim(), qty: 1 };
}
function parseGoodsDescription(desc: string): { name: string; qty: number }[] {
  if (!desc.trim()) return [];
  const segments: string[] = [];
  let remaining = desc;
  while (remaining.length > 0) {
    const match = remaining.match(/\(\d+\s*Pcs\)\s*,\s*/i);
    if (match && match.index !== undefined) {
      const endIdx = match.index + match[0].length;
      const segment = remaining.slice(0, match.index + match[0].trimEnd().length).replace(/,\s*$/, "").trim();
      segments.push(segment);
      remaining = remaining.slice(endIdx).trim();
    } else {
      segments.push(remaining.trim());
      break;
    }
  }
  return segments.filter(Boolean).map(parseSingleProduct);
}
// --- end copy ---

async function main() {
  const resi0 = process.argv[2];
  const apply = process.argv.includes("--apply");
  if (!resi0) { console.error("Pakai: tsx scripts/ingest-one-rts.ts <resi> [--apply]"); process.exit(1); }

  const apiKey = process.env.MENGANTAR_API_KEY!;
  const baseUrl = process.env.MENGANTAR_BASE_URL!;
  if (!apiKey || !baseUrl) throw new Error("MENGANTAR_API_KEY / MENGANTAR_BASE_URL belum di-set");

  const url = new URL(`${baseUrl}/api/public/${apiKey}/order`);
  url.searchParams.set("tracking_id", resi0);
  const res = await fetch(url.toString());
  const json = (await res.json()) as { success?: boolean; data?: any[] };
  const order = json.data?.[0];
  if (!order) { console.error(`Resi ${resi0} tidak ditemukan di Mengantar API`); process.exit(1); }

  console.log(`courier=${order.courier} pod_code=${order.pod_code} status=${order.status} shipper=${order.SHIPPER_NAME}`);
  console.log(`goods="${order.GOODS_DESC}" createdAt=${order.createdAt} lastStatusChange=${order.lastStatusChange}`);

  if (!isReturnAtWarehouse(order)) { console.error("SKIP: bukan retur di gudang (gate isReturnAtWarehouse=false)"); process.exit(1); }

  const resi = (order.cnote_no ?? "").replace(/^'/, "").trim();
  if (!resi) { console.error("SKIP: resi kosong"); process.exit(1); }

  const warehouseName = parseOriginToWarehouse(order.SHIPPER_NAME ?? "");
  const warehouse = warehouseName ? await prisma.warehouse.findFirst({ where: { name: warehouseName, isActive: true } }) : null;
  if (!warehouse) { console.error(`SKIP: warehouse tak terpetakan dari "${order.SHIPPER_NAME}"`); process.exit(1); }

  const arrivedAtRaw = order.lastStatusChange ? new Date(order.lastStatusChange) : null;
  const arrivedAt = arrivedAtRaw && !isNaN(arrivedAtRaw.getTime())
    ? new Date(arrivedAtRaw.getTime() - 7 * 3600 * 1000) : null;

  const goodsDesc = (order.GOODS_DESC ?? "").trim();
  const parsed = goodsDesc ? parseGoodsDescription(goodsDesc) : [];

  const savedMappings = await prisma.scalevMapping.findMany({ include: { product: { select: { id: true } } } });
  const mappingLookup = new Map<string, { id: string; qtyPerOrder: number }[]>();
  for (const m of savedMappings) {
    const key = m.itemName.toLowerCase().trim();
    const entry = { id: m.product.id, qtyPerOrder: m.qtyPerOrder };
    (mappingLookup.get(key) ?? mappingLookup.set(key, []).get(key)!).push(entry);
  }

  const items: { productId: string; quantity: number }[] = [];
  const unmapped: string[] = [];
  for (const { name, qty } of parsed) {
    if (!name) continue;
    const products = mappingLookup.get(name.toLowerCase().trim());
    if (!products) { unmapped.push(name); continue; }
    for (const p of products) {
      const actualQty = qty * p.qtyPerOrder;
      const existing = items.find((i) => i.productId === p.id);
      if (existing) existing.quantity += actualQty; else items.push({ productId: p.id, quantity: actualQty });
    }
  }

  console.log(`\n=> resi=${resi} gudang=${warehouse.name} arrivedAt=${arrivedAt?.toISOString() ?? "null"}`);
  console.log(`   items=${items.length} ${items.map((i) => `${i.productId}×${i.quantity}`).join(", ")}${unmapped.length ? `  UNMAPPED: ${unmapped.join(", ")}` : ""}`);

  const existPending = await prisma.pendingReturn.findUnique({ where: { resi } });
  const existLog = await prisma.returnLog.findUnique({ where: { resi }, select: { id: true, createdAt: true } });
  if (existPending) { console.log("\nSudah ada PendingReturn — tidak melakukan apa-apa."); await prisma.$disconnect(); return; }

  if (!apply) { console.log("\n[DRY RUN] tambahkan --apply untuk create PendingReturn."); await prisma.$disconnect(); return; }

  await prisma.pendingReturn.create({
    data: {
      resi,
      channel: "mengantar",
      warehouseId: warehouse.id,
      rawItemName: goodsDesc || null,
      arrivedAt,
      ...(existLog ? { receivedAt: existLog.createdAt, receivedReturnLogId: existLog.id } : {}),
      items: { create: items },
    },
  });
  console.log(`\nOK: PendingReturn dibuat${existLog ? " (langsung mark received krn ReturnLog sudah ada)" : ""}.`);
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); prisma.$disconnect(); process.exit(1); });

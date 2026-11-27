import { prisma } from "@/lib/prisma";

/**
 * ROP v3 — Cash-Light Policy untuk bisnis paid-ads
 * =================================================
 *
 * Filosofi (dari diskusi user):
 * - Cash-light: order jarang tapi chunk besar, bukan top-up terus-terusan
 * - Toleransi gap 1-2 hari di produk stable/falling
 * - Rising products tetap di-provision proper (ROI iklan > cost of cash)
 * - Trigger order HANYA saat stok nembus ROP (proper (s,S) policy)
 *
 * Perbedaan dari v2 (legacy, di rop.ts.bak):
 * 1. POLICY: (s,S) beneran — orderQty = 0 kalau effectiveStock > ROP.
 *    Legacy pakai order-up-to (R,S continuous) yang bikin "Perlu Beli" rame terus
 *    dengan angka kecil padahal belum waktunya order.
 * 2. VELOCITY ADAPTIF: rising = max(smartAvg, avg3d) untuk nangkep acceleration,
 *    falling = min(smartAvg, avg3d) untuk respect decline. Guard stockout-aware
 *    supaya avg3d=0 karena stok habis ≠ demand turun.
 * 3. NO GAUSSIAN SAFETY STOCK: Z×σ×√LT dihapus — asumsinya demand distribusi normal,
 *    padahal bisnis ads bimodal (ON/OFF). Pakai coverage-days aja.
 * 4. BUFFER_DAYS tuned untuk cash-light: rising=7, stable=5, falling=2.
 *    Dengan ini spread S-s cukup untuk 1 cycle tanpa continuous-reorder loop.
 * 5. COLD-START: produk dengan < 7 hari data pakai fallback sederhana, hindari
 *    over-order produk baru yang belum terbukti laku.
 * 6. VELOCITY SPIKE HINT: badge baru kalau avg3d > smartAvg×1.5 — acceleration
 *    detector. User bisa fire emergency order manual kalau perlu.
 *
 * Rumus inti:
 *   velocity      = adaptive (smartAvg / avg3d / min-max by momentum)
 *   bufferDays    = BUFFER_DAYS[momentum]
 *   coverageDays  = leadTime + bufferDays
 *   targetStock   = velocity × coverageDays         (level "S" — atas)
 *   rop           = velocity × leadTime             (level "s" — bawah / trigger)
 *   effectiveStock = totalStock + poActiveQty
 *
 *   IF effectiveStock > rop → orderQty = 0          (belum waktunya)
 *   ELSE                    → orderQty = targetStock - effectiveStock
 */

// Buffer days di atas lead time. Menentukan spread (S - s) → chunk size tiap order.
// Makin besar → order lebih jarang tapi chunk lebih besar (cash heavy).
// Makin kecil → order lebih sering tapi chunk lebih kecil (admin heavy, potential reorder loop).
const BUFFER_DAYS = { rising: 7, stable: 5, falling: 2 } as const;

// Threshold: avg3d harus > smartAvg × ini untuk trigger velocity spike hint
const VELOCITY_SPIKE_RATIO = 1.5;

export interface RopResult {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  leadTimeDays: number;
  smartAvg: number;
  avg3d: number;
  avg7d: number;
  avg14d: number;
  avg30d: number;
  velocity: number;
  rop: number;
  orderQty: number;
  poActiveQty: number;
  poPendingQty: number; // qty di PO PENDING_APPROVAL + APPROVED (belum jadi order)
  targetDays: number;
  totalStock: number;
  stockByWarehouse: { warehouseName: string; quantity: number }[];
  status: "OUT_OF_STOCK" | "REORDER" | "SLOW_MOVING" | "OVERSTOCK" | "OK" | "NO_DATA" | "PAUSED";
  momentum: "rising" | "falling" | "stable";
  reorderEnabled: boolean;
  // Hint: kemungkinan iklan mati (avg3d=0, momentum falling, masih ada stok → bukan stockout)
  adOffHint: boolean;
  // Hint: produk paused tapi mendadak ada sales hari ini → mungkin iklan dinyalain lagi
  resumeHint: boolean;
  // Hint: velocity spike — avg3d jauh di atas smartAvg, rising product lagi akselerasi.
  // User disarankan cek & potensi fire emergency order manual.
  velocitySpikeHint: boolean;
}

export async function calculateRop(): Promise<RopResult[]> {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const thirtyDaysAgo = new Date(today);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const fourteenDaysAgo = new Date(today);
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const threeDaysAgo = new Date(today);
  threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);

  // Jangan muat inventory/sales lewat `include`. Prisma menyusun relasi itu sebagai
  // `WHERE productId IN (...)`. Ribuan produk membuat satu pesan pg yang diputus
  // di Workers. Filter lewat relasi, tanpa daftar id, lalu kelompokkan di JS.
  const [activePOs, pendingPOs, products, inventoryRows, warehouses, salesRows] = await Promise.all([
    prisma.purchaseOrderItem.groupBy({
      by: ["productId"],
      where: { purchaseOrder: { status: { in: ["ORDERED", "PAID"] } } },
      _sum: { quantity: true },
    }),
    prisma.purchaseOrderItem.groupBy({
      by: ["productId"],
      where: { purchaseOrder: { status: { in: ["PENDING_APPROVAL", "APPROVED"] } } },
      _sum: { quantity: true },
    }),
    prisma.product.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        sku: true,
        name: true,
        category: true,
        unit: true,
        leadTimeDays: true,
        reorderEnabled: true,
      },
    }),
    prisma.inventory.findMany({
      where: { product: { isActive: true } },
      select: { productId: true, quantity: true, warehouseId: true },
    }),
    prisma.warehouse.findMany({
      select: { id: true, name: true },
    }),
    prisma.dailySales.findMany({
      where: {
        product: { isActive: true },
        date: { gte: thirtyDaysAgo },
      },
      select: { productId: true, date: true, quantity: true },
    }),
  ]);

  const poByProduct = new Map(
    activePOs.map((po) => [po.productId, po._sum.quantity ?? 0])
  );
  const pendingByProduct = new Map(
    pendingPOs.map((po) => [po.productId, po._sum.quantity ?? 0])
  );
  const warehouseNameById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  const inventoryByProduct = new Map<string, { quantity: number; warehouse: { name: string } }[]>();
  for (const row of inventoryRows) {
    const entry = {
      quantity: row.quantity,
      warehouse: { name: warehouseNameById.get(row.warehouseId) ?? "" },
    };
    const list = inventoryByProduct.get(row.productId);
    if (list) list.push(entry);
    else inventoryByProduct.set(row.productId, [entry]);
  }
  const salesByProduct = new Map<string, { date: Date; quantity: number }[]>();
  for (const row of salesRows) {
    const entry = { date: row.date, quantity: row.quantity };
    const list = salesByProduct.get(row.productId);
    if (list) list.push(entry);
    else salesByProduct.set(row.productId, [entry]);
  }

  return products.map((product) => {
    const salesData = salesByProduct.get(product.id) ?? [];
    const inventory = inventoryByProduct.get(product.id) ?? [];
    const daysWithData = salesData.length;

    // Split into periods
    const sales3d = salesData.filter((s) => new Date(s.date) >= threeDaysAgo);
    const sales7d = salesData.filter((s) => new Date(s.date) >= sevenDaysAgo);
    const sales14d = salesData.filter((s) => new Date(s.date) >= fourteenDaysAgo);

    const total3d = sales3d.reduce((sum, s) => sum + s.quantity, 0);
    const total7d = sales7d.reduce((sum, s) => sum + s.quantity, 0);
    const total14d = sales14d.reduce((sum, s) => sum + s.quantity, 0);
    const total30d = salesData.reduce((sum, s) => sum + s.quantity, 0);

    // Fixed denominator: hari tanpa data dihitung sebagai 0 sales (bukan skip).
    // Penting untuk nangkep "3 hari terakhir 0 sales" sebagai signal (avg3d=0),
    // bukan "no data" yang bikin avg salah.
    const avg3d = total3d / 3;
    const avg7d = total7d / 7;
    const avg14d = total14d / 14;
    const avg30d = daysWithData > 0 ? total30d / 30 : 0;

    // Weighted Moving Average (WMA): 1-7d ×3, 8-14d ×2, 15-30d ×1
    let weightedSum = 0;
    for (const sale of salesData) {
      const saleDate = new Date(sale.date);
      const daysAgo = Math.floor(
        (today.getTime() - saleDate.getTime()) / (1000 * 60 * 60 * 24)
      );
      const weight = daysAgo <= 7 ? 3 : daysAgo <= 14 ? 2 : 1;
      weightedSum += sale.quantity * weight;
    }
    const weightedDays = Math.min(sales7d.length, 7) * 3
      + Math.min(sales14d.length - sales7d.length, 7) * 2
      + Math.max(daysWithData - sales14d.length, 0) * 1;
    const smartAvg = weightedDays > 0 ? weightedSum / weightedDays : 0;

    // Momentum: compare avg7d vs avg14d
    let momentum: RopResult["momentum"] = "stable";
    if (avg14d > 0) {
      const ratio = avg7d / avg14d;
      if (ratio > 1.2) momentum = "rising";
      else if (ratio < 0.8) momentum = "falling";
    } else if (avg7d > 0) {
      momentum = "rising";
    }

    const leadTime = product.leadTimeDays;
    const totalStock = inventory.reduce(
      (sum, inv) => sum + inv.quantity,
      0
    );
    const poActiveQty = poByProduct.get(product.id) ?? 0;
    const poPendingQty = pendingByProduct.get(product.id) ?? 0;
    // poPendingQty TIDAK dimasukkan ke effectiveStock: kalau approval di-reject,
    // kebutuhan harus tetap muncul di list. Murni untuk display + warning anti-dobel.
    const effectiveStock = totalStock + poActiveQty;
    const reorderEnabled = product.reorderEnabled;

    // Stockout-aware guard: kalau stok sekarang 0, avg3d rendah kemungkinan karena
    // stockout (gak bisa jual) bukan demand turun. Jangan percaya avg3d untuk falling.
    const hadRecentStockout = totalStock === 0;

    // === VELOCITY ADAPTIF ===
    // Rising: pakai nilai TERTINGGI (anticipate acceleration, smartAvg lagging).
    // Falling: pakai nilai TERENDAH (respect decline) — TAPI kalau stockout, pakai smartAvg.
    // Stable: smartAvg as-is.
    let velocity: number;
    if (momentum === "rising") {
      velocity = Math.max(smartAvg, avg3d);
    } else if (momentum === "falling") {
      velocity = hadRecentStockout ? smartAvg : Math.min(smartAvg, avg3d);
    } else {
      velocity = smartAvg;
    }

    // === COVERAGE & TARGET (S-level) ===
    const bufferDays = BUFFER_DAYS[momentum];
    const coverageDays = leadTime + bufferDays;

    // Cold-start: produk < 7 hari data → pakai fallback konservatif biar gak over-order.
    const isColdStart = daysWithData > 0 && daysWithData < 7;
    const targetStock = isColdStart
      ? velocity * (leadTime + 2) // minimal cover lead time + 2 day buffer
      : velocity * coverageDays;

    // === ROP (s-level, trigger point) ===
    // Saat stok nembus ROP, artinya: kalau order sekarang dan butuh leadTime hari
    // buat dateng, selama LT itu stok akan habis 100% (karena ROP = velocity × LT).
    // Spread (target - rop) = velocity × bufferDays = chunk size per order cycle.
    const rop = velocity * leadTime;

    // === ORDER QTY — (s,S) POLICY ===
    // Trigger HANYA kalau effectiveStock <= rop. Ini beda dari legacy yang selalu
    // top-up ke target (order-up-to), yang bikin "Perlu Beli" rame terus.
    let orderQty: number;
    if (!reorderEnabled) {
      // User sengaja pause reorder (iklan mati) → paksa 0
      orderQty = 0;
    } else if (daysWithData === 0) {
      // Belum ada data sales sama sekali → gak ada dasar rekomendasi
      orderQty = 0;
    } else if (effectiveStock > rop) {
      // Belum nembus ROP → belum waktunya order
      orderQty = 0;
    } else {
      // Nembus ROP → order ke target
      orderQty = Math.ceil(Math.max(0, targetStock - effectiveStock));
    }

    // DOI (Days of Inventory) — berapa hari stok sekarang cukup
    const doi = smartAvg > 0 ? totalStock / smartAvg : (totalStock > 0 ? 999 : 0);

    // === STATUS ===
    // PAUSED > NO_DATA > OUT_OF_STOCK > REORDER > SLOW/OVER > OK
    let status: RopResult["status"];
    if (daysWithData === 0) {
      status = "NO_DATA";
    } else if (!reorderEnabled) {
      status = "PAUSED";
    } else if (totalStock === 0) {
      status = "OUT_OF_STOCK";
    } else if (orderQty > 0) {
      status = "REORDER";
    } else if (momentum === "falling" && doi > 20) {
      status = "SLOW_MOVING";
    } else if (doi > 30) {
      status = "OVERSTOCK";
    } else {
      status = "OK";
    }

    // === HINTS ===
    // Ad-off: 3 hari terakhir 0 sales, momentum turun, stok masih ada (bukan stockout).
    const adOffHint =
      reorderEnabled &&
      avg3d === 0 &&
      momentum === "falling" &&
      totalStock > 0 &&
      daysWithData > 0;

    // Resume: produk paused tapi mendadak ada sales → iklan dinyalain lagi?
    const resumeHint = !reorderEnabled && avg3d > 0;

    // Velocity spike: rising product akselerasi tajam. avg3d jauh di atas smartAvg.
    // User disarankan cek & fire emergency order kalau stok critical — formula
    // normal gak bisa nutup structural gap saat acceleration cycle pertama.
    const velocitySpikeHint =
      reorderEnabled &&
      smartAvg > 0 &&
      avg3d > smartAvg * VELOCITY_SPIKE_RATIO &&
      daysWithData >= 7;

    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      leadTimeDays: leadTime,
      smartAvg,
      avg3d,
      avg7d,
      avg14d,
      avg30d,
      velocity,
      rop,
      orderQty,
      poActiveQty,
      poPendingQty,
      targetDays: coverageDays,
      totalStock,
      stockByWarehouse: inventory.map((inv) => ({
        warehouseName: inv.warehouse.name,
        quantity: inv.quantity,
      })),
      status,
      momentum,
      reorderEnabled,
      adOffHint,
      resumeHint,
      velocitySpikeHint,
    };
  });
}

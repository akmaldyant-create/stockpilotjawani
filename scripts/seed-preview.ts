/**
 * Data dummy untuk database branch preview Supabase.
 *
 * Menolak jalan kecuali DATABASE_URL memuat ref branch preview
 * `ltouteulrkrmqtrjnkgj` dan SEED_TARGET=preview-branch.
 * Ref produksi `zxwvupdpgiqfkolsdkti` membuat proses keluar non-zero
 * sebelum klien database dibuat.
 *
 * Jalankan:
 *   SEED_TARGET=preview-branch \
 *   SEED_PASSWORD='(dari env, minimal 8 karakter)' \
 *   DATABASE_URL='postgresql://...ltouteulrkrmqtrjnkgj...' \
 *   npx tsx scripts/seed-preview.ts
 *
 * stdout hanya email, role, dan gudang. Password tidak dicetak.
 */
import { pathToFileURL } from "node:url";
import { PrismaClient, type UserRole } from "@prisma/client";
import { hash } from "bcryptjs";

export const PREVIEW_DB_REF = "ltouteulrkrmqtrjnkgj";
export const PRODUCTION_DB_REF = "zxwvupdpgiqfkolsdkti";

export interface PreviewAccount {
  email: string;
  role: UserRole;
  warehouse: string | null;
  active: boolean;
}

export function assertPreviewSeedTarget(env: {
  DATABASE_URL?: string;
  SEED_TARGET?: string;
}): { ok: true } | { ok: false; message: string } {
  const url = env.DATABASE_URL ?? "";
  if (!url) return { ok: false, message: "DATABASE_URL kosong. Seed tidak dijalankan." };
  if (url.includes(PRODUCTION_DB_REF)) {
    return { ok: false, message: "DATABASE_URL menunjuk ref produksi. Seed dibatalkan tanpa menyentuh database." };
  }
  if (!url.includes(PREVIEW_DB_REF)) {
    return { ok: false, message: "DATABASE_URL bukan branch preview. Seed dibatalkan tanpa menyentuh database." };
  }
  if (env.SEED_TARGET !== "preview-branch") {
    return { ok: false, message: "SEED_TARGET harus preview-branch. Seed dibatalkan tanpa menyentuh database." };
  }
  return { ok: true };
}

export function formatPreviewAccounts(rows: PreviewAccount[]): string {
  const lines = ["email | role | gudang | aktif", ...rows.map((row) => (
    `${row.email} | ${row.role} | ${row.warehouse ?? "-"} | ${row.active ? "ya" : "tidak"}`
  ))];
  return lines.join("\n");
}

const WAREHOUSES = [
  { name: "Gudang Uji A", city: "Uji" },
  { name: "Gudang Uji B", city: "Uji" },
] as const;

const ACCOUNTS: { email: string; name: string; role: UserRole; warehouse: string | null; active: boolean }[] = [
  { email: "pemilik@uji.invalid", name: "Pemilik Uji", role: "OWNER", warehouse: null, active: true },
  { email: "staf-a@uji.invalid", name: "Staf Gudang A", role: "WAREHOUSE_STAFF", warehouse: "Gudang Uji A", active: true },
  { email: "staf-b@uji.invalid", name: "Staf Gudang B", role: "WAREHOUSE_STAFF", warehouse: "Gudang Uji B", active: true },
  { email: "iklan@uji.invalid", name: "Iklan Uji", role: "HEAD_ADVERTISER", warehouse: null, active: true },
  { email: "finance@uji.invalid", name: "Finance Uji", role: "FINANCE", warehouse: null, active: true },
  { email: "penonton@uji.invalid", name: "Penonton Stok", role: "STOCK_VIEWER", warehouse: null, active: true },
  { email: "nonaktif@uji.invalid", name: "Akun Nonaktif", role: "OWNER", warehouse: null, active: false },
];

function skuOf(index: number): string {
  return `UJI-SKU-${String(index).padStart(2, "0")}`;
}

function dayAgo(days: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days));
}

/** Isi data dummy. Tidak memeriksa guard. Pemanggil CLI wajib menolak target selain branch preview. */
export async function seedPreviewData(db: PrismaClient, password: string): Promise<PreviewAccount[]> {
  if (password.length < 8) throw new Error("SEED_PASSWORD minimal 8 karakter");
  const hashedPassword = await hash(password, 10);
  const warehouseId = new Map<string, string>();

  for (const warehouse of WAREHOUSES) {
    const row = await db.warehouse.upsert({
      where: { name: warehouse.name },
      create: { name: warehouse.name, city: warehouse.city, isActive: true },
      update: { city: warehouse.city, isActive: true },
    });
    warehouseId.set(warehouse.name, row.id);
  }

  const accounts: PreviewAccount[] = [];
  for (const account of ACCOUNTS) {
    const linkedWarehouse = account.warehouse ? warehouseId.get(account.warehouse) ?? null : null;
    await db.user.upsert({
      where: { email: account.email },
      create: {
        email: account.email,
        name: account.name,
        hashedPassword,
        role: account.role,
        warehouseId: linkedWarehouse,
        isActive: account.active,
        plainPassword: null,
      },
      update: {
        name: account.name,
        hashedPassword,
        role: account.role,
        warehouseId: linkedWarehouse,
        isActive: account.active,
        plainPassword: null,
      },
    });
    accounts.push({
      email: account.email,
      role: account.role,
      warehouse: account.warehouse,
      active: account.active,
    });
  }

  const productId: string[] = [];
  for (let index = 1; index <= 20; index += 1) {
    const sku = skuOf(index);
    const row = await db.product.upsert({
      where: { sku },
      create: { sku, name: `Produk Uji ${index}`, category: "Uji", unit: "pcs", isActive: true },
      update: { name: `Produk Uji ${index}`, category: "Uji", isActive: true },
    });
    productId.push(row.id);
    const warehouses = [...warehouseId.values()];
    for (let slot = 0; slot < warehouses.length; slot += 1) {
      const quantity = index === 1 && slot === 0 ? 0 : 10 + index + slot;
      await db.inventory.upsert({
        where: { productId_warehouseId: { productId: row.id, warehouseId: warehouses[slot]! } },
        create: { productId: row.id, warehouseId: warehouses[slot]!, quantity },
        update: { quantity },
      });
    }
  }

  await db.scalevMapping.upsert({
    where: { itemName_productId: { itemName: "Produk Uji Alpha", productId: productId[0]! } },
    create: { itemName: "Produk Uji Alpha", productId: productId[0]!, qtyPerOrder: 1 },
    update: { qtyPerOrder: 1 },
  });

  await db.scalevStore.upsert({
    where: { scalevStoreId: 910001 },
    create: { scalevStoreId: 910001, businessId: 910001, name: "Toko Uji", requireMapping: false },
    update: { name: "Toko Uji", requireMapping: false },
  });

  await db.inputMengantarHandlerMapping.upsert({
    where: { scalevHandlerId: "uji-handler-1" },
    create: {
      scalevHandlerId: "uji-handler-1",
      scalevHandlerName: "Handler Uji",
      mengantarAssigneeId: "uji-assignee-1",
      mengantarAssigneeName: "Petugas Uji",
    },
    update: {
      scalevHandlerName: "Handler Uji",
      mengantarAssigneeName: "Petugas Uji",
    },
  });

  await db.packer.upsert({
    where: { name: "Pak Uji" },
    create: { name: "Pak Uji", active: true },
    update: { active: true },
  });

  const warehouseA = warehouseId.get("Gudang Uji A")!;
  const warehouseB = warehouseId.get("Gudang Uji B")!;
  const orders = [
    { resi: "UJI-PACK-001", warehouseId: warehouseA, status: "PENDING" as const, sku: 0 },
    { resi: "UJI-PACK-002", warehouseId: warehouseA, status: "PENDING" as const, sku: 1 },
    { resi: "UJI-PACK-003", warehouseId: warehouseB, status: "PENDING" as const, sku: 2 },
    { resi: "UJI-PACK-004", warehouseId: warehouseA, status: "SCANNED" as const, sku: 3 },
  ];
  for (const order of orders) {
    await db.outboundOrder.upsert({
      where: { resi: order.resi },
      create: {
        resi: order.resi,
        channel: "scalev",
        warehouseId: order.warehouseId,
        orderDate: dayAgo(1),
        status: order.status,
        rawItemName: `Produk Uji ${order.sku + 1}`,
        scannedAt: order.status === "SCANNED" ? new Date() : null,
        items: { create: [{ productId: productId[order.sku]!, quantity: 1 }] },
      },
      update: {
        warehouseId: order.warehouseId,
        status: order.status,
        items: { deleteMany: {}, create: [{ productId: productId[order.sku]!, quantity: 1 }] },
      },
    });
  }

  const returns = [
    { resi: "UJI-RESI-001", warehouseId: warehouseA },
    { resi: "uji-resi-kecil", warehouseId: warehouseA },
    { resi: "UJI%100_RESI", warehouseId: warehouseB },
    { resi: "UJI_RESI%002", warehouseId: warehouseB },
  ];
  for (const row of returns) {
    await db.pendingReturn.upsert({
      where: { resi: row.resi },
      create: {
        resi: row.resi,
        channel: "mengantar",
        warehouseId: row.warehouseId,
        rawItemName: "Produk Uji 1",
        arrivedAt: dayAgo(2),
        items: { create: [{ productId: productId[0]!, quantity: 1 }] },
      },
      update: {
        warehouseId: row.warehouseId,
        rawItemName: "Produk Uji 1",
        items: { deleteMany: {}, create: [{ productId: productId[0]!, quantity: 1 }] },
      },
    });
  }

  await db.returnLog.upsert({
    where: { resi: "UJI-RETUR-LOG-001" },
    create: {
      resi: "UJI-RETUR-LOG-001",
      channel: "mengantar",
      warehouseId: warehouseA,
      condition: "GOOD",
      notes: "Catatan uji, bukan pelanggan",
      items: { create: [{ productId: productId[1]!, quantity: 1 }] },
    },
    update: {
      condition: "GOOD",
      notes: "Catatan uji, bukan pelanggan",
      items: { deleteMany: {}, create: [{ productId: productId[1]!, quantity: 1 }] },
    },
  });

  for (let index = 0; index < 5; index += 1) {
    for (let days = 1; days <= 3; days += 1) {
      const date = dayAgo(days);
      await db.dailySales.upsert({
        where: {
          productId_date_channel: { productId: productId[index]!, date, channel: "scalev" },
        },
        create: { productId: productId[index]!, date, channel: "scalev", quantity: index + days },
        update: { quantity: index + days },
      });
    }
  }

  return accounts;
}

export interface SeedHandle {
  seed(password: string): Promise<PreviewAccount[]>;
  disconnect(): Promise<void>;
}

export interface SeedEnv {
  DATABASE_URL?: string;
  SEED_TARGET?: string;
  SEED_PASSWORD?: string;
}

export async function runSeedCli(
  env: SeedEnv,
  hooks?: {
    open?: () => Promise<SeedHandle>;
    log?: (line: string) => void;
    error?: (line: string) => void;
  },
): Promise<number> {
  const log = hooks?.log ?? ((line: string) => console.log(line));
  const error = hooks?.error ?? ((line: string) => console.error(line));
  const gate = assertPreviewSeedTarget(env);
  if (!gate.ok) {
    error(gate.message);
    return 1;
  }
  const password = env.SEED_PASSWORD ?? "";
  if (password.length < 8) {
    error("SEED_PASSWORD wajib, minimal 8 karakter. Seed tidak dijalankan.");
    return 1;
  }
  const open = hooks?.open ?? (async () => {
    const db = new PrismaClient();
    return {
      seed: (value: string) => seedPreviewData(db, value),
      disconnect: () => db.$disconnect(),
    };
  });
  const handle = await open();
  try {
    const accounts = await handle.seed(password);
    log(formatPreviewAccounts(accounts));
    return 0;
  } finally {
    await handle.disconnect();
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  runSeedCli({
    DATABASE_URL: process.env.DATABASE_URL,
    SEED_TARGET: process.env.SEED_TARGET,
    SEED_PASSWORD: process.env.SEED_PASSWORD,
  }).then((code) => {
    process.exit(code);
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Seed gagal");
    process.exit(1);
  });
}

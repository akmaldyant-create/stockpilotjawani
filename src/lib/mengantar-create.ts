// Client untuk MEMBUAT order di Mengantar (write). Terpisah dari mengantar-fetch.ts
// (yang read-only poll). Alur create butuh 2 resolusi via API Mengantar:
//   1. Penerima: /address/search?keyword=<kodepos> → pilih record yg kecamatan+zip cocok
//      → dapat _id (RECEIVER_AUTOFILL) + DESTINATION_CODE.
//   2. Pickup/origin: /address (alamat tersimpan) → cocokkan PICKUP_NAME dgn nama gudang
//      Scalev (mis. "HAVANA STORE (KEDIRI)") → dapat _id (SHIPPER_AUTOFILL).
//
// CATATAN KEAMANAN: create = aksi berbayar & sulit dibatalkan. Route send memakai mode
// dryRun untuk memvalidasi resolusi tanpa benar-benar POST. Format payload create
// (multipart, nama field) mengikuti dokumentasi resmi; FINALISASI lewat tes 1 order.

import { normalizeName } from "@/lib/kodepos";

const API_KEY = process.env.MENGANTAR_API_KEY?.replace(/\\n$/, "").trim() ?? "";
const BASE_URL = process.env.MENGANTAR_BASE_URL?.replace(/\\n$/, "").trim() ?? "";

export class MengantarError extends Error {}

function ensureConfig() {
  if (!API_KEY || !BASE_URL) throw new MengantarError("MENGANTAR_API_KEY / MENGANTAR_BASE_URL belum di-set");
}

function publicUrl(path: string): string {
  // new URL() ikut men-strip whitespace nyasar.
  return new URL(`${BASE_URL}/api/public/${API_KEY}/${path}`).toString();
}

async function mgGet<T = unknown>(path: string, timeoutMs = 15_000): Promise<T> {
  ensureConfig();
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(publicUrl(path), { method: "GET", cache: "no-store", signal: controller.signal });
    const body = await res.text();
    if (!res.ok) throw new MengantarError(`Mengantar GET ${path} HTTP ${res.status}: ${body.slice(0, 200)}`);
    const json = JSON.parse(body);
    if (json?.success === false) throw new MengantarError(`Mengantar GET ${path} success=false: ${body.slice(0, 200)}`);
    return json as T;
  } finally {
    clearTimeout(t);
  }
}

export type MengantarAddress = {
  _id: string;
  PROVINCE_NAME?: string;
  CITY_NAME?: string;
  DISTRICT_NAME?: string; // = kecamatan
  SUBDISTRICT_NAME?: string; // = kelurahan
  ZIP_CODE?: string;
  DESTINATION_CODE?: string;
  ORIGIN_CODE?: string;
  PICKUP_NAME?: string;
  PICKUP_ADDRESS?: string;
};

const zip5 = (s: unknown): string => (String(s ?? "").match(/\d{5}/) ?? [""])[0];

/** Cari alamat tujuan berdasarkan kodepos, pilih yang kecamatan+zip paling cocok. */
export async function resolveReceiver(opts: {
  postalCode: string;
  kecamatan?: string | null;
}): Promise<{ autofillId: string; destinationCode: string; kelurahan?: string; picked: MengantarAddress } | null> {
  const zip = zip5(opts.postalCode);
  if (!zip) return null;
  const resp = await mgGet<{ data?: MengantarAddress[] }>(`address/search?keyword=${encodeURIComponent(zip)}`);
  const rows = resp.data ?? [];
  if (rows.length === 0) return null;

  const kec = normalizeName(opts.kecamatan);
  const byZip = rows.filter((r) => zip5(r.ZIP_CODE) === zip);
  const pool = byZip.length ? byZip : rows;
  // utamakan kecamatan (DISTRICT_NAME) yang cocok
  const picked = pool.find((r) => normalizeName(r.DISTRICT_NAME) === kec) ?? pool[0];
  if (!picked?._id || !picked.DESTINATION_CODE) return null;
  return {
    autofillId: picked._id,
    destinationCode: picked.DESTINATION_CODE,
    kelurahan: picked.SUBDISTRICT_NAME,
    picked,
  };
}

/** Ambil semua alamat pickup tersimpan (untuk resolve SHIPPER_AUTOFILL by nama gudang). */
export async function listPickupAddresses(): Promise<MengantarAddress[]> {
  const resp = await mgGet<{ data?: MengantarAddress[] }>("address");
  return resp.data ?? [];
}

/** Cocokkan nama gudang Scalev (mis "HAVANA STORE (KEDIRI)") ke pickup Mengantar. */
export function pickPickupByName(pickups: MengantarAddress[], warehouseName: string | null | undefined) {
  if (!warehouseName) return null;
  const target = normalizeName(warehouseName);
  return (
    pickups.find((p) => normalizeName(p.PICKUP_NAME) === target) ??
    pickups.find((p) => normalizeName(p.PICKUP_NAME).includes(target) || target.includes(normalizeName(p.PICKUP_NAME))) ??
    null
  );
}

export type CreateOrderInput = {
  receiverAutofillId: string;
  receiverName: string;
  receiverPhone: string;
  receiverAddr1: string;
  destinationCode: string;
  shipperAutofillId: string;
  courier: string; // code_mengantar, mis "JNE"
  serviceCode: string; // mis "REG"
  weight: number; // gram
  qty: number;
  goodsDesc: string;
  goodsAmount: number;
  codAmount: number; // 0 kalau non-COD
};

/**
 * Rakit payload create sesuai nama field docs Mengantar. Dikembalikan sebagai objek
 * biar bisa di-inspect saat dryRun sebelum benar-benar dikirim.
 */
export function buildCreatePayload(i: CreateOrderInput): Record<string, string> {
  const isCod = i.codAmount > 0;
  return {
    RECEIVER_AUTOFILL: i.receiverAutofillId,
    RECEIVER_NAME: i.receiverName,
    RECEIVER_PHONE: i.receiverPhone,
    RECEIVER_ADDR1: i.receiverAddr1,
    DESTINATION_CODE: i.destinationCode,
    SHIPPER_AUTOFILL: i.shipperAutofillId,
    COURIER: i.courier,
    SERVICE_CODE: i.serviceCode,
    WEIGHT: String(i.weight || 1000),
    QTY: String(i.qty || 1),
    GOODS_DESC: i.goodsDesc || "-",
    GOODS_AMOUNT: String(Math.round(i.goodsAmount || 0)),
    COD_FLAG: isCod ? "2" : "0",
    COD_AMOUNT: String(Math.round(i.codAmount || 0)),
  };
}

/** POST create order. Mengembalikan resi (cnote) bila sukses. */
export async function createOrder(payload: Record<string, string>): Promise<{ resi: string | null; raw: unknown }> {
  ensureConfig();
  const form = new FormData();
  for (const [k, v] of Object.entries(payload)) form.append(k, v);

  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(publicUrl("order"), { method: "POST", body: form, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) throw new MengantarError(`Mengantar create HTTP ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text);
    if (json?.success === false) throw new MengantarError(`Mengantar create success=false: ${text.slice(0, 300)}`);
    const data = json?.data ?? json;
    const resi = data?.cnote_no ?? data?.CNOTE_NO ?? data?.resi ?? null;
    return { resi, raw: json };
  } finally {
    clearTimeout(t);
  }
}

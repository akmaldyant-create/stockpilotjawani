// Client untuk MEMBUAT order di Mengantar (write). Terpisah dari mengantar-fetch.ts
// (yang read-only poll). Format create mengikuti Mengantar Public API: JSON body
// berisi courier, pickup, dan orders. 1 panggilan = 1 courier + 1 pickup + N orders.
//
// Alur create butuh resolusi via API Mengantar:
//   1. Penerima: /address/search?keyword=<kodepos> → pilih record yg kecamatan+zip
//      cocok → dapat _id (customerAddressDataId) + DESTINATION_CODE.
//   2. Pickup/origin: /address (alamat tersimpan) → cocokkan PICKUP_NAME dgn nama
//      gudang Scalev (mis. "HAVANA STORE (KEDIRI)") → pakai `_id` alamat pengguna.
//   3. Slot jemput: /time → pakai slot pertama yang tersedia.

import { normalizeName } from "@/lib/kodepos";
import type { MengantarAssignee } from "@/lib/mengantar-assignee";

const API_KEY = process.env.MENGANTAR_API_KEY?.replace(/\\n$/, "").trim() ?? "";
const BASE_URL = process.env.MENGANTAR_BASE_URL?.replace(/\\n$/, "").trim() ?? "";

export class MengantarError extends Error {}

function ensureConfig() {
  if (!API_KEY || !BASE_URL) throw new MengantarError("MENGANTAR_API_KEY / MENGANTAR_BASE_URL belum di-set");
}

function publicUrl(path: string): string {
  // new URL() ikut men-strip whitespace nyasar di env.
  return new URL(`${BASE_URL}/api/public/${API_KEY}/${path}`).toString();
}

const GET_ATTEMPTS = 2;

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

async function mgGet<T = unknown>(path: string, timeoutMs = 12_000): Promise<T> {
  ensureConfig();
  let lastError: unknown;
  for (let attempt = 1; attempt <= GET_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(publicUrl(path), { method: "GET", cache: "no-store", signal: controller.signal });
      const body = await res.text();
      if (!res.ok) {
        const error = new MengantarError(`Mengantar GET ${path} HTTP ${res.status}: ${body.slice(0, 200)}`);
        if (res.status < 500 && res.status !== 429) throw Object.assign(error, { fatal: true });
        throw error;
      }
      const json = JSON.parse(body);
      if (json?.success === false) {
        throw Object.assign(new MengantarError(`Mengantar GET ${path} success=false: ${body.slice(0, 200)}`), { fatal: true });
      }
      return json as T;
    } catch (error) {
      lastError = error;
      if ((error as { fatal?: boolean })?.fatal || attempt === GET_ATTEMPTS) break;
    } finally {
      clearTimeout(t);
    }
  }
  if (isAbortError(lastError)) {
    throw new MengantarError(`Mengantar GET ${path} timeout setelah ${GET_ATTEMPTS} percobaan`);
  }
  throw lastError instanceof Error ? lastError : new MengantarError(`Mengantar GET ${path} gagal`);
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
  PICKUP_AUTOFILL?: string;
};

const zip5 = (s: unknown): string => (String(s ?? "").match(/\d{5}/) ?? [""])[0];

/** Cari alamat tujuan berdasarkan kodepos, pilih yang kecamatan+zip paling cocok. */
export async function resolveReceiver(opts: {
  postalCode: string;
  kecamatan?: string | null;
}): Promise<{ autofillId: string; destinationCode: string; picked: MengantarAddress } | null> {
  const zip = zip5(opts.postalCode);
  if (!zip) return null;
  const resp = await mgGet<{ data?: MengantarAddress[] }>(`address/search?keyword=${encodeURIComponent(zip)}`);
  const rows = resp.data ?? [];
  if (rows.length === 0) return null;

  const kec = normalizeName(opts.kecamatan);
  const byZip = rows.filter((r) => zip5(r.ZIP_CODE) === zip);
  const pool = byZip.length ? byZip : rows;
  const picked = pool.find((r) => normalizeName(r.DISTRICT_NAME) === kec) ?? pool[0];
  if (!picked?._id || !picked.DESTINATION_CODE) return null;
  return { autofillId: picked._id, destinationCode: picked.DESTINATION_CODE, picked };
}

/** Ambil semua alamat pickup tersimpan (untuk resolve SHIPPER_AUTOFILL by nama gudang). */
export async function listPickupAddresses(): Promise<MengantarAddress[]> {
  const resp = await mgGet<{ data?: MengantarAddress[] }>("address");
  return resp.data ?? [];
}

/** User internal akun Mengantar yang dapat dipakai sebagai assignee order. */
export async function listMengantarAssignees(): Promise<MengantarAssignee[]> {
  const resp = await mgGet<{ data?: MengantarAssignee[] }>("my-users");
  return (resp.data ?? []).filter((assignee) => Boolean(assignee?._id));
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

export type MengantarCourierScore = { total: number; delivered: number; rts: number; undelivered: number; rate: number };
export type MengantarReceiverScore = Record<string, MengantarCourierScore>;

/** "6281223504747" / "081223504747" → "81223504747" (format yang dipakai param `search`). */
function phoneForScoreSearch(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("62")) return digits.slice(2);
  if (digits.startsWith("0")) return digits.slice(1);
  return digits;
}

/** Histori pengiriman penerima per kurir (dipakai flag buyer bermasalah, terutama luar Jawa-Bali). */
export async function getReceiverScore(phone: string): Promise<MengantarReceiverScore> {
  const search = phoneForScoreSearch(phone);
  if (!search) return {};
  const resp = await mgGet<{ data?: Record<string, unknown> }>(`getReceiverScoreByNumberUser?search=${encodeURIComponent(search)}`);
  const data = resp.data ?? {};
  const out: MengantarReceiverScore = {};
  for (const [courier, v] of Object.entries(data)) {
    if (!v || typeof v !== "object" || !("total" in v)) continue; // kurir tanpa histori dikirim sbg {}
    const c = v as { total?: number; delivered?: number; rts?: number; undelivered?: number; rate?: number };
    if (typeof c.total !== "number") continue;
    out[courier] = { total: c.total, delivered: c.delivered ?? 0, rts: c.rts ?? 0, undelivered: c.undelivered ?? 0, rate: c.rate ?? 0 };
  }
  return out;
}

export type PickupTimeSlot = { _id: string; date: number; time: string };

/** Slot waktu jemput yang tersedia, urut dari yang paling dekat. */
export async function listPickupTimeSlots(): Promise<PickupTimeSlot[]> {
  const resp = await mgGet<{ data?: PickupTimeSlot[] }>("time");
  return resp.data ?? [];
}

type MengantarOrderPayloadBase = {
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerAddressDataId: string; // _id dari address/search (penerima)
  assignee: string; // _id user dari GET /my-users
  parcelContent: string;
  destinationMark?: string;
  deliveryInstruction?: string;
  dontIncludeSubdistrict?: boolean;
  weight: number; // kg
  quantity: number;
};

export type MengantarOrderPayload = MengantarOrderPayloadBase & (
  | { COD: number; goodsValue?: never }
  | { goodsValue: number; COD?: never }
);

/** Public API Mengantar menerima 10-15 digit tanpa spasi, tanda +, atau strip. */
export function normalizeMengantarPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) {
    throw new MengantarError("Nomor penerima harus berisi 10-15 digit");
  }
  return digits;
}

/**
 * Aturan bisnis Jawani: kedua field Mengantar memakai TOTAL BAYAR Scalev.
 * COD hanya menentukan nama field (`COD` vs `goodsValue`), bukan nominalnya.
 */
export function buildMengantarPayment(isCod: boolean, totalPayment: number): { COD: number } | { goodsValue: number } {
  const normalized = Math.round(Number(totalPayment));
  if (!Number.isFinite(normalized) || normalized <= 0) {
    throw new MengantarError(`Total bayar ${isCod ? "COD" : "non-COD"} harus lebih dari 0`);
  }
  return isCod ? { COD: normalized } : { goodsValue: normalized };
}

export type CreateBatchResult = {
  success: boolean;
  data: Array<{ cnote_no?: string; DESTINATION_CODE?: string; _id?: string; [k: string]: unknown }>;
  batch?: string;
  batch_id?: string;
  errors?: unknown[];
  raw: unknown;
};

export type CreateBatchBody = {
  courier: string;
  pickup: {
    type: "scheduledPickup";
    volume: "volumeMotor";
    address_id: string;
    time_id: string;
  };
  orders: MengantarOrderPayload[];
};

export function buildCreateBatchBody(opts: {
  courier: string;
  pickupAddressId: string;
  timeId: string;
  orders: MengantarOrderPayload[];
}): CreateBatchBody {
  return {
    courier: opts.courier,
    pickup: {
      type: "scheduledPickup",
      volume: "volumeMotor",
      address_id: opts.pickupAddressId,
      time_id: opts.timeId,
    },
    orders: opts.orders,
  };
}

/**
 * Buat 1 batch order: 1 courier + 1 alamat pickup + N order.
 *   POST /order  Content-Type: application/json  { courier, pickup, orders }
 */
export async function createBatchOrder(opts: {
  courier: string;
  pickupAddressId: string;
  timeId: string;
  orders: MengantarOrderPayload[];
}): Promise<CreateBatchResult> {
  ensureConfig();
  const body = buildCreateBatchBody(opts);

  const controller = new AbortController();
  // Batch puluhan order bisa diproses lebih dari 30 detik oleh Mengantar.
  const t = setTimeout(() => controller.abort(), 120_000);
  try {
    const res = await fetch(publicUrl("order"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new MengantarError(`Mengantar create HTTP ${res.status}: ${text.slice(0, 400)}`);
    const json = JSON.parse(text);
    return {
      success: json?.success !== false,
      data: Array.isArray(json?.data) ? json.data : [],
      batch: json?.batch,
      batch_id: json?.batch_id,
      errors: json?.errors,
      raw: json,
    };
  } finally {
    clearTimeout(t);
  }
}

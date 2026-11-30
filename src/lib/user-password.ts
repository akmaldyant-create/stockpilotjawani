import { randomInt } from "node:crypto";
import { hash } from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import type { AccessSession } from "@/lib/access";
import { isSuperAdmin } from "@/lib/roles";

export const MIN_PASSWORD_LENGTH = 8;
export const GENERATED_PASSWORD_LENGTH = 20;

const LOWER = "abcdefghijkmnopqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%*-_";

function pick(alphabet: string) {
  return alphabet[randomInt(alphabet.length)]!;
}

/** Password acak panjang, dengan huruf besar, huruf kecil, angka, dan simbol. */
export function generateStrongPassword(length = GENERATED_PASSWORD_LENGTH): string {
  if (length < 12) throw new Error("Password acak terlalu pendek");
  const all = LOWER + UPPER + DIGITS + SYMBOLS;
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const current = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = current;
  }
  return chars.join("");
}

function readRequestedPassword(body: unknown): { ok: true; password: string | null } | { ok: false; error: string } {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Body tidak valid" };
  }
  const requested = (body as { password?: unknown }).password;
  if (requested == null || requested === "") return { ok: true, password: null };
  if (typeof requested !== "string" || requested.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: "Password minimal 8 karakter" };
  }
  return { ok: true, password: requested };
}

function json(body: unknown, status: number) {
  const response = NextResponse.json(body, { status });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Reset password OWNER-only. Hanya hash bcrypt yang disimpan.
 * Password baru dikembalikan sekali di response. Yang disimpan hanya hash bcrypt.
 */
export async function handlePasswordReset(
  request: NextRequest,
  userId: string,
  deps: {
    getAccess: () => Promise<AccessSession | null>;
    findUser: (id: string) => Promise<{ id: string } | null>;
    saveHash: (id: string, hashedPassword: string) => Promise<void>;
  },
): Promise<NextResponse> {
  const access = await deps.getAccess();
  if (!access) return json({ error: "Unauthorized" }, 401);
  if (!isSuperAdmin(access)) return json({ error: "Forbidden" }, 403);

  let body: unknown = {};
  const raw = await request.text();
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Body tidak valid" }, 400);
    }
  }

  const requested = readRequestedPassword(body);
  if (!requested.ok) return json({ error: requested.error }, 400);

  const user = await deps.findUser(userId);
  if (!user) return json({ error: "User tidak ditemukan" }, 404);

  const password = requested.password ?? generateStrongPassword();
  const hashedPassword = await hash(password, 10);
  try {
    await deps.saveHash(userId, hashedPassword);
  } catch (error) {
    console.error("Reset password error:", error);
    return json({ error: "Gagal reset password" }, 500);
  }

  return json({ password }, 200);
}

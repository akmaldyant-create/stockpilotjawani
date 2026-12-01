const textEncoder = new TextEncoder();
const ROLES_TOKEN_MESSAGE = "bosbot-roles-v1:stokin";

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function bytesOf(value: string) {
  return textEncoder.encode(value);
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
  );
  return new Uint8Array(digest);
}

function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left[index] ^ right[index];
  return diff === 0;
}

/** hex(HMAC-SHA256(BOSBOT_SSO_SECRET, "bosbot-roles-v1:stokin")), huruf kecil. */
export async function computeBosbotRolesToken(secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    bytesOf(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, bytesOf(ROLES_TOKEN_MESSAGE));
  return toHex(new Uint8Array(signature));
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await sha256Bytes(bytesOf(value)));
}

/**
 * Secret kosong selalu ditolak. Perbandingan lewat hash SHA-256 supaya panjang
 * token tidak memotong pemeriksaan, lalu XOR byte (Web Crypto, Node dan Workers).
 */
export async function bosbotRolesBearerOk(
  authorization: string | null | undefined,
  secret: string | null | undefined,
): Promise<boolean> {
  const trimmedSecret = secret?.trim() ?? "";
  if (!trimmedSecret) return false;
  const expected = await computeBosbotRolesToken(trimmedSecret);
  const header = authorization?.trim() ?? "";
  const presented = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim().toLowerCase() : "";
  const [left, right] = await Promise.all([
    sha256Bytes(bytesOf(expected)),
    sha256Bytes(bytesOf(presented)),
  ]);
  return timingSafeEqual(left, right);
}

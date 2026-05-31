import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

const STAFF_ALLOWED_PREFIXES = [
  "/packing-scan",
  "/stock-opname",
  "/api/packing-scan",
  "/api/returns",
  "/api/opname",
  "/api/packers",
  "/api/warehouses",
];

// Path read-only buat staff: cuma method GET yang lolos.
// Dipakai supaya retur manual bisa search produk tanpa membuka POST/PUT/DELETE.
const STAFF_READONLY_GET_PREFIXES = ["/api/products"];

const PUBLIC_PREFIXES = ["/api/auth", "/login"];

function isStaffAllowed(pathname: string, method: string): boolean {
  if (PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  if (
    STAFF_ALLOWED_PREFIXES.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`)
    )
  ) {
    return true;
  }
  if (method === "GET") {
    return STAFF_READONLY_GET_PREFIXES.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`)
    );
  }
  return false;
}

// HEAD_ADVERTISER dikunci ke area approval saja.
// Boleh: halaman /approval; GET daftar/detail PO + sidebar-alerts (badge); POST finalize approval.
// Selain itu diblok (API → 403, page → redirect /approval).
function isHeadAdvAllowed(pathname: string, method: string): boolean {
  if (PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  if (pathname === "/approval" || pathname.startsWith("/approval/")) return true;
  if (method === "POST" && /^\/api\/purchase-orders\/[^/]+\/approve$/.test(pathname)) return true;
  if (method === "GET") {
    if (pathname.startsWith("/api/purchase-orders")) return true;
    if (pathname === "/api/sidebar-alerts") return true;
  }
  return false;
}

export async function proxy(req: NextRequest) {
  // Bypass proxy untuk Vercel cron (Bearer CRON_SECRET). Auth dicek di route level.
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get("authorization");
    if (auth === `Bearer ${cronSecret}`) return NextResponse.next();
  }

  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  const { pathname } = req.nextUrl;

  if (!token) {
    if (PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) {
      return NextResponse.next();
    }
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (token.role === "WAREHOUSE_STAFF") {
    if (!isStaffAllowed(pathname, req.method)) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      return NextResponse.redirect(new URL("/packing-scan", req.url));
    }
  }

  if (token.role === "HEAD_ADVERTISER") {
    if (!isHeadAdvAllowed(pathname, req.method)) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      return NextResponse.redirect(new URL("/approval", req.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};

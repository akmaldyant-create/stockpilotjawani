import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import type { UserRole } from "@prisma/client";
import { effectiveFeatures, canAccessPath, homePathForFeatures } from "@/lib/features";
import {
  isCronBearerRequest,
  isJdmProductProvisioningRequest,
  isStockpilotReadOnlyRequest,
} from "@/lib/server-api-auth";

const PUBLIC_PREFIXES = ["/api/auth", "/login"];

export async function proxy(req: NextRequest) {
  // Bypass server-to-server dibatasi per method + path. Route tujuan tetap
  // melakukan pemeriksaan token sendiri sebelum membaca data atau menjalankan cron.
  if (
    isStockpilotReadOnlyRequest(req)
    || isJdmProductProvisioningRequest(req)
    || isCronBearerRequest(req)
  ) {
    return NextResponse.next();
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

  // User nonaktif (token di-refresh oleh jwt callback) → tendang keluar.
  // Catatan: token cookie bisa agak basi; enforcement authoritative ada di
  // (app)/layout.tsx (getServerSession → re-fetch DB) + getAccess di tiap API route.
  if (token.isActive === false) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Akun nonaktif" }, { status: 401 });
    }
    if (!PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) {
      return NextResponse.redirect(new URL("/login", req.url));
    }
    return NextResponse.next();
  }

  const features = effectiveFeatures(
    token.role as UserRole | undefined,
    (token.allowedFeatures as string[] | undefined) ?? []
  );

  // Viewer stok hanya menerima DTO inventory. Endpoint produk memuat data yang
  // lebih luas (termasuk HPP pada beberapa view), jadi blok juga di lapisan awal.
  if (token.role === "STOCK_VIEWER" && pathname.startsWith("/api/products")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (!canAccessPath(features, pathname, req.method)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.redirect(new URL(homePathForFeatures(features), req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};

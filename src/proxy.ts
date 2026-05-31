import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import type { UserRole } from "@prisma/client";
import { effectiveFeatures, canAccessPath, homePathForFeatures } from "@/lib/features";

const PUBLIC_PREFIXES = ["/api/auth", "/login"];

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

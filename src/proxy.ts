import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { effectiveFeatures, canAccessPath, homePathForFeatures } from "@/lib/features";
import { isMutationMethod, isMutationOriginAllowed } from "@/lib/origin-guard";
import { deniesProductApi } from "@/lib/roles";
import {
  isBosbotRolesRequest,
  isCronBearerRequest,
  isJdmProductProvisioningRequest,
  isStockpilotReadOnlyRequest,
} from "@/lib/server-api-auth";
import {
  buildBosbotHqLoginUrl,
  buildPublicRequestUrl,
  getBosbotSsoSecret,
  getRequestHostname,
  isBosbotDomain,
  isBosbotSsoSessionStale,
  readBosbotCookieFromHeader,
  readStokinAppRole,
  verifyBosbotSsoToken,
} from "@/lib/bosbot-sso";

const PUBLIC_PREFIXES = ["/api/auth", "/login"];

// Next.js 16 menjalankan file ini di runtime Node. Isinya hanya Web API
// (Request, URL, crypto.subtle). `runtime` tidak boleh di-set di proxy: Next
// melempar error. Kalau OpenNext tidak menjalankan proxy Node di preview,
// fallback yang dipakai adalah edge (A). Fallback B tidak dipilih di S4.

export async function proxy(req: NextRequest) {
  // Bypass server-to-server dibatasi per method + path. Route tujuan tetap
  // melakukan pemeriksaan token sendiri sebelum membaca data atau menjalankan cron.
  if (
    isBosbotRolesRequest(req)
    || isStockpilotReadOnlyRequest(req)
    || isJdmProductProvisioningRequest(req)
    || isCronBearerRequest(req)
  ) {
    return NextResponse.next();
  }

  const { pathname, search } = req.nextUrl;
  const isPublic = PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
  const ssoSecret = getBosbotSsoSecret();
  const requestHost = getRequestHostname(req.headers, req.nextUrl.hostname);
  const enforceBosbotSso = Boolean(ssoSecret) && isBosbotDomain(requestHost);

  if (pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/") && isMutationMethod(req.method)) {
    const expectedOrigin = new URL(buildPublicRequestUrl(req.headers, req.nextUrl.hostname, "/")).origin;
    if (!isMutationOriginAllowed(req.headers, expectedOrigin)) {
      return NextResponse.json({ error: "Origin tidak diizinkan" }, { status: 403 });
    }
  }

  let ssoEmail: string | null = null;
  let ssoSub: string | null = null;
  let ssoRole: string | null = null;
  let ssoVer: number | null = null;
  if (enforceBosbotSso && !isPublic) {
    const ssoToken = readBosbotCookieFromHeader(req.headers.get("cookie"));
    const sso = await verifyBosbotSsoToken(ssoToken, ssoSecret, "stokin");
    if (sso.status === "missing" || sso.status === "invalid") {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Belum login di Bosbot HQ" }, { status: 401 });
      }
      const nextPublicUrl = buildPublicRequestUrl(req.headers, req.nextUrl.hostname, `${pathname}${search}`);
      return NextResponse.redirect(buildBosbotHqLoginUrl(nextPublicUrl));
    }
    if (sso.status === "forbidden") {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Akun belum punya akses ke Stokin" }, { status: 403 });
      }
      const forbiddenUrl = new URL("/login", req.url);
      forbiddenUrl.searchParams.set("error", "forbidden");
      return NextResponse.redirect(forbiddenUrl);
    }
    ssoEmail = sso.payload.email.trim().toLowerCase();
    ssoSub = sso.payload.sub.trim();
    ssoRole = readStokinAppRole(sso.payload);
    ssoVer = typeof sso.payload.ver === "number" ? sso.payload.ver : null;
  }

  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  if (!enforceBosbotSso && ssoSecret && !isPublic && token?.bosbotSub) {
    const ssoToken = readBosbotCookieFromHeader(req.headers.get("cookie"));
    if (ssoToken) {
      const sso = await verifyBosbotSsoToken(ssoToken, ssoSecret, "stokin");
      if (sso.status !== "ok") {
        ssoEmail = "__invalid__";
      } else {
        ssoEmail = sso.payload.email.trim().toLowerCase();
        ssoSub = sso.payload.sub.trim();
        ssoRole = readStokinAppRole(sso.payload);
        ssoVer = typeof sso.payload.ver === "number" ? sso.payload.ver : null;
      }
    }
  }
  const ssoSessionStale = isBosbotSsoSessionStale({
    ssoEmail,
    ssoSub,
    ssoRole,
    ssoVer,
    sessionEmail: typeof token?.email === "string" ? token.email : null,
    sessionSub: typeof token?.bosbotSub === "string" ? token.bosbotSub : null,
    sessionVer: typeof token?.bosbotVer === "number" ? token.bosbotVer : null,
    sessionRole: typeof token?.roleKey === "string" && token.roleKey
      ? token.roleKey
      : (typeof token?.role === "string" ? token.role : null),
    sessionWarehouseId: typeof token?.warehouseId === "string" ? token.warehouseId : null,
    sessionWarehouseScoped: typeof token?.warehouseScoped === "boolean" ? token.warehouseScoped : undefined,
  });

  if (!token || ssoSessionStale) {
    if (isPublic) {
      return NextResponse.next();
    }
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  // User nonaktif (token di-refresh oleh jwt callback) → tendang keluar.
  // Catatan: token cookie bisa agak basi; enforcement authoritative ada di
  // (app)/layout.tsx (getServerSession → re-fetch DB) + getAccess di tiap API route.
  if (token.isActive === false) {
    if (isPublic) {
      return NextResponse.next();
    }
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Akun nonaktif" }, { status: 401 });
    }
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  const tokenSubject = {
    role: typeof token.role === "string" ? token.role : null,
    roleKey: typeof token.roleKey === "string" ? token.roleKey : null,
    permissions: Array.isArray(token.permissions) ? token.permissions as string[] : undefined,
    warehouseScoped: typeof token.warehouseScoped === "boolean" ? token.warehouseScoped : undefined,
    warehouseId: typeof token.warehouseId === "string" ? token.warehouseId : null,
  };
  const features = effectiveFeatures(
    tokenSubject,
    (token.allowedFeatures as string[] | undefined) ?? []
  );

  // Katalog produk ditolak tanpa catalog.view. PACKER tetap boleh GET /api/products/lite.
  if (pathname.startsWith("/api/products") && deniesProductApi(tokenSubject, req.method, pathname)) {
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

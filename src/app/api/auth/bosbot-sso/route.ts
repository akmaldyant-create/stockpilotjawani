import { revokeHqSession, verifyHqSession } from "@/lib/bosbot-hq-client";
import {
  buildClearBosbotCookieHeader,
  buildPublicRequestUrl,
  getBosbotSsoSecret,
  getRequestHostname,
  isBosbotSsoEnabled,
  readBosbotCookieFromHeader,
  verifyBosbotSsoRequest,
  verifyBosbotSsoToken,
} from "@/lib/bosbot-sso";
import { isMutationOriginAllowed } from "@/lib/origin-guard";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: Request) {
  if (!isBosbotSsoEnabled()) {
    return Response.json(
      { enabled: false, status: "disabled" },
      { headers: NO_STORE_HEADERS }
    );
  }

  const sso = await verifyBosbotSsoRequest(request, "stokin");
  if (sso.status === "ok") {
    const hqCheck = await verifyHqSession(sso.payload.sub, sso.payload.ver ?? null);
    if (!hqCheck.verified) {
      if (hqCheck.reason === "app_revoked" || hqCheck.reason === "password_change_required") {
        return Response.json(
          { enabled: true, status: "forbidden", reason: hqCheck.reason },
          { headers: NO_STORE_HEADERS }
        );
      }
      const url = new URL(request.url);
      const hostname = getRequestHostname(request.headers, url.hostname);
      return Response.json(
        { enabled: true, status: "invalid", reason: hqCheck.reason },
        { headers: { ...NO_STORE_HEADERS, "Set-Cookie": buildClearBosbotCookieHeader(hostname) } }
      );
    }
    return Response.json(
      {
        enabled: true,
        status: "ok",
        email: (hqCheck.data?.email || sso.payload.email).trim().toLowerCase(),
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  return Response.json(
    { enabled: true, status: sso.status },
    { headers: NO_STORE_HEADERS }
  );
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const expectedOrigin = new URL(buildPublicRequestUrl(request.headers, url.hostname, "/")).origin;
  if (!isMutationOriginAllowed(request.headers, expectedOrigin)) {
    return Response.json(
      { error: "Origin tidak diizinkan" },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  const hostname = getRequestHostname(request.headers, url.hostname);
  const secret = getBosbotSsoSecret();
  const token = readBosbotCookieFromHeader(request.headers.get("cookie"));
  if (secret && token) {
    const verified = await verifyBosbotSsoToken(token, secret, "");
    if (verified.status === "ok" && verified.payload.sub) {
      await revokeHqSession(verified.payload.sub);
    }
  }
  return Response.json(
    { ok: true },
    {
      headers: {
        ...NO_STORE_HEADERS,
        "Set-Cookie": buildClearBosbotCookieHeader(hostname),
      },
    }
  );
}

import {
  buildClearBosbotCookieHeader,
  getRequestHostname,
  isBosbotSsoEnabled,
  verifyBosbotSsoRequest,
} from "@/lib/bosbot-sso";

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
    return Response.json(
      {
        enabled: true,
        status: "ok",
        email: sso.payload.email.trim().toLowerCase(),
        role: sso.role,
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
  const hostname = getRequestHostname(request.headers, url.hostname);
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

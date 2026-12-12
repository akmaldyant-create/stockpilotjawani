const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isMutationMethod(method: string): boolean {
  return MUTATION_METHODS.has(method.toUpperCase());
}

/**
 * Validasi same-origin untuk mutasi berbasis cookie agar subdomain saudara (`*.bosbot.id`)
 * tidak bisa memicu mutasi lintas-origin meski memakai cookie `SameSite=Lax`.
 */
export function isMutationOriginAllowed(headers: Headers, expectedOrigin: string): boolean {
  const origin = headers.get("origin");
  if (origin && origin !== expectedOrigin) {
    return false;
  }
  const secFetchSite = (headers.get("sec-fetch-site") || "").trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return false;
  }
  const referer = headers.get("referer");
  if (referer) {
    try {
      if (new URL(referer).origin !== expectedOrigin) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

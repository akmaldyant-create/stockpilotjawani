"use client";

import { useEffect, useRef, useState } from "react";
import { signIn, getSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogoMark } from "@/components/logo";
import {
  BOSBOT_HQ_URL,
  BOSBOT_SSO_INVALID_ROLE,
  BOSBOT_SSO_MISSING_WAREHOUSE,
  BOSBOT_SSO_PASSWORD_CHANGE_REQUIRED,
  buildBosbotHqChangePasswordUrl,
  buildBosbotHqLoginUrl,
  isBosbotDomain,
  sanitizeCallbackPath,
} from "@/lib/bosbot-sso";
import { homePathForRole } from "@/lib/roles";

const LOGIN_ERROR_ID = "login-error";
const LOGIN_ERROR = "Email atau password salah. Periksa email dan password, lalu coba lagi.";

type SsoViewState =
  | "checking"
  | "syncing"
  | "forbidden"
  | "password_change_required"
  | "sync_error"
  | "invalid_role"
  | "missing_warehouse"
  | "redirecting"
  | "credentials";

function isSsoBlock(state: SsoViewState): boolean {
  return (
    state === "forbidden"
    || state === "password_change_required"
    || state === "sync_error"
    || state === "invalid_role"
    || state === "missing_warehouse"
  );
}

function ssoBlockTitle(state: SsoViewState): string {
  if (state === "password_change_required") return "Ganti password awal terlebih dahulu";
  if (state === "forbidden") return "Akses Stokin belum aktif";
  if (state === "invalid_role") return "Peran Stokin tidak valid";
  if (state === "missing_warehouse") return "Gudang belum diatur";
  return "Gagal menyambungkan sesi";
}

function ssoBlockMessage(state: SsoViewState, email: string): string {
  if (state === "password_change_required") {
    return "Akun Bosbot HQ Anda masih memakai password awal. Ganti password di Bosbot HQ terlebih dahulu, lalu masuk kembali ke Stokin.";
  }
  if (state === "forbidden") {
    return "Akun Bosbot HQ Anda belum memiliki izin akses ke Stokin. Hubungi admin untuk mengaktifkan akses.";
  }
  if (state === "invalid_role") {
    return "Peran Stokin dari Bosbot HQ kosong atau tidak valid. Login ditolak. Minta Owner memperbaiki peran di Bosbot HQ.";
  }
  if (state === "missing_warehouse") {
    return "Akun staf gudang belum ditautkan ke gudang di Stokin. Minta Owner mengisi gudang di menu Pengguna.";
  }
  if (!email) {
    return "Tidak dapat memeriksa sesi Bosbot HQ saat ini. Coba muat ulang halaman atau masuk ulang lewat Bosbot HQ.";
  }
  return `Akun Bosbot HQ Anda (${email}) belum terdaftar atau nonaktif di Stokin. Minta Owner menambahkan di menu Pengguna.`;
}

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [ssoState, setSsoState] = useState<SsoViewState>("checking");
  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoEmail, setSsoEmail] = useState("");
  const [ssoNextUrl, setSsoNextUrl] = useState<string | null>(null);
  const loadingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    async function checkBosbotSso() {
      const params = new URLSearchParams(window.location.search);
      const callbackPath = sanitizeCallbackPath(params.get("callbackUrl"));
      const nextUrl = callbackPath ? new URL(callbackPath, window.location.origin).toString() : `${window.location.origin}/`;
      setSsoNextUrl(nextUrl);
      const errorParam = params.get("error");

      if (errorParam === "forbidden") {
        setSsoState("forbidden");
        return;
      }

      try {
        const res = await fetch("/api/auth/bosbot-sso", { cache: "no-store" });
        if (!res.ok) throw new Error(`SSO check failed (${res.status})`);
        const data = (await res.json()) as { enabled?: boolean; status?: string; reason?: string; email?: string };
        if (cancelled) return;

        if (!data.enabled) {
          setSsoEnabled(false);
          setSsoState("credentials");
          return;
        }
        setSsoEnabled(true);

        if (data.reason === BOSBOT_SSO_PASSWORD_CHANGE_REQUIRED) {
          setSsoState("password_change_required");
          return;
        }

        if (data.status === "forbidden") {
          setSsoState("forbidden");
          return;
        }

        if (data.status === "ok") {
          const email = typeof data.email === "string" ? data.email : "";
          setSsoEmail(email);
          setSsoState("syncing");
          const result = await signIn("bosbot-sso", { redirect: false });
          if (cancelled) return;
          if (!result?.ok || result?.error) {
            if (result?.error === BOSBOT_SSO_PASSWORD_CHANGE_REQUIRED) {
              setSsoState("password_change_required");
              return;
            }
            if (result?.error === BOSBOT_SSO_INVALID_ROLE) {
              setSsoState("invalid_role");
              return;
            }
            if (result?.error === BOSBOT_SSO_MISSING_WAREHOUSE) {
              setSsoState("missing_warehouse");
              return;
            }
            setSsoState("sync_error");
            return;
          }
          const session = await getSession();
          router.replace(callbackPath ?? homePathForRole(session?.user));
          router.refresh();
          return;
        }

        if (isBosbotDomain(window.location.hostname)) {
          setSsoState("redirecting");
          window.location.href = buildBosbotHqLoginUrl(nextUrl);
          return;
        }

        setSsoState("credentials");
      } catch {
        if (!cancelled) {
          if (isBosbotDomain(window.location.hostname)) {
            setSsoEnabled(true);
            setSsoState("sync_error");
          } else {
            setSsoState("credentials");
          }
        }
      }
    }

    void checkBosbotSso();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError("");

    const formData = new FormData(e.currentTarget);
    const result = await signIn("credentials", {
      email: formData.get("email") as string,
      password: formData.get("password") as string,
      redirect: false,
    });

    if (result?.error) {
      setError(LOGIN_ERROR);
      loadingRef.current = false;
      setLoading(false);
    } else {
      const params = new URLSearchParams(window.location.search);
      const callbackPath = sanitizeCallbackPath(params.get("callbackUrl"));
      const session = await getSession();
      router.push(callbackPath ?? homePathForRole(session?.user));
      router.refresh();
    }
  }

  const invalid = error ? true : undefined;

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-6 py-6">
      <div className="w-full max-w-[400px] rounded-[20px] border border-border bg-card p-8 shadow-md">
        <div className="mb-6 flex items-center gap-3">
          <LogoMark className="h-10 w-10 shrink-0 rounded-[10px]" />
          <div>
            <div className="text-[17px] font-semibold tracking-tight text-foreground">Stokin</div>
            <div className="text-[12.5px] text-muted-foreground">Inventory Control</div>
          </div>
        </div>

        {ssoState === "checking" || ssoState === "syncing" || ssoState === "redirecting" ? (
          <div className="py-6 text-center space-y-3">
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden="true" />
            <p className="text-[13.5px] text-muted-foreground">
              {ssoState === "syncing"
                ? "Menyambungkan sesi Bosbot HQ…"
                : ssoState === "redirecting"
                  ? "Mengarahkan ke Bosbot HQ…"
                  : "Memeriksa sesi…"}
            </p>
          </div>
        ) : isSsoBlock(ssoState) ? (
          <div className="space-y-4">
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">
              {ssoBlockTitle(ssoState)}
            </h1>
            <p className="rounded-[10px] border border-danger-border bg-danger-muted px-3 py-2.5 text-[13px] text-danger">
              {ssoBlockMessage(ssoState, ssoEmail)}
            </p>
            <div className="space-y-2">
              {ssoState !== "forbidden" && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full h-10 text-sm font-medium"
                  onClick={() => window.location.reload()}
                >
                  Coba lagi
                </Button>
              )}
              <a
                href={ssoState === "password_change_required" ? buildBosbotHqChangePasswordUrl(ssoNextUrl) : `${BOSBOT_HQ_URL}/`}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                {ssoState === "password_change_required" ? "Ganti password di Bosbot HQ" : "Kembali ke Bosbot HQ"}
              </a>
            </div>
          </div>
        ) : (
          <>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">
              {ssoEnabled ? "Masuk ke Stokin" : "Masuk ke workspace"}
            </h1>
            <p className="mt-1 mb-5 text-[13.5px] text-muted-foreground">
              {ssoEnabled
                ? "Tim internal masuk lewat Bosbot HQ. Mitra Gudang Luar gunakan form di bawah."
                : "Kelola stok gudang, pengiriman, dan retur"}
            </p>

            {ssoEnabled && (
              <div className="mb-5 space-y-3">
                <Button
                  type="button"
                  className="w-full h-10 text-sm font-medium"
                  onClick={() => {
                    const params = new URLSearchParams(window.location.search);
                    const callbackPath = sanitizeCallbackPath(params.get("callbackUrl"));
                    const nextUrl = callbackPath
                      ? new URL(callbackPath, window.location.origin).toString()
                      : window.location.origin + "/";
                    window.location.href = buildBosbotHqLoginUrl(nextUrl);
                  }}
                >
                  Masuk lewat Bosbot HQ
                </Button>
                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-border" />
                  <span className="px-2.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Login Mitra Eksternal (Gudang Luar)
                  </span>
                  <div className="flex-grow border-t border-border" />
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-[12.5px] font-medium text-[var(--bos-ink-2)]">
                  Email
                </Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  autoCapitalize="none"
                  placeholder="nama@email.com"
                  className="h-10"
                  required
                  aria-invalid={invalid}
                  aria-describedby={error ? LOGIN_ERROR_ID : undefined}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password" className="text-[12.5px] font-medium text-[var(--bos-ink-2)]">
                  Password
                </Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Masukkan password"
                  className="h-10"
                  required
                  aria-invalid={invalid}
                  aria-describedby={error ? LOGIN_ERROR_ID : undefined}
                />
              </div>
              {error && (
                <p
                  id={LOGIN_ERROR_ID}
                  role="alert"
                  className="rounded-[10px] border border-danger-border bg-danger-muted px-3 py-2.5 text-[13px] text-danger"
                >
                  {error}
                </p>
              )}
              <Button
                type="submit"
                className="w-full h-10 text-sm font-medium aria-disabled:opacity-70"
                aria-disabled={loading || undefined}
                aria-busy={loading || undefined}
              >
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                {loading ? "Memproses…" : "Masuk"}
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

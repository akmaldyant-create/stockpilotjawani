"use client";

import { useRef, useState } from "react";
import { signIn, getSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogoMark } from "@/components/logo";

const LOGIN_ERROR_ID = "login-error";
const LOGIN_ERROR = "Email atau password salah. Periksa email dan password, lalu coba lagi.";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);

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
      const session = await getSession();
      const role = session?.user?.role;
      router.push(
        role === "HEAD_ADVERTISER"
          ? "/approval"
          : role === "FINANCE"
            ? "/pembelian"
            : role === "STOCK_VIEWER"
              ? "/inventory"
              : "/dashboard"
      );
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

        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">Masuk ke workspace</h1>
        <p className="mt-1 mb-6 text-[13.5px] text-muted-foreground">
          Kelola stok gudang, pengiriman, dan retur
        </p>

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
      </div>
    </div>
  );
}

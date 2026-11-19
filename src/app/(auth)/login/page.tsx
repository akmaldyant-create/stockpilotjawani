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
    <div className="min-h-screen flex items-center justify-center bg-card px-4">
      <div className="w-full max-w-sm space-y-8">
        <div className="text-center">
          <LogoMark className="mx-auto mb-4 h-14 w-14" />
          <h1 className="text-2xl font-bold text-foreground">StockPilot</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Masuk ke akun Anda
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              autoCapitalize="none"
              placeholder="admin@inventory.app"
              className="h-11"
              required
              aria-invalid={invalid}
              aria-describedby={error ? LOGIN_ERROR_ID : undefined}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              className="h-11"
              required
              aria-invalid={invalid}
              aria-describedby={error ? LOGIN_ERROR_ID : undefined}
            />
          </div>
          {error && (
            <p id={LOGIN_ERROR_ID} role="alert" className="text-sm text-destructive">{error}</p>
          )}
          <Button
            type="submit"
            className="w-full h-11 text-sm font-semibold aria-disabled:opacity-70"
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

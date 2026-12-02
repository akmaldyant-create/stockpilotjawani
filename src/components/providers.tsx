"use client";

import { SessionProvider } from "next-auth/react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    // Semua API route & server component tetap memverifikasi sesi + RBAC live lewat getAccess() / getServerSession().
    <SessionProvider refetchOnWindowFocus={false}>
      <TooltipProvider>
        {children}
        <Toaster position="top-right" />
      </TooltipProvider>
    </SessionProvider>
  );
}

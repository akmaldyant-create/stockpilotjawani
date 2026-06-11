import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
}

/**
 * Logo — free-standing two-tone indigo (icon only, tanpa container).
 * Pakai di background terang (login marketing, hero, dokumen).
 */
export function Logo({ className }: LogoProps) {
  return (
    <svg
      viewBox="0 0 96 96"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("inline-block", className)}
      role="img"
      aria-label="StockPilot"
    >
      <path
        d="M16 32 L32 32 L32 40 L78 40 L78 80 L16 80 L16 64 L62 64 L62 56 L16 56 Z"
        fill="#315fcf"
      />
      <path
        d="M16 16 L78 16 L92 24 L78 32 L16 32 Z"
        fill="#83a4e7"
      />
    </svg>
  );
}

/**
 * LogoMark — versi rounded-square (indigo container + white S + light accent).
 * Pakai untuk app-icon style: login page, sidebar brand, splash.
 */
export function LogoMark({ className }: LogoProps) {
  return (
    <svg
      viewBox="0 0 96 96"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("inline-block", className)}
      role="img"
      aria-label="StockPilot"
    >
      <rect width="96" height="96" rx="22" fill="#315fcf" />
      <path
        d="M16 32 L32 32 L32 40 L78 40 L78 80 L16 80 L16 64 L62 64 L62 56 L16 56 Z"
        fill="#ffffff"
      />
      <path
        d="M16 16 L78 16 L92 24 L78 32 L16 32 Z"
        fill="#83a4e7"
      />
    </svg>
  );
}

/**
 * LogoMono — monochrome via `currentColor`. Bisa di-tint via Tailwind text-* class.
 * Pakai di sidebar/mobile-nav (dark bg) dengan className="text-sidebar-primary" atau text-white.
 */
export function LogoMono({ className }: LogoProps) {
  return (
    <svg
      viewBox="0 0 96 96"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("inline-block", className)}
      role="img"
      aria-label="StockPilot"
    >
      <path
        d="M16 32 L32 32 L32 40 L78 40 L78 80 L16 80 L16 64 L62 64 L62 56 L16 56 Z"
        fill="currentColor"
      />
      <path
        d="M16 16 L78 16 L92 24 L78 32 L16 32 Z"
        fill="currentColor"
      />
    </svg>
  );
}

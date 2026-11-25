import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
}

const STOKIN_LID_LEFT = "M 56 32 L 119 32 L 119 72 L 34 72 L 34 54 Q 34 32 56 32 Z";
const STOKIN_LID_RIGHT = "M 137 32 L 200 32 Q 222 32 222 54 L 222 72 L 137 72 Z";
const STOKIN_BODY =
  "M 34 86 L 222 86 L 222 200 Q 222 224 198 224 L 58 224 Q 34 224 34 200 Z M 102 108 L 168 108 L 168 128 L 110 128 L 110 144 L 154 144 Q 170 144 170 160 L 170 186 Q 170 202 154 202 L 88 202 L 88 182 L 146 182 L 146 164 L 102 164 Q 86 164 86 148 L 86 124 Q 86 108 102 108 Z";

/**
 * Logo — free-standing Stokin brand mark (#0284C7).
 */
export function Logo({ className }: LogoProps) {
  return (
    <svg
      viewBox="0 0 256 256"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("inline-block", className)}
      role="img"
      aria-label="Stokin"
    >
      <g fill="#0284C7">
        <path d={STOKIN_LID_LEFT} />
        <path d={STOKIN_LID_RIGHT} />
        <path fillRule="evenodd" d={STOKIN_BODY} />
      </g>
    </svg>
  );
}

/**
 * LogoMark — app-icon tile (soft sky tint #F0F9FF + border + #0284C7 mark, matching Bosbot HQ).
 */
export function LogoMark({ className }: LogoProps) {
  return (
    <svg
      viewBox="0 0 256 256"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("inline-block", className)}
      role="img"
      aria-label="Stokin"
    >
      <rect width="256" height="256" rx="58" fill="#F0F9FF" />
      <rect
        x="4"
        y="4"
        width="248"
        height="248"
        rx="54"
        fill="none"
        stroke="rgba(2, 132, 199, 0.22)"
        strokeWidth="8"
      />
      <g transform="translate(22.14 22.14) scale(0.827)" fill="#0284C7">
        <path d={STOKIN_LID_LEFT} />
        <path d={STOKIN_LID_RIGHT} />
        <path fillRule="evenodd" d={STOKIN_BODY} />
      </g>
    </svg>
  );
}

/**
 * LogoMono — monochrome via `currentColor`.
 */
export function LogoMono({ className }: LogoProps) {
  return (
    <svg
      viewBox="0 0 256 256"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("inline-block", className)}
      role="img"
      aria-label="Stokin"
    >
      <g fill="currentColor">
        <path d={STOKIN_LID_LEFT} />
        <path d={STOKIN_LID_RIGHT} />
        <path fillRule="evenodd" d={STOKIN_BODY} />
      </g>
    </svg>
  );
}

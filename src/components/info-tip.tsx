"use client";

import { useRef, useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pinnedRef = useRef(false);
  return (
    <Tooltip
      open={open}
      onOpenChange={(next, details) => {
        const reason = details.reason;
        if (!next && pinnedRef.current && (reason === "trigger-hover" || reason === "trigger-press")) return;
        if (!next) pinnedRef.current = false;
        setOpen(next);
      }}
    >
      <TooltipTrigger
        type="button"
        aria-label={label}
        closeOnClick={false}
        onClick={(event) => {
          event.stopPropagation();
          pinnedRef.current = true;
          setOpen(true);
        }}
        className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[11px] leading-none text-current outline-none before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-x-1/2 before:-translate-y-1/2 before:content-[''] hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden="true">ⓘ</span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="block max-w-[240px] whitespace-normal text-left leading-snug">
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

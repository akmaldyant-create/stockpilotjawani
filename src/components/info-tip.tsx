"use client";

import * as React from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * Hover-only tooltip wrapper around any trigger (title, pill, KPI label, badge).
 * Renders children directly via TooltipTrigger asChild when children is a React element
 * so block/heading elements (h1, h2) are never nested inside a <span>.
 */
export function InfoTip({
  tip,
  children,
  side = "top",
  className,
}: {
  tip: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
}) {
  const trigger = React.isValidElement<{ className?: string }>(children) ? (
    React.cloneElement(children, {
      className: cn(children.props.className, className),
    })
  ) : (
    <span className={cn("inline-flex items-center", className)}>{children}</span>
  );

  return (
    <Tooltip>
      <TooltipTrigger render={trigger} />
      <TooltipContent
        side={side}
        className="max-w-[260px] text-[12px] leading-relaxed font-normal"
      >
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}

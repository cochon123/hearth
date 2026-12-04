"use client";

import { BrainIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { observeVisibleAnimation, usePrefersReducedMotion } from "@/editor/experience/motion";
import { THINKING } from "./copy";

export function LiveActivityRow({
  label,
  icon,
  active = false,
  failed = false,
}: {
  label: ReactNode;
  icon?: ReactNode;
  active?: boolean;
  failed?: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  const animated = active && !failed && !reduced;
  return (
    <div
      ref={animated ? observeVisibleAnimation : undefined}
      data-live-activity={active ? "active" : "idle"}
      className="relative min-h-6 w-fit max-w-full min-w-0 overflow-hidden rounded-md text-sm leading-relaxed"
    >
      <LiveActivityContent label={label} icon={icon} failed={failed} active={animated} />
    </div>
  );
}

function LiveActivityContent({
  label,
  icon,
  failed = false,
  active = false,
}: {
  label: ReactNode;
  icon?: ReactNode;
  failed?: boolean;
  active?: boolean;
}) {
  return (
    <span className={cn("flex min-h-6 min-w-0 items-center gap-1.5 px-1 py-0.5", "text-muted-foreground")}>
      {icon ? (
        <span className={cn("flex size-4 shrink-0 items-center justify-center", failed ? "text-destructive/70" : "text-muted-foreground")}>
          {icon}
        </span>
      ) : null}
      <span className={cn("min-w-0 flex-1 truncate", active && "live-tool-shine")}>{label}</span>
    </span>
  );
}

export function ThinkingIndicator({ live, label = THINKING }: { live: boolean; label?: string }) {
  // Text-only sweep: the label carries the shine gradient itself, so the
  // background never shifts and there is no second text raster that could
  // ghost. Same mechanism as live tool rows.
  return (
    <LiveActivityRow
      label={label}
      icon={live ? <BrainIcon className="size-4 stroke-[1.8]" aria-hidden /> : undefined}
      active={live}
    />
  );
}

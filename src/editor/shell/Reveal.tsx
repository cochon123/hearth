"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Something in a row of controls that is there in some views and not in others (the floors in the walkthrough, "All" on the plan). It gives up its width, and the gap before it, over the fast motion
 * token instead of vanishing, so the row beside it moves with it and nothing jumps; while it is away it is out of reach of the pointer, the keyboard and a screen reader.
 * `away` is the negative margin that takes the row's gap back (the row's own `gap-*`, negated).
 */
export function Reveal({ shown, away = "-ml-1.5", className, children }: { shown: boolean; away?: string; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "grid min-w-0 transition-[grid-template-columns,margin,opacity] duration-(--duration-fast) ease-[var(--ease-smooth-out)]",
        shown ? "grid-cols-[minmax(0,1fr)] opacity-100" : cn("grid-cols-[minmax(0,0fr)] opacity-0", away),
        className,
      )}
      aria-hidden={shown ? undefined : true}
      inert={!shown}
      data-hearth-reveal={shown ? "shown" : "away"}
    >
      {/* The padding and the pulled-in margin keep a focus ring from being cut by the clip. */}
      <div className="-m-1 flex min-w-0 overflow-hidden p-1">{children}</div>
    </div>
  );
}

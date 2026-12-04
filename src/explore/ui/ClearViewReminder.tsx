"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { Kbd } from "@/components/ui/kbd";
import { Panel } from "@/components/ui/panel";
import { useExploreStore } from "../store";

const SHOWN_MS = 2800;

/**
 * One small line, only while the controls are tucked away, on how to bring
 * them back. It shows when they go and again whenever the mouse is moved
 * around freely, then fades so it never sits over the view.
 */
export function ClearViewReminder({ active }: { active: boolean }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!active) return;
    let timer = 0;
    const show = () => {
      setShown(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setShown(false), SHOWN_MS);
    };
    const onMove = () => {
      if (!useExploreStore.getState().pointerLocked) show();
    };
    show();
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
    };
  }, [active]);

  if (!active) return null;
  return (
    <Panel
      as="p"
      variant="glass"
      role="status"
      data-hearth-explore-clear-reminder
      className={cn(
        "pointer-events-none absolute bottom-5 left-1/2 inline-flex -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs whitespace-nowrap text-foreground/80 transition-opacity ease-out",
        shown ? "opacity-100 duration-(--duration-fast)" : "opacity-0 duration-1000",
      )}
    >
      Press <Kbd>H</Kbd> to bring the controls back
    </Panel>
  );
}

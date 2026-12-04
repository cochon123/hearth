"use client";

import { useEffect, useRef } from "react";
import { formatElapsedClock } from "./format";

/** Live elapsed clock that mutates its own text node — no React commit. */
export function WorkingTimer({ startedAtMs }: { startedAtMs: number }) {
  const textRef = useRef<HTMLSpanElement>(null);
  const initial = formatElapsedClock(startedAtMs);

  useEffect(() => {
    const update = () => {
      if (textRef.current) {
        textRef.current.textContent = formatElapsedClock(startedAtMs);
      }
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [startedAtMs]);

  return (
    <span ref={textRef} className="tabular-nums" data-working-timer data-testid="working-timer">
      {initial}
    </span>
  );
}

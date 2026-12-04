"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Follow `target` smoothly. Progress arrives in jumps (a step finishes, the
 * next one starts); drawn directly it would flicker, so this glides toward it.
 * `rate` is how fast per second (about 1/rate seconds to cover most of the gap).
 * With `enabled` false it is the target itself.
 */
export function useEased(target: number, rate: number, enabled: boolean): number {
  const [value, setValue] = useState(enabled ? 0 : target);
  const latest = useRef(value);

  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const gap = target - latest.current;
      latest.current = Math.abs(gap) < 0.0008 ? target : latest.current + gap * (1 - Math.exp(-dt * rate));
      setValue(latest.current);
      if (latest.current !== target) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [target, rate, enabled]);

  return enabled ? value : target;
}

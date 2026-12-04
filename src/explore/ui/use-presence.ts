"use client";

import { useEffect, useState } from "react";

/** Keep something mounted for `ms` after it should hide, so it can fade out. */
export function usePresence(visible: boolean, ms: number): boolean {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  useEffect(() => {
    if (visible) return;
    const timer = window.setTimeout(() => setMounted(false), ms);
    return () => window.clearTimeout(timer);
  }, [visible, ms]);
  return mounted || visible;
}


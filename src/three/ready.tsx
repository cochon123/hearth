"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useFrame, useThree } from "@react-three/fiber";

/**
 * When the 3D view has drawn its house: the part that makes the house (`NewHouse`) says it has prepared it, and the view then waits for two frames to be drawn. The panel keeps the picture it was showing
 * until then. A view whose house is never prepared (the compiler cannot make it) is called drawn after `FALLBACK_MS`, so nothing is held for ever.
 */
const FALLBACK_MS = 2500;

const PreparedContext = createContext<() => void>(() => undefined);

/** Called by the part that makes the house, once its scene is ready to draw. */
export function useScenePrepared(): () => void {
  return useContext(PreparedContext);
}

/** Inside the `Canvas`: provides `useScenePrepared` and calls `onDrawn` once, two frames after the house was prepared. */
export function DrawnWhenPrepared({ onDrawn, children }: { onDrawn: () => void; children: ReactNode }) {
  const [prepared, setPrepared] = useState(false);
  const frames = useRef(0);
  const told = useRef(false);
  const invalidate = useThree((s) => s.invalidate);
  const tell = () => {
    if (told.current) return;
    told.current = true;
    onDrawn();
  };
  useEffect(() => {
    const timer = window.setTimeout(tell, FALLBACK_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useFrame(() => {
    if (!prepared || told.current) return;
    frames.current += 1;
    if (frames.current >= 2) tell();
    else invalidate();
  });
  return <PreparedContext.Provider value={() => setPrepared(true)}>{children}</PreparedContext.Provider>;
}

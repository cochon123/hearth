"use client";

import { useEffect, useState } from "react";

/** Set once a finger has touched the page, so a laptop with a touch screen gets the touch controls too. */
let touched = false;

/** A finger rather than a mouse: a touch-only screen, or one a finger has just used. */
export function useTouchFirst(): boolean {
  const [touch, setTouch] = useState(touched);
  useEffect(() => {
    const query = window.matchMedia?.("(pointer: coarse) and (hover: none)");
    const update = () => setTouch(touched || (query?.matches ?? false));
    update();
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      touched = true;
      setTouch(true);
    };
    query?.addEventListener("change", update);
    window.addEventListener("pointerdown", onPointer, { capture: true, passive: true });
    return () => {
      query?.removeEventListener("change", update);
      window.removeEventListener("pointerdown", onPointer, { capture: true });
    };
  }, []);
  return touch;
}

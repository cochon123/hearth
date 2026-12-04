"use client";

import { Footprints } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { LOOK } from "../render/look";
import { subscribeWalkStick, walkStick } from "../walk-stick";
import { useTouchFirst } from "./use-touch-first";

const RING = LOOK.walk.stick.radiusPx * 2 + 8;
const KNOB = 42;

const heldNow = () => walkStick.held;
const heldOnServer = () => false;

/** A ring legible over a white wall and a dark room alike, as the crosshair is. */
const RING_CLASS =
  "rounded-full border border-white/80 bg-black/15 shadow-[0_0_0_1px_rgb(0_0_0/0.28),inset_0_0_0_1px_rgb(0_0_0/0.18),0_6px_24px_-8px_rgb(0_0_0/0.5)] backdrop-blur-[2px]";
const KNOB_CLASS =
  "flex items-center justify-center rounded-full bg-white/92 text-neutral-700 shadow-[0_0_0_1px_rgb(0_0_0/0.22),0_4px_14px_-4px_rgb(0_0_0/0.55)]";

/**
 * Where the right thumb goes to walk, shown at rest so a finger knows the
 * stick is there. It ignores the pointer: the view under it takes the touch.
 */
export function WalkStickRest({ hidden }: { hidden?: boolean }) {
  const touch = useTouchFirst();
  const held = useSyncExternalStore(subscribeWalkStick, heldNow, heldOnServer);
  if (!touch) return null;
  return (
    <div
      data-hearth-walk-stick="rest"
      aria-hidden="true"
      className={cn(
        "pointer-events-none flex flex-col items-center gap-1.5 transition-opacity duration-(--duration-fast) ease-out",
        hidden || held ? "opacity-0" : "opacity-75",
      )}
    >
      <div className={cn(RING_CLASS, "flex items-center justify-center")} style={{ width: RING, height: RING }}>
        <span className={KNOB_CLASS} style={{ width: KNOB, height: KNOB }}>
          <Footprints className="size-[18px]" strokeWidth={2.2} />
        </span>
      </div>
      <span className="text-[12px] font-medium text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.75)]">Drag to walk</span>
    </div>
  );
}

/** The stick under the thumb while it walks: the ring where the thumb landed, the knob where it is now. */
export function WalkStickLive() {
  const layer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let running = false;
    const draw = () => {
      const root = layer.current; const r = ring.current; const k = knob.current;
      if (!root || !r || !k) return;
      r.dataset.held = walkStick.held ? "true" : "false";
      if (!walkStick.held) {
        k.style.transform = "translate(-50%, -50%)";
        running = false;
        return;
      }
      const box = root.getBoundingClientRect();
      r.style.left = `${walkStick.originX - box.left}px`;
      r.style.top = `${walkStick.originY - box.top}px`;
      k.style.transform = `translate(calc(-50% + ${walkStick.knobX}px), calc(-50% + ${walkStick.knobY}px))`;
      r.dataset.run = walkStick.run ? "true" : "false";
      // A small tick in the hand when the walk breaks into a run, where the phone can.
      if (walkStick.run && !running) navigator.vibrate?.(12);
      running = walkStick.run;
    };
    draw();
    return subscribeWalkStick(draw);
  }, []);

  return (
    <div ref={layer} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        ref={ring}
        data-hearth-walk-stick="live"
        data-held="false"
        className={cn(
          RING_CLASS,
          "absolute -translate-x-1/2 -translate-y-1/2 opacity-0 transition-[opacity,scale,border-color,box-shadow] duration-(--duration-quick) ease-out",
          "data-[held=true]:opacity-100 data-[held=false]:scale-90",
          "data-[run=true]:scale-105 data-[run=true]:border-white data-[run=true]:shadow-[0_0_0_2px_rgb(255_255_255/0.55),0_0_22px_2px_rgb(255_255_255/0.35)]",
        )}
        style={{ width: RING, height: RING }}
      >
        <span
          ref={knob}
          className={cn(KNOB_CLASS, "absolute top-1/2 left-1/2")}
          style={{ width: KNOB, height: KNOB, transform: "translate(-50%, -50%)" }}
        >
          <Footprints className="size-[18px]" strokeWidth={2.2} />
        </span>
      </div>
    </div>
  );
}

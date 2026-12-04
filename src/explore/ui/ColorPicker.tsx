"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { hexToHsv, hsvToHex, normalizeHex, type Hsv } from "./color";
import { useDrag } from "./use-drag";

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Hue strip, shade area and a hex field, built on pointer events. It tells the
 * caller about the colour only on release (or Enter), so one pick is one undo
 * step in the house.
 */
export function ColorPicker({ value, onCommit }: { value: string; onCommit: (hex: string) => void }) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value));
  /** What is typed in the hex field, until it is committed or the colour moves. */
  const [typed, setTyped] = useState<string | null>(null);
  const live = useRef(hsv);

  // Follow a colour that changed elsewhere (a swatch, the AI) without losing the hue of a grey.
  useEffect(() => {
    if (hsvToHex(live.current) !== value.toLowerCase()) {
      const next = hexToHsv(value);
      live.current = next;
      setHsv(next);
    }
  }, [value]);

  const update = (patch: Partial<Hsv>) => {
    const next = { ...live.current, ...patch };
    live.current = next;
    setHsv(next);
    setTyped(null);
  };
  const commit = () => onCommit(hsvToHex(live.current));

  const areaDrag = useDrag((x, y) => update({ s: x, v: 1 - y }), commit);
  const hueDrag = useDrag((x) => update({ h: x * 360 }), commit);

  const onAreaKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const { s, v } = live.current;
    if (event.key === "ArrowLeft") update({ s: clamp01(s - step) });
    else if (event.key === "ArrowRight") update({ s: clamp01(s + step) });
    else if (event.key === "ArrowUp") update({ v: clamp01(v + step) });
    else if (event.key === "ArrowDown") update({ v: clamp01(v - step) });
    else return;
    event.preventDefault();
  };
  const onHueKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 20 : 3;
    const { h } = live.current;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") update({ h: (h + 360 - step) % 360 });
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") update({ h: (h + step) % 360 });
    else return;
    event.preventDefault();
  };
  const commitOnKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key.startsWith("Arrow")) commit();
  };

  const commitHex = () => {
    const normal = typed === null ? null : normalizeHex(typed);
    setTyped(null);
    if (!normal) return;
    const next = hexToHsv(normal);
    live.current = next;
    setHsv(next);
    onCommit(normal);
  };

  const hue = `hsl(${hsv.h} 100% 50%)`;
  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="slider"
        tabIndex={0}
        aria-label="Shade"
        aria-valuetext={`${Math.round(hsv.s * 100)}% colour, ${Math.round(hsv.v * 100)}% light`}
        aria-valuenow={Math.round(hsv.s * 100)}
        className="relative h-28 w-full cursor-crosshair touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hue})` }}
        onKeyDown={onAreaKey}
        onKeyUp={commitOnKeyUp}
        {...areaDrag}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_2px_6px_rgb(0_0_0/0.3)]"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hsvToHex(hsv) }}
        />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        className="relative h-3 w-full cursor-ew-resize touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
        style={{ background: "linear-gradient(to right, #f00, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00)" }}
        onKeyDown={onHueKey}
        onKeyUp={commitOnKeyUp}
        {...hueDrag}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_2px_6px_rgb(0_0_0/0.3)]"
          style={{ left: `${(hsv.h / 360) * 100}%`, background: hue }}
        />
      </div>
      <label className="flex items-center gap-2">
        <span
          aria-hidden
          className="size-6 shrink-0 rounded-md border border-foreground/15"
          style={{ background: hsvToHex(hsv) }}
        />
        <span className="sr-only">Colour code</span>
        <input
          value={typed ?? hsvToHex(hsv)}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={commitHex}
          onKeyDown={(event) => {
            if (event.key === "Enter") commitHex();
            event.stopPropagation();
          }}
          spellCheck={false}
          maxLength={7}
          className={cn(
            "h-7 min-w-0 flex-1 rounded-md border border-border/70 bg-background/60 px-2 font-mono text-xs uppercase outline-none",
            "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50",
          )}
        />
      </label>
    </div>
  );
}

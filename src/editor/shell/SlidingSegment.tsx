"use client";

import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

interface SlidingSegmentItem<T extends string> {
  id: T;
  label: ReactNode;
  title?: string;
  ariaLabel?: string;
}

/** Segmented control with a pill that slides between options: it snaps under
 * the active tab on mount, resize, and structural changes, then tweens
 * transform + width when the value changes. */
export function SlidingSegment<T extends string>({
  label,
  items,
  value,
  onChange,
  resetKey,
  viewSwitcher,
}: {
  label: string;
  items: readonly SlidingSegmentItem<T>[];
  value: T;
  onChange: (id: T) => void;
  resetKey?: unknown;
  viewSwitcher?: boolean;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef(new Map<T, HTMLButtonElement>());
  // The resize watcher outlives renders: it must read the value now, not the
  // one it was made with, or a resize slides the pill back under an old tab.
  const valueRef = useRef(value);

  const place = (animate: boolean) => {
    const bar = barRef.current;
    const pill = pillRef.current;
    if (!bar || !pill) return;
    const tab = tabRefs.current.get(valueRef.current);
    // No tab for the value: no pill, rather than one under the wrong word.
    pill.style.opacity = tab?.isConnected ? "" : "0";
    if (!tab || !tab.isConnected) return;
    const prev = pill.style.transition;
    if (!animate) pill.style.transition = "none";
    // offsetLeft is measured from the bar's padding edge — the same origin
    // an absolutely positioned pill with left: 0 uses — so no border
    // correction. Subtracting clientLeft shifts the pill left of the tab.
    pill.style.transform = `translateX(${tab.offsetLeft}px)`;
    pill.style.width = `${tab.offsetWidth}px`;
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = prev;
    }
  };

  useLayoutEffect(() => {
    place(false);
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(bar);
    // A word folding away or coming back resizes a tab, not always the bar.
    for (const tab of tabRefs.current.values()) ro.observe(tab);
    return () => ro.disconnect();
  }, [resetKey, items.length]);

  useLayoutEffect(() => {
    valueRef.current = value;
    place(true);
  }, [value]);

  // A radiogroup: the arrow keys move between the views and choose the one they land on. Tab still reaches each, as before.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const key = event.key;
    if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
    event.preventDefault();
    const index = Math.max(0, items.findIndex((item) => item.id === value));
    const next =
      key === "Home" ? 0
      : key === "End" ? items.length - 1
      : key === "ArrowRight" || key === "ArrowDown" ? (index + 1) % items.length
      : (index - 1 + items.length) % items.length;
    const id = items[next]!.id;
    if (id !== value) onChange(id);
    tabRefs.current.get(id)?.focus();
  };

  return (
    <div
      ref={barRef}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      data-hearth-view-switcher={viewSwitcher ? "architect" : undefined}
      className="relative flex items-center rounded-full border border-border/80 bg-background/60 p-0.5"
    >
      <span
        ref={pillRef}
        aria-hidden
        className="absolute inset-y-0.5 left-0 w-0 rounded-full bg-select transition-[transform,width] duration-(--duration-fast) ease-[var(--ease-smooth-out)] will-change-transform"
      />
      {items.map((item) => (
        <Button
          key={item.id}
          ref={(el) => {
            if (el) tabRefs.current.set(item.id, el);
            else tabRefs.current.delete(item.id);
          }}
          type="button"
          variant="tab"
          size="tab"
          role="radio"
          aria-checked={value === item.id}
          aria-label={item.ariaLabel}
          title={item.title}
          onClick={() => onChange(item.id)}
          className={cn("group/segment relative", value === item.id && "text-select-foreground hover:text-select-foreground")}
        >
          {item.label}
        </Button>
      ))}
    </div>
  );
}

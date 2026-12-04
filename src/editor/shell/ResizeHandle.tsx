"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

export function ResizeHandle({
  kind = "plan",
  onDrag,
  onDragStart,
  onDragEnd,
  disabled,
}: {
  kind?: "plan" | "sidebar";
  onDrag: (clientX: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  disabled?: boolean;
}) {
  const dragging = useRef(false);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (!dragging.current) return;
      event.preventDefault();
      onDrag(event.clientX);
    };
    const onUp = () => {
      if (!dragging.current) return;
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      onDragEnd?.();
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [onDrag, onDragEnd]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={kind === "sidebar" ? "Resize conversations panel" : "Resize plan"}
      data-hearth-resize-handle={kind === "plan" ? true : undefined}
      data-hearth-sidebar-resize-handle={kind === "sidebar" ? true : undefined}
      className={cn(
        "relative z-10 w-1.5 shrink-0 cursor-col-resize touch-none bg-transparent transition-colors duration-(--duration-quick) ease-out hover:bg-accent/35",
        disabled && "pointer-events-none opacity-0",
      )}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        event.preventDefault();
        dragging.current = true;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        onDragStart?.();
        onDrag(event.clientX);
      }}
    />
  );
}

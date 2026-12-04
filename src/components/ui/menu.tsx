"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";

/**
 * The menu that opens on a plan part or a 3D part: a scrim, then the panel at
 * the pointer. The same dismiss as before: press the scrim, Escape, or the
 * right button on the panel.
 */
export function Menu({
  label,
  x,
  y,
  reducedMotion,
  onClose,
  children,
}: {
  label: string;
  x: number;
  y: number;
  reducedMotion: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>("[role='menuitem']");
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-50" onMouseDown={() => onClose()}>
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        // Marked open like the kit's other overlays, so the shell's keys leave Escape to it.
        data-state="open"
        tabIndex={-1}
        className={cn(
          "fixed z-50 min-w-[220px] rounded-lg border border-border/80 bg-popover p-1 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10",
          !reducedMotion &&
            "animate-in fade-in-0 zoom-in-95 data-open:duration-(--duration-fast) duration-(--duration-fast) ease-[var(--ease-smooth-out)]",
        )}
        style={{ left: x, top: y }}
        onMouseDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon,
  label,
  onSelect,
  disabled,
  destructive,
}: {
  icon: ReactNode;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <Button
      type="button"
      role="menuitem"
      variant="ghost"
      size="sm"
      disabled={disabled}
      label={label}
      className={cn(
        "w-full justify-start font-normal text-foreground",
        destructive
          ? "text-destructive hover:bg-destructive/10 hover:text-destructive"
          : "[&>svg]:text-muted-foreground",
      )}
      onClick={onSelect}
    >
      {icon}
      {label}
    </Button>
  );
}

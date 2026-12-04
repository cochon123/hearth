"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { useEditorStore } from "@/editor/store";
import { elementLabel, kindLabel } from "@/core/model/element-labels";
import { owningSystemId } from "@/editor/inspectors/registry";
import { GenericInspector } from "@/editor/inspectors/GenericInspector";
import { getSystem } from "@/systems/registry";
import { Button } from "@/components/ui/button";

export function InspectorPanel() {
  const selection = useEditorStore((s) => s.selection);
  const activeSystemId = useEditorStore((s) => s.activeSystemId);
  const closeInspector = useEditorStore((s) => s.closeInspector);
  const selectedId = selection[0];
  // Narrow slice: only the selected element's identity, not the whole model.
  // A whole-model subscription re-renders the inspector on every streamed
  // agent edit even when the selected element is untouched.
  const selected = useEditorStore((s) => (selectedId ? s.model.elements[selectedId] : undefined));
  const ownerId = owningSystemId(selected, activeSystemId);
  const owner = getSystem(ownerId);
  const active = getSystem(activeSystemId);
  const Inspector = selected ? (owner?.Inspector ?? GenericInspector) : undefined;
  const Empty = selected ? undefined : active?.EmptyState;
  const Palette = selected ? undefined : active?.Palette;
  const panelRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const offsetRef = useRef(offset);

  const title = selected
    ? elementLabel(selected)
    : selection.length > 1
      ? `${selection.length} selected`
      : active?.label;
  const subtitle = selected
    ? `${kindLabel(selected.kind)}${owner && owner.id !== activeSystemId ? ` · ${owner.label}` : ""}`
    : active?.description;

  useEffect(() => {
    const clamp = (next: { x: number; y: number }) => {
      const el = panelRef.current;
      const parent = el?.offsetParent as HTMLElement | null;
      if (!el || !parent) return next;
      const pad = 8;
      const er = el.getBoundingClientRect();
      const pr = parent.getBoundingClientRect();
      const current = offsetRef.current;
      const visualLeft = er.left + (next.x - current.x);
      const visualTop = er.top + (next.y - current.y);
      const visualRight = visualLeft + er.width;
      const visualBottom = visualTop + er.height;
      let x = next.x;
      let y = next.y;
      if (visualLeft < pr.left + pad) x += pr.left + pad - visualLeft;
      if (visualTop < pr.top + pad) y += pr.top + pad - visualTop;
      if (visualRight > pr.right - pad) x += pr.right - pad - visualRight;
      if (visualBottom > pr.bottom - pad) y += pr.bottom - pad - visualBottom;
      return { x, y };
    };
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      event.preventDefault();
      const next = {
        x: drag.origX + (event.clientX - drag.startX),
        y: drag.origY + (event.clientY - drag.startY),
      };
      offsetRef.current = next;
      setOffset(next);
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setOffset((current) => {
        const next = clamp(current);
        offsetRef.current = next;
        return next;
      });
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  return (
    <aside
      ref={panelRef}
      data-hearth-inspector
      className="absolute right-3 bottom-3 z-30 flex w-72 max-h-[min(70%,28rem)] flex-col overflow-hidden rounded-xl border border-border/80 bg-card/95 shadow-lg"
      style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        data-hearth-inspector-chrome
        className="flex cursor-grab items-start gap-2 px-4 py-3 active:cursor-grabbing"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          e.stopPropagation();
          document.body.style.cursor = "grabbing";
          document.body.style.userSelect = "none";
          offsetRef.current = offset;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: offset.x,
            origY: offset.y,
          };
        }}
      >
        <div className="min-w-0 flex-1">
          <p className="text-micro font-medium tracking-[0.18em] text-muted-foreground uppercase">
            Inspector
          </p>
          <h2 className="mt-1 text-sm font-medium text-foreground">{title}</h2>
          {selected ? (
            <p className="font-mono text-micro text-muted-foreground">{subtitle}</p>
          ) : (
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          )}
          {selection.length > 1 ? (
            <p className="mt-1 text-micro text-muted-foreground">
              Showing the first of {selection.length} selected elements.
            </p>
          ) : null}
        </div>
        <Button type="button" variant="quiet" size="icon-sm" className="mt-0.5 shrink-0" aria-label="Close inspector" onClick={closeInspector}>
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>
      <Separator />
      <div data-hearth-inspector-body className="min-h-0 flex-1 overflow-y-auto hearth-overlay-scroll">
        <div key={selected?.id ?? activeSystemId} className="grid gap-4 p-4 duration-(--duration-fast) ease-[var(--ease-smooth-out)] animate-in fade-in-0">
          {selected && Inspector ? <Inspector element={selected} /> : Empty ? <Empty /> : null}
          {!selected && Palette && active?.id !== "build-sheet" ? (
            <>
              <Separator />
              <Palette />
            </>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

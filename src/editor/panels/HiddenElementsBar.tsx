"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useEditorStore } from "@/editor/store";
import { elementLabel } from "@/core/model/element-labels";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { useSingletonHost } from "@/editor/singleton-host";

export function HiddenElementsBar({ className }: { className?: string }) {
  const host = useSingletonHost("hidden-elements-bar");
  const hiddenElementIds = useEditorStore((s) => s.hiddenElementIds);
  // Narrow slice: labels only need the elements map, whose identity is
  // stable across hover/pan/viewport commits.
  const elements = useEditorStore((s) => s.model.elements);
  const showAllHiddenElements = useEditorStore((s) => s.showAllHiddenElements);
  const showElements = useEditorStore((s) => s.showElements);
  const [open, setOpen] = useState(false);

  if (!host || hiddenElementIds.length === 0) return null;

  return (
    <div
      className={cn(
        "pointer-events-auto absolute bottom-4 left-4 z-20 max-w-xs rounded-lg border border-border/80 bg-card/92 shadow-lg backdrop-blur-sm",
        className,
      )}
      data-hearth-visibility-bar
    >
      <div className="flex items-center gap-1 p-1">
        <p className="px-2 font-mono text-micro text-muted-foreground">
          {hiddenElementIds.length} hidden
        </p>
        <Button type="button" variant="quiet" size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          Manage
        </Button>
        <Button type="button" variant="quiet" size="sm" className="ml-auto" onClick={showAllHiddenElements}>
          <Eye />
          Show all
        </Button>
      </div>
      {open ? (
        <ul className="max-h-48 overflow-y-auto border-t border-border/70 p-1">
          {hiddenElementIds.map((id) => {
            const el = elements[id];
            return (
              <li key={id} className="flex items-center gap-2 rounded-md px-2 py-1">
                <EyeOff className="size-3 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-xs">
                  {el ? elementLabel(el) : id}
                </span>
                <Button type="button" variant="link" size="xs" onClick={() => showElements([id])}>
                  Show
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

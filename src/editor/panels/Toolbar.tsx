"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { getSystem } from "@/systems/registry";
import { SNAP_COARSE_MM, SNAP_FINE_MM, useEditorStore } from "@/editor/store";
import { useTools } from "@/shell/LayoutProvider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** `low` sits it under the floors button that a phone puts over the house. */
export function Toolbar({ low = false }: { low?: boolean }) {
  const activeSystemId = useEditorStore((s) => s.activeSystemId);
  const toolState = useTools();
  const activeToolId = toolState((s) => s.activeToolId);
  const setTool = toolState((s) => s.setTool);
  const snapMm = toolState((s) => s.snapMm);
  const setSnapMm = toolState((s) => s.setSnapMm);
  const system = getSystem(activeSystemId);
  const tools = system?.tools ?? [];

  return (
    <div className={cn("pointer-events-auto absolute left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/80 bg-card/90 p-1 shadow-lg backdrop-blur-sm", low ? "top-14" : "top-4")}>
      {tools.length === 0 ? (
        <span className="px-3 text-micro text-muted-foreground">{system?.label} has no drawing tools yet.</span>
      ) : (
        tools.map((tool) => {
          const Icon = tool.icon;
          const on = tool.id === activeToolId;
          return (
            <Tooltip key={tool.id}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="quiet"
                  size="icon"
                  aria-label={tool.label}
                  label={tool.label}
                  aria-pressed={on}
                  onClick={() => setTool(tool.id)}
                  className={cn("rounded-full", on && "bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground")}
                >
                  <Icon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {tool.label}
                {tool.shortcut ? ` · ${tool.shortcut}` : ""}
              </TooltipContent>
            </Tooltip>
          );
        })
      )}
      {tools.length > 0 ? (
        <>
          <div className="mx-1 h-5 w-px bg-border" />
          <Button
            type="button"
            variant="toggle"
            size="sm"
            pressed={snapMm === SNAP_FINE_MM}
            onClick={() => setSnapMm(snapMm === SNAP_FINE_MM ? SNAP_COARSE_MM : SNAP_FINE_MM)}
            className="rounded-full px-2 font-mono text-micro"
          >
            {snapMm} mm
          </Button>
        </>
      ) : null}
    </div>
  );
}

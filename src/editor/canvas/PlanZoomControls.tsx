"use client";

import { Maximize, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";

/**
 * Zoom for those who have no pinch or wheel: a finger on a phone, or the keyboard alone.
 * The plan answers the same keys itself (arrows, plus, minus, 0).
 */
export function PlanZoomControls({
  onZoomIn,
  onZoomOut,
  onFit,
}: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}) {
  return (
    <Panel
      variant="floating"
      className="absolute right-3 bottom-3 z-10 flex items-center gap-0.5"
      data-hearth-plan-zoom
      role="group"
      aria-label="Zoom the plan"
    >
      <Button type="button" variant="quiet" size="icon" onClick={onZoomOut} aria-label="Zoom out" familiar>
        <Minus />
      </Button>
      <Button type="button" variant="quiet" size="icon" onClick={onZoomIn} aria-label="Zoom in" familiar>
        <Plus />
      </Button>
      <Button type="button" variant="quiet" onClick={onFit} data-hearth-plan-fit>
        <Maximize />
        Whole house
      </Button>
    </Panel>
  );
}

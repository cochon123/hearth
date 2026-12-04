"use client";

import { useMemo } from "react";
import { useEditorSession } from "@/editor/session-context";
import type { WallElement } from "@/core/model/elements";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { wallDuty } from "./analysis-view";

/**
 * "Load-bearing" on a wall, with the reason when the plan needs it.
 *
 * Hearth works out which walls have to carry the floor or roof. Those stay
 * on: the switch is locked with the reason beside it, so nobody turns one
 * off without knowing what it holds up. A wall the plan needs but that is
 * not switched on yet says so and can be turned on.
 */
export function BearingToggle({ element }: { element: WallElement }) {
  const { model, dispatch } = useEditorSession();
  const duty = useMemo(() => wallDuty(model, element), [model, element]);
  const locked = duty.required && element.isLoadBearing;
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`load-bearing-${element.id}`} className="text-fine font-medium tracking-wide text-muted-foreground uppercase">
          Load-bearing
        </Label>
        <Button
          type="button"
          id={`load-bearing-${element.id}`}
          variant="toggle-outline"
          size="sm"
          pressed={element.isLoadBearing}
          disabled={locked}
          onClick={() =>
            dispatch({
              type: "structure.setLoadBearing",
              payload: { wallId: element.id, isLoadBearing: !element.isLoadBearing },
            })
          }
        >
          {element.isLoadBearing ? "Yes" : "No"}
        </Button>
      </div>
      {duty.required ? (
        <p
          className={
            element.isLoadBearing
              ? "text-xs leading-relaxed text-muted-foreground"
              : "text-xs leading-relaxed text-amber-600 dark:text-amber-400"
          }
        >
          {duty.reason}.{" "}
          {element.isLoadBearing
            ? "It has to stay load-bearing while the plan is like this."
            : "Turn this on so the house stands as drawn."}
        </p>
      ) : element.isLoadBearing ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Marked as carrying load. Nothing in the plan needs it to, so you can turn it off.
        </p>
      ) : null}
    </div>
  );
}

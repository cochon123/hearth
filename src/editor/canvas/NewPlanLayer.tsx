"use client";

import { memo, useMemo } from "react";
import type { Trades } from "@hearth/compiler";
import type { CompiledHouse } from "@/editor/compiled-house";
import { ROOM_FILL } from "./room-fill";
import { markupOf, planOfLevel, roomFillsOf, type NewPlanOptions } from "./new-plan";

/**
 * The base of the plan, drawn by the compiler's plan painter (step 5): the rooms' floors by type when the architecture is the layer being worked on, and the drawing itself at the ratio the
 * zoom asks for (so its writing and its pens stay the size a person reads). Not interactive: picking and hover are `new-pick.ts`'s, the feedback `NewPlanFeedback`'s. The markup is the
 * painter's own, written with every text escaped, and is held for as long as the drawing is: an edit that changed nothing on this storey leaves it, and the page, as they were.
 */
export const NewPlanLayer = memo(function NewPlanLayer({
  compiled,
  levelId,
  ratio,
  opacity,
  fills,
  transient = false,
  trades,
  detail = "full",
  ...options
}: { detail?: "full" | "plain"; compiled: CompiledHouse; levelId: string; ratio: number; opacity: number; fills: boolean; /** The building of a gesture in progress: its drawings are not kept. */ transient?: boolean; /** The role of each trade the plan draws. */ trades: Trades } & NewPlanOptions) {
  const { dark, background, leaveOut } = options;
  const { furniture, structure, fixtures } = leaveOut;
  const drawing = useMemo(() => planOfLevel(compiled, levelId, ratio, !transient, trades, detail)?.drawing ?? null, [compiled, levelId, ratio, transient, trades, detail]);
  const markup = useMemo(() => (drawing ? markupOf(drawing, { dark, background, leaveOut: { furniture, structure, fixtures } }) : null), [drawing, dark, background, furniture, structure, fixtures]);
  const floors = useMemo(() => (fills ? roomFillsOf(compiled, levelId) : null), [fills, compiled, levelId]);
  if (markup === null) return null;
  return (
    <g data-hearth-new-plan="true" data-house-version={compiled.house.updatedAt} data-level={levelId} data-ratio={ratio} pointerEvents="none" style={{ opacity }}>
      {floors && floors.length > 0 ? (
        <g data-hearth-new-plan-floors="true">
          {floors.map((f) => (
            <path key={f.id} d={f.d} fillRule="evenodd" fill={ROOM_FILL[f.roomType]} stroke="none" />
          ))}
        </g>
      ) : null}
      <g dangerouslySetInnerHTML={{ __html: markup }} />
    </g>
  );
});

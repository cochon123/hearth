"use client";

import { memo } from "react";
import type { RoomType } from "@/core/model/defaults";
import { ROOM_FILL_SELECTED } from "./room-fill";
import type { CompiledHouse } from "@/editor/compiled-house";
import { keysOfId, type PickIndex, type PickShape } from "./new-pick";

type Effect = "added" | "changed" | "pulse" | "attention" | "select";

const ring = (r: readonly { x: number; y: number }[]) => `M${r.map((p) => `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`).join("L")}Z`;
const pathOf = (s: PickShape) => [...s.rings, ...s.holes].map(ring).join("");

/**
 * What the person is working with on the compiler's plan, drawn from the geometry of what the compiler made: the selected pieces in the accent colour, the one under the pointer fainter,
 * and what the assistant just touched with the effect it already has (`data-agent-effect`, the same styles as before). Nothing the base draws is drawn again: this is an outline and a
 * tint on top of it, in pixels that do not change with the zoom (`vector-effect: non-scaling-stroke`). Not interactive.
 */
export const NewPlanFeedback = memo(function NewPlanFeedback({
  compiled,
  index,
  selection,
  hoveredId,
  highlights,
  roomTypes,
  drag = null,
}: {
  /** The building the index is of: what an id of the app's house became (`keysOfId`). */
  compiled: CompiledHouse;
  index: PickIndex;
  selection: ReadonlySet<string>;
  hoveredId: string | null;
  highlights: ReadonlyMap<string, Effect>;
  /** The type of each room of the app's house (the tint of a selected room is by type). */
  roomTypes: ReadonlyMap<string, RoomType>;
  /** What is being dragged and by how much: its outline follows the pointer, whatever the drawing under it can keep up with. */
  drag?: { ids: ReadonlySet<string>; dx: number; dy: number } | null;
}) {
  const ids = new Set<string>([...selection, ...highlights.keys()]);
  if (hoveredId) ids.add(hoveredId);
  const marks: { id: string; shapes: PickShape[] }[] = [];
  for (const id of ids) {
    // by the building's own names: what the id became (a wall's every piece, the space of a room), and the shapes drawn for those keys; an id with no key is looked up as it is
    const keys = keysOfId(compiled, id);
    const byKey = keys.flatMap((k) => index.byKey.get(k) ?? []);
    const shapes = byKey.length > 0 ? byKey : index.byId.get(id);
    if (shapes && shapes.length > 0) marks.push({ id, shapes });
  }
  // what a switch operates, drawn while the switch or what it operates is selected or under the pointer: an arc from one to the other
  const arcs: { key: string; a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
  const focused = new Set<string>();
  for (const id of [...selection, ...(hoveredId ? [hoveredId] : [])]) for (const k of keysOfId(compiled, id)) if (k.startsWith("fittings/")) focused.add(k.slice(9));
  if (focused.size > 0) {
    const here = new Map(compiled.building.fittings.filter((f) => f.storey === index.storey).map((f) => [f.fitting, f]));
    for (const sw of here.values()) {
      for (const lit of sw.controls) {
        const target = here.get(lit);
        if (target && (focused.has(sw.fitting) || focused.has(lit))) arcs.push({ key: `${sw.fitting}-${lit}`, a: { x: sw.at.x / 10, y: sw.at.y / 10 }, b: { x: target.at.x / 10, y: target.at.y / 10 } });
      }
    }
  }
  if (marks.length === 0 && arcs.length === 0) return null;
  return (
    <g data-hearth-new-plan-feedback="true" pointerEvents="none">
      {arcs.map((arc) => (
        <path
          key={arc.key}
          data-control-arc={arc.key}
          d={`M ${arc.a.x} ${arc.a.y} Q ${(arc.a.x + arc.b.x) / 2} ${(arc.a.y + arc.b.y) / 2 - 400} ${arc.b.x} ${arc.b.y}`}
          fill="none"
          stroke="color-mix(in srgb, var(--plan-accent) 45%, transparent)"
          strokeWidth={1.6}
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {marks.map(({ id, shapes }) => {
        const selected = selection.has(id);
        const hovered = hoveredId === id;
        const effect = highlights.get(id);
        const kind = shapes[0]!.kind;
        const fill = kind === "room" ? (selected ? ROOM_FILL_SELECTED[roomTypes.get(id) ?? "other"] : "transparent") : selected ? "color-mix(in srgb, var(--plan-accent) 22%, transparent)" : "transparent";
        return (
          <g key={id} data-agent-kind={kind === "opening" ? "door" : kind} data-agent-effect={effect} data-feedback-for={id} transform={drag?.ids.has(id) ? `translate(${drag.dx} ${drag.dy})` : undefined}>
            {shapes.map((s, i) => (
              <path
                key={i}
                d={pathOf(s)}
                fillRule="evenodd"
                fill={fill}
                stroke={selected ? "var(--plan-accent)" : hovered ? "color-mix(in srgb, var(--plan-accent) 55%, transparent)" : effect ? "var(--plan-accent)" : "none"}
                strokeWidth={selected ? 2.5 : 1.6}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            ))}
          </g>
        );
      })}
    </g>
  );
});

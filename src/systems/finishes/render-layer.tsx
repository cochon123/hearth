"use client";

import { isRoom, isWall } from "@/core/model/guards";
import type { RenderContext } from "@/systems/contract";
import { visibleOf } from "@/systems/element-visibility";
import { isFinish } from "@/systems/finishes/elements";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { wallLeftNormal, type WallSide } from "@/systems/finishes/types";

/**
 * Finishes stay off the plan until this system is the one being looked at.
 * A tint on every floor and a stripe on every chosen face would sit on top of
 * every other system; the usual dimmed overlay would clutter the plan.
 */
export function renderFinishesLayer(ctx: RenderContext) {
  if (!ctx.isActive) return null;
  const { model, levelId, pixelsPerMm, hiddenElementIds, selection } = ctx;
  const elements = visibleOf(
    Object.values(model.elements).filter((el) => el.levelId === levelId),
    hiddenElementIds,
  );
  const resolver = createFinishResolver(model);
  const stroke = 3 / Math.max(pixelsPerMm, 1e-6);
  const chosenFaces = elements.filter(isFinish).filter((finish) => finish.surface === "left" || finish.surface === "right");

  return (
    <g data-system="finishes">
      {elements.filter(isRoom).map((room) => {
        const color = resolver.surface(room.id, "floor")[0]?.color ?? "#f1eee8";
        return (
          <polygon
            key={room.id}
            points={room.polygon.map((point) => `${point.x},${point.y}`).join(" ")}
            fill={color}
            fillOpacity={0.38}
            stroke="none"
            style={{ pointerEvents: "none" }}
          />
        );
      })}
      {chosenFaces.map((finish) => {
        const wall = model.elements[finish.hostId];
        if (!wall || !isWall(wall)) return null;
        const side = finish.surface as WallSide;
        const color = resolver.surface(wall.id, side)[0]?.color ?? finish.color ?? "#f1eee8";
        const line = faceLine(wall.a, wall.b, wall.thicknessMm, side);
        const selected = selection.has(finish.id);
        return (
          <line
            key={finish.id}
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            stroke={color}
            strokeWidth={selected ? stroke * 2.2 : stroke}
            strokeLinecap="round"
            style={{ pointerEvents: "none" }}
          />
        );
      })}
    </g>
  );
}

function faceLine(
  a: { x: number; y: number },
  b: { x: number; y: number },
  thicknessMm: number,
  side: WallSide,
): { x1: number; y1: number; x2: number; y2: number } {
  const n = wallLeftNormal(a, b);
  const sign = side === "left" ? 1 : -1;
  const dist = thicknessMm / 2;
  return {
    x1: a.x + n.x * dist * sign,
    y1: a.y + n.y * dist * sign,
    x2: b.x + n.x * dist * sign,
    y2: b.y + n.y * dist * sign,
  };
}

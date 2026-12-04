import { distanceToPolygonBoundary, pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import type { Point2 } from "@hearth/engine/src/core/geometry/points";
import type { RoomElement, WallElement, WindowElement } from "@hearth/engine/src/core/model/elements";
import { isDoor, isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { BASIS } from "../basis";
import type { LedgerContext } from "../context";
import { needsInput, ok, proven, round, type Subject } from "../make";
import type { Owed } from "../owed";
import { NBC_GUARDS } from "../records";
import { stairConnections } from "../stair-connection";

const RULE = NBC_GUARDS.value;

/** Glazing this close to a stair room's edge, beyond half the thickness of its wall, is glazing over the stair. */
const STAIR_REACH_MM = 300;

/**
 * Guards, NBC(AE) 9.8.8.1.: where a drop of more than 600 mm needs a guard or a limiter, and where it does not. What the model can say is measured (sills,
 * storey elevations, where a window stands against a stair); a guard, a limiter and the tread nosings are not drawn, so what needs one is a question and
 * never a pass.
 *
 * A stair whose storeys differ by more than 600 mm is never proven protected from the walls round its room: the walls would have to be as high as the guard
 * (measured above the nosings, 9.8.8.3.(4)), have no opening in them, close every stretch of every exposed side of the flight, the landings and the
 * stairwell edge within 1.2 m of a drop, and the flight is not the room (a flight narrower than its room has an inside edge no wall covers). The model holds
 * none of that, so the question stays open.
 */
export function guardObligations(ctx: LedgerContext, out: Owed): void {
  const { model } = ctx;
  const levelAt = (id: string) => model.levels.find((l) => l.id === id);
  const outside = (wall: WallElement | undefined) => !!wall && wall.wallRole === "external";
  const wallOf = (id: string): WallElement | undefined => {
    const w = model.elements[id];
    return w && isWall(w) ? w : undefined;
  };
  const stairs = stairRooms(model);

  for (const el of Object.values(model.elements)) {
    if (isWindow(el)) {
      const wall = wallOf(el.wallId);
      const level = levelAt(el.levelId);
      if (!wall || !level) continue;
      const s: Subject = { key: el.id, elementIds: [el.id], levelId: el.levelId };
      const bottom = level.elevationMm + el.sillHeightMm;
      // Sentence (7): glazing over a stair that reaches below 900 mm above the treads needs a guard or non-openable glazing built for guard loads. Neither is
      // drawn, and the exemptions of Sentence (5) do not apply to it, so it is a question however high the sill is above the floor of its own storey.
      const over = stairs.find((st) => st.levelId === el.levelId && overStair(wall, el, st.room));
      if (over && bottom - over.treadTopMm < RULE.glazingOverStairsMm) {
        out.add(
          needsInput(
            "stair.guard",
            s,
            { basis: BASIS.nbcGuards, measured: round(bottom - over.treadTopMm, 0), required: RULE.glazingOverStairsMm, unit: "mm", test: "at-least" },
            [{ what: "window.glazing-over-stairs", elementIds: [el.id, over.room.id] }],
            { code: "glazing-over-stairs", params: { aboveTreadsMm: round(bottom - over.treadTopMm, 0), stair: over.room.id } },
          ),
        );
        continue;
      }
      if (!outside(wall)) continue;
      const sill = el.sillHeightMm;
      // The bottom edge of the openable part is the sill or higher, and never above the head.
      const head = level.elevationMm + sill + el.heightMm;
      if (sill > RULE.windowSillOverMm) {
        out.add(proven("stair.guard", s, { measured: round(sill, 0), required: RULE.windowSillOverMm, unit: "mm", test: "at-least", basis: BASIS.nbcGuards }, ok("window-sill-high")));
      } else if (head < RULE.windowGroundUnderMm) {
        out.add(proven("stair.guard", s, { measured: round(head, 0), required: RULE.windowGroundUnderMm, unit: "mm", test: "at-most", basis: BASIS.nbcGuards }, ok("window-near-ground")));
      } else {
        out.add(
          needsInput(
            "stair.guard",
            s,
            { basis: BASIS.nbcGuards, measured: round(sill, 0), required: RULE.windowSillOverMm, unit: "mm", test: "at-least" },
            [{ what: "window.fall-protection", elementIds: [el.id] }],
            { code: "window-needs-guard-or-limiter", params: { sillMm: round(sill, 0), headAboveGroundMm: round(head, 0) } },
          ),
        );
      }
    } else if (isDoor(el) && el.doorType !== "opening" && outside(wallOf(el.wallId))) {
      const level = levelAt(el.levelId);
      if (!level) continue;
      const s: Subject = { key: el.id, elementIds: [el.id], levelId: el.levelId };
      const drop = level.elevationMm;
      const m = { measured: round(drop, 0), required: RULE.doorDropMm, unit: "mm" as const, test: "at-most" as const, basis: BASIS.nbcGuards };
      out.add(
        drop <= RULE.doorDropMm
          ? proven("stair.guard", s, m, ok("door-near-ground"))
          : needsInput("stair.guard", s, m, [{ what: "door.fall-protection", elementIds: [el.id] }], { code: "door-needs-guard-or-limiter", params: { dropMm: round(drop, 0) } }),
      );
    }
  }

  for (const g of stairConnections(model).values()) {
    const from = levelAt(g.fromLevelId);
    const to = levelAt(g.toLevelId);
    if (!from || !to || g.fromLevelId === g.toLevelId) continue;
    const rise = to.elevationMm - from.elevationMm;
    const rooms = g.rooms.map((r) => model.elements[r.id]).filter((r): r is RoomElement => !!r && isRoom(r));
    const s: Subject = { key: `stairs:${g.key}`, elementIds: rooms.map((r) => r.id), levelId: g.fromLevelId };
    const m = { measured: round(rise, 0), required: RULE.dropMm, unit: "mm" as const, test: "at-most" as const, basis: BASIS.nbcGuards };
    out.add(
      rise <= RULE.dropMm
        ? proven("stair.guard", s, m, ok("stair-drop-small"))
        : needsInput("stair.guard", s, m, [{ what: "stair.guard", elementIds: rooms.map((r) => r.id) }], { code: "stair-sides-unproven", params: { riseMm: round(rise, 0) } }),
    );
  }
}

interface StairRoom {
  room: RoomElement;
  levelId: string;
  /** The highest tread or landing surface the stair reaches, as an elevation, mm. */
  treadTopMm: number;
}

/** Each stair room with the highest surface of the stair it belongs to. A stair between two storeys reaches the upper one. */
function stairRooms(model: HouseModel): StairRoom[] {
  const out: StairRoom[] = [];
  for (const g of stairConnections(model).values()) {
    const to = model.levels.find((l) => l.id === g.toLevelId);
    if (!to || g.fromLevelId === g.toLevelId) continue;
    for (const r of g.rooms) {
      const room = model.elements[r.id];
      if (room && isRoom(room)) out.push({ room, levelId: room.levelId, treadTopMm: to.elevationMm });
    }
  }
  return out;
}

/** Does this window stand in a wall along the stair room's edge, or inside it? Judged by the window's two ends and its middle. */
function overStair(wall: WallElement, window: WindowElement, room: RoomElement): boolean {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const len = Math.hypot(dx, dy) || 1;
  const at = (d: number): Point2 => ({ x: wall.a.x + (dx / len) * d, y: wall.a.y + (dy / len) * d });
  const reach = wall.thicknessMm / 2 + STAIR_REACH_MM;
  return [window.offsetMm, window.offsetMm + window.widthMm / 2, window.offsetMm + window.widthMm].some((d) => {
    const p = at(d);
    return pointInPolygon(p, room.polygon) || distanceToPolygonBoundary(p, room.polygon) <= reach;
  });
}

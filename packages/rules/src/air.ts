import { distanceToPolygonBoundary, pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { distanceToSegment, projectPointOnSegment } from "@hearth/engine/src/core/geometry/segments";
import { roomAreaMm2 } from "@hearth/engine/src/core/model/queries";
import type { RoomElement } from "@hearth/engine/src/core/model/elements";
import { isHvacEquipment, type HvacEquipmentElement } from "@hearth/engine/src/systems/hvac/elements";
import { isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { DAYLIGHT_MIN_RATIO, roomAssoc } from "@hearth/engine/src/systems/architecture/plan-facts";
import { openingCentre } from "@hearth/engine/src/systems/wall-snap";
import { BASIS } from "./basis";
import { FRESH_AIR_BATH, FRESH_AIR_PASSAGE } from "./duties";
import { failed, needsInput, ok, proven, round, type Subject } from "./make";
import { NBC_BATH_EXHAUST, NBC_NATURAL_VENTILATION } from "./records";
import type { Obligation } from "./types";

/** One cubic foot is 28.316846592 litres. Not a code figure: it only turns the fan's stored cfm into the clause's L/s. */
const LITRES_PER_CUBIC_FOOT = 28.316846592;

const subject = (room: RoomElement): Subject => ({ key: room.id, elementIds: [room.id], levelId: room.levelId, roomId: room.id });

function exteriorGlassMm2(model: HouseModel, room: RoomElement): { mm2: number; ids: string[] } {
  let mm2 = 0;
  const ids: string[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isWindow(el)) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall) || wall.wallRole !== "external") continue;
    if (!roomAssoc(room, openingCentre(wall, el), el.levelId)) continue;
    mm2 += el.widthMm * el.heightMm;
    ids.push(el.id);
  }
  return { mm2, ids };
}

/** The engine's 8% of floor area. Provisional: this edition does not set a glass-to-floor percentage for a room in a dwelling. */
export function daylightOf(model: HouseModel, room: RoomElement): Obligation {
  const s = subject(room);
  const floor = roomAreaMm2(room);
  const glass = exteriorGlassMm2(model, room);
  const basis = BASIS.ruleOfThumb;
  if (floor <= 0) {
    return needsInput("room.daylight", s, { measured: null, required: round(DAYLIGHT_MIN_RATIO * 100, 0), unit: "percent", test: "at-least", basis }, [{ what: "room.floor-area", elementIds: [room.id] }], { code: "no-floor-area", params: {} });
  }
  const ratio = glass.mm2 / floor;
  const m = { measured: round(ratio * 100, 1), required: round(DAYLIGHT_MIN_RATIO * 100, 0), unit: "percent" as const, test: "at-least" as const, basis };
  return ratio + 1e-9 >= DAYLIGHT_MIN_RATIO
    ? proven("room.daylight", s, m, ok("glass-against-floor"))
    : failed("room.daylight", s, m, { code: "glass-under-target", params: {} }, { code: "enlarge-windows", params: { percent: round(DAYLIGHT_MIN_RATIO * 100, 0) } });
}

function mechanicalVentilation(model: HouseModel): boolean {
  return Object.values(model.elements).some(
    (el) => isHvacEquipment(el) && (el.equipmentType === "exhaust-fan" || el.equipmentType === "erv" || el.equipmentType === "air-handler" || el.equipmentType === "furnace"),
  );
}

/**
 * Openable area to the outdoors, Table 9.32.2.2, only as an upper bound from the glass.
 * A house with fans or a ventilator may use the mechanical path instead, which is not measured here.
 */
export function freshAirOf(model: HouseModel, room: RoomElement): Obligation {
  const s = subject(room);
  const basis = BASIS.nbcNaturalVentilation;
  if (FRESH_AIR_PASSAGE.has(room.roomType)) {
    return needsInput(
      "room.fresh-air",
      s,
      { measured: null, required: NBC_NATURAL_VENTILATION.value.finishedRoomM2, unit: "m2", test: "at-least", basis },
      [{ what: "rooms.in-combination", elementIds: [room.id] }],
      { code: "part-of-a-combination", params: {} },
    );
  }
  const need = FRESH_AIR_BATH.has(room.roomType) ? NBC_NATURAL_VENTILATION.value.bathroomM2 : NBC_NATURAL_VENTILATION.value.finishedRoomM2;
  const glass = exteriorGlassMm2(model, room);
  const openableM2 = glass.mm2 / 1_000_000;
  const m = { measured: round(openableM2, 3), required: need, unit: "m2" as const, test: "at-least" as const, basis };
  const mechanical = mechanicalVentilation(model);
  if (!mechanical && openableM2 + 1e-6 < need) {
    return failed("room.fresh-air", s, m, { code: "openable-area-too-small", params: {} }, { code: "enlarge-openable-window", params: { areaM2: need } });
  }
  const missing = [
    ...(mechanical ? [{ what: "ventilation.path", elementIds: [room.id] }] : []),
    ...(!mechanical ? [{ what: "window.sash-opening", elementIds: glass.ids.length > 0 ? glass.ids : [room.id] }] : []),
  ];
  return needsInput("room.fresh-air", s, m, missing, { code: mechanical ? "ventilation-path-unknown" : "sash-opening-unknown", params: {} });
}

function bathroomsOn(model: HouseModel, levelId: string): RoomElement[] {
  return Object.values(model.elements).filter(
    (el): el is RoomElement => isRoom(el) && el.levelId === levelId && (el.roomType === "bathroom" || el.roomType === "powder"),
  );
}

/** Within half the thickness of a wall on this room's own outline, including a point inside the room. */
function withinOwnWall(model: HouseModel, room: RoomElement, pos: { x: number; y: number }): boolean {
  if (pointInPolygon(pos, room.polygon)) return true;
  for (const wall of Object.values(model.elements)) {
    if (!isWall(wall) || wall.levelId !== room.levelId) continue;
    const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
    const half = wall.thicknessMm / 2;
    if (distanceToPolygonBoundary(mid, room.polygon) > half + 0.5) continue;
    if (distanceToSegment(pos, wall.a, wall.b) > half + 0.5) continue;
    if (distanceToPolygonBoundary(pos, room.polygon) > half + 0.5) continue;
    return true;
  }
  return false;
}

/**
 * Which bathroom a fan faces, when the engine records the side.
 * `away` means the side is recorded and it is not a bathroom. `unknown` means no side is recorded.
 */
function facedBathroom(model: HouseModel, fan: HvacEquipmentElement, baths: readonly RoomElement[]): { kind: "room"; id: string } | { kind: "away" } | { kind: "unknown" } {
  const wall = fan.wallId ? model.elements[fan.wallId] : undefined;
  if (!wall || !isWall(wall) || wall.levelId !== fan.levelId) return { kind: "unknown" };
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return { kind: "unknown" };
  const proj = projectPointOnSegment(fan.position, wall.a, wall.b);
  if (!proj.onSegment || proj.distanceMm > wall.thicknessMm / 2 + 1) return { kind: "unknown" };
  if (proj.distanceMm <= 1) return { kind: "unknown" };
  const nx = -dy / length;
  const ny = dx / length;
  const signed = (fan.position.x - proj.point.x) * nx + (fan.position.y - proj.point.y) * ny;
  const probe = { x: proj.point.x + Math.sign(signed) * nx * (wall.thicknessMm / 2 + 40), y: proj.point.y + Math.sign(signed) * ny * (wall.thicknessMm / 2 + 40) };
  const faced = baths.find((room) => pointInPolygon(probe, room.polygon));
  return faced ? { kind: "room", id: faced.id } : { kind: "away" };
}

/** `this` counts for the room. `ask` is a fan in a shared wall with no recorded side. `other` does not count. */
function fanClaim(model: HouseModel, room: RoomElement, fan: HvacEquipmentElement): "this" | "ask" | "other" {
  if (fan.levelId !== room.levelId) return "other";
  const baths = bathroomsOn(model, room.levelId);
  const face = facedBathroom(model, fan, baths);
  if (face.kind === "room") return face.id === room.id ? "this" : "other";
  if (face.kind === "away") return "other";
  const pos = fan.position;
  const near = baths.filter((bath) => withinOwnWall(model, bath, pos));
  if (near.length === 1) return near[0]!.id === room.id ? "this" : "other";
  if (near.some((bath) => bath.id === room.id)) return "ask";
  return "other";
}

function litresPerSecond(cfm: number): number {
  return (cfm * LITRES_PER_CUBIC_FOOT) / 60;
}

/** Supplemental bathroom exhaust, 9.32.3.7.(4). A fan of at least 25 L/s meets it either way; anything less is a question. */
export function exhaustOf(model: HouseModel, room: RoomElement): Obligation {
  const s = subject(room);
  const need = NBC_BATH_EXHAUST.value.minLs;
  const basis = BASIS.nbcBathExhaust;
  const fans = Object.values(model.elements).filter(
    (el): el is HvacEquipmentElement => isHvacEquipment(el) && el.equipmentType === "exhaust-fan" && fanClaim(model, room, el) === "this",
  );
  const shared = Object.values(model.elements).filter(
    (el): el is HvacEquipmentElement => isHvacEquipment(el) && el.equipmentType === "exhaust-fan" && fanClaim(model, room, el) === "ask",
  );
  const rated = fans.filter((f) => typeof f.cfm === "number" && f.cfm > 0);
  const best = rated.reduce((n, f) => Math.max(n, litresPerSecond(f.cfm!)), 0);
  const m = { measured: round(best, 1), required: need, unit: "lps" as const, test: "at-least" as const, basis };
  if (rated.length > 0 && best + 0.05 >= need) return proven("hvac.exhaust", s, m, ok("fan-at-least-25"));
  if (shared.length > 0) {
    return needsInput("hvac.exhaust", s, m, [{ what: "fan.which-bathroom", elementIds: shared.map((f) => f.id) }], { code: "fan-room-unknown", params: {} });
  }
  const missing = rated.length === 0 && fans.length > 0
    ? [{ what: "fan.capacity", elementIds: fans.map((f) => f.id) }]
    : [{ what: "fan.principal-intake", elementIds: fans.length > 0 ? fans.map((f) => f.id) : [room.id] }];
  return needsInput("hvac.exhaust", s, m, missing, { code: fans.length === 0 ? "principal-fan-unknown" : "fan-may-be-principal", params: {} });
}

import type { Point2 } from "@/core/geometry/points";
import { ROOM_TYPE_LABELS } from "@/core/model/defaults";
import type { RoomElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { kindLabel } from "@/core/model/element-labels";
// the visit reader is light (types and a few functions); the scene package as a whole is the 3D renderer, which the studio does not load first
import { readDressingPick } from "@hearth/look/props/dressing-selection";
import { visitContains } from "@hearth/scene/visit";
import type { VisitBuilding, VisitRoom, VisitThing } from "@hearth/scene";
import {
  FINISH_MATERIALS,
  finishMaterial,
  type FinishMaterialId,
  type FinishPlacement,
} from "@/systems/finishes/catalog";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { FinishSurface } from "@/systems/finishes/types";
import { FURNISHING_CATALOG } from "@/systems/furnishings/catalog";
import { catalogueItemLabel, catalogueLabel } from "@hearth/words/catalogue";
import { specFor } from "@/systems/plumbing/catalog";
import type { FixtureType } from "@/systems/plumbing/catalog";
import type { ExploreHit } from "../contracts";

/**
 * Plain-words naming for the walkthrough overlay: where the person is, what they clicked, which room a wall face looks into. Pure and React-free so the copy can be tested without a canvas. What is
 * clicked and where is read from the compiler's building (`VisitBuilding`: `@hearth/scene`), never from the shape of the house; the words are the catalogues' plain labels.
 */

/** Distance past a wall face that lands inside the room it looks into. */
const FACE_PROBE_MM = 300;

export function roomName(room: Pick<RoomElement, "name" | "roomType">): string {
  return room.name?.trim() || ROOM_TYPE_LABELS[room.roomType];
}

/** A room of the compiler's building, named as a person would: its own name, else what it is (a use the catalogue has no word for is a room). */
export function visitRoomName(room: { name: string; roomType: string }): string {
  return room.name?.trim() || ROOM_TYPE_LABELS[room.roomType as RoomElement["roomType"]] || ROOM_TYPE_LABELS.other;
}

/** The largest room on a storey that is not a stair or a lift: where a tap on that storey takes the visitor. */
export function mainRoomOfVisit(visit: VisitBuilding, levelId: string): string | null {
  let best: { id: string; area: number } | null = null;
  for (const room of visit.rooms) {
    if (room.levelId !== levelId || room.roomType === "stair" || room.roomType === "elevator") continue;
    if (!best || room.areaMm2 > best.area) best = { id: room.id, area: room.areaMm2 };
  }
  return best?.id ?? null;
}

export interface GoToGroup {
  levelId: string;
  name: string;
  rooms: { id: string; name: string }[];
}

/** Rooms grouped by storey, top storey first, for the "Go to" list. */
export function goToGroups(visit: VisitBuilding): GoToGroup[] {
  return [...visit.levels]
    .reverse()
    .map((level) => ({
      levelId: level.id,
      name: level.name,
      rooms: visit.rooms
        .filter((room) => room.levelId === level.id)
        .map((room) => ({ id: room.id, name: visitRoomName(room) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((group) => group.rooms.length > 0);
}

/** The room a point (plan mm) lies in on one storey. */
export function roomAt(visit: VisitBuilding, levelId: string, at: Point2): VisitRoom | null {
  for (const room of visit.rooms) {
    if (room.levelId === levelId && visitContains(at, room.polygon, room.holes)) return room;
  }
  return null;
}

/** Plan-space direction a wall face looks toward, or null when neither the face nor a normal is known. */
function faceNormal(thing: VisitThing, hit: ExploreHit): Point2 | null {
  const left = thing.wall?.leftNormal;
  if (left && (hit.surface === "left" || hit.surface === "right")) return hit.surface === "left" ? left : { x: -left.x, y: -left.y };
  if (!hit.normal) return null;
  const len = Math.hypot(hit.normal[0], hit.normal[2]);
  return len < 1e-6 ? null : { x: hit.normal[0] / len, y: hit.normal[2] / len };
}

export interface WallFace {
  /** The room the face looks into, if any. */
  room: VisitRoom | null;
  /** Looks out of the house. */
  outside: boolean;
}

/** Which room a wall face looks into, found by probing just past the face. */
export function wallFaceOf(visit: VisitBuilding, hit: ExploreHit): WallFace | null {
  const thing = visit.thingOf(hit.elementId);
  if (thing?.kind !== "wall" || !thing.wall || !thing.levelId) return null;
  const normal = faceNormal(thing, hit);
  if (!normal) return null;
  const from: Point2 = hit.surface === "left" || hit.surface === "right" ? thing.wall.middle : { x: hit.point[0] * 1000, y: hit.point[2] * 1000 };
  const reach = thing.wall.thicknessMm / 2 + FACE_PROBE_MM;
  const room = roomAt(visit, thing.levelId, { x: from.x + normal.x * reach, y: from.y + normal.y * reach });
  return { room, outside: !room && thing.wall.external };
}

export type PickedKind = "wall" | "floor" | "ceiling" | "walls" | "door" | "window" | "roof" | "stair" | "furniture" | "other";

export interface PickedDescription {
  kind: PickedKind;
  /** "Wall", "Floor", "Two-seat sofa". */
  title: string;
  /** "faces the Kitchen", "Living room". */
  detail: string | null;
  /** Which finishes may go on it; null when the finish is not the person's to pick. */
  placement: FinishPlacement | null;
  /** The surface a finish binds to, when it has one. */
  surface: FinishSurface | null;
  /** The room a wall face looks into: lets a colour cover the whole room. */
  faceRoomId: string | null;
}

/** What a thing nobody named is called: its catalogue entry's plain label, never the catalogue's id. */
export function thingLabel(thing: VisitThing): string {
  const c = thing.catalogue ?? "";
  switch (thing.kind) {
    case "wall": case "door": case "window": case "roof": case "post": case "beam": return kindLabel(thing.kind);
    case "room": return ROOM_TYPE_LABELS[c as RoomElement["roomType"]] ?? ROOM_TYPE_LABELS.other;
    case "furniture": return FURNISHING_CATALOG[c as keyof typeof FURNISHING_CATALOG]?.label ?? "Furniture";
    case "fixture": return catalogueLabel("plumbing.fixture", c) ?? (specFor(c as FixtureType) as { label: string } | undefined)?.label ?? "Fixture";
    case "pipe": return catalogueLabel("plumbing.run", c) ?? "Pipe";
    case "stack": return catalogueItemLabel("plumbing.stack");
    case "circuit": return "Circuit";
    case "zone": return "Zone";
    case "line": return thing.system === "electrical" ? catalogueItemLabel("electrical.cable") : catalogueLabel("hvac.duct", c) ?? "Duct";
    case "fitting":
      if (thing.system === "electrical") return c === "panel" ? catalogueItemLabel("electrical.panel") : catalogueLabel("electrical.device", c) ?? "Electrical fitting";
      if (c === "thermostat") return catalogueItemLabel("hvac.thermostat");
      return catalogueLabel("hvac.equipment", c) ?? catalogueLabel("hvac.register", c) ?? "Heating and cooling fitting";
  }
}

/** What a click landed on, in the words the person would use. */
export function describePicked(visit: VisitBuilding | null, hit: ExploreHit): PickedDescription {
  const base = { surface: hit.surface ?? null, faceRoomId: null as string | null };
  const withSurface = (fallback: FinishSurface) => ({ ...base, surface: hit.surface ?? fallback });
  const decoration = readDressingPick(hit.elementId);
  if (decoration) {
    const room = visit?.rooms.find(room => room.id === decoration.roomId);
    const title = room ? `${decoration.label} in ${visitRoomName(room)}` :
      decoration.roomId === null ? `${decoration.label} at the front entrance` : decoration.label;
    return { ...base, surface: null, kind: "other", title, detail: null, placement: null };
  }
  const thing = visit?.thingOf(hit.elementId);
  if (!visit || !thing) {
    if (hit.elementId.startsWith("site:")) return { ...base, kind: "other", title: "Ground", detail: null, placement: null };
    return { ...base, kind: "other", title: hit.layer === "stair" ? "Stairs" : "This spot", detail: null, placement: null };
  }
  if (thing.kind === "wall") {
    const face = wallFaceOf(visit, hit);
    const detail = face?.room ? `faces the ${visitRoomName(face.room)}` : face?.outside ? "faces outside" : null;
    const placement: FinishPlacement = face?.outside ? "exterior-wall" : "interior-wall";
    return { ...base, kind: "wall", title: "Wall", detail, placement, faceRoomId: face?.room?.id ?? null };
  }
  if (thing.kind === "room") {
    const name = visitRoomName({ name: thing.name ?? "", roomType: thing.catalogue ?? "other" });
    if (hit.surface === "ceiling") return { ...base, kind: "ceiling", title: "Ceiling", detail: name, placement: "ceiling" };
    if (hit.surface === "walls") return { ...base, kind: "walls", title: "Walls", detail: name, placement: "interior-wall" };
    return { ...withSurface("floor"), kind: "floor", title: "Floor", detail: name, placement: "floor" };
  }
  if (thing.kind === "door") {
    return { ...withSurface("leaf"), kind: "door", title: "Door", detail: null, placement: hit.surface === "frame" ? "frame" : "leaf" };
  }
  if (thing.kind === "window") return { ...withSurface("frame"), kind: "window", title: "Window", detail: null, placement: "frame" };
  if (thing.kind === "roof") return { ...withSurface("covering"), kind: "roof", title: "Roof", detail: null, placement: "roof" };
  if (thing.kind === "furniture") {
    return { ...withSurface("body"), kind: "furniture", title: thing.name?.trim() || thingLabel(thing), detail: null, placement: "furniture" };
  }
  if (hit.layer === "stair") return { ...base, kind: "stair", title: "Stairs", detail: null, placement: null };
  return { ...base, kind: "other", title: thing.name?.trim() || thingLabel(thing), detail: null, placement: null };
}

/** The storey a hit sits on, so a probe never lands in a room above or below. */
function levelOf(model: HouseModel, hit: ExploreHit) {
  const id = (model.elements[hit.elementId] as { levelId?: string } | undefined)?.levelId;
  return model.levels.find((level) => level.id === id);
}

export interface CurrentFinish {
  materialId: FinishMaterialId;
  label: string;
  color: string;
  tintable: boolean;
}

/** The finish on the clicked surface at the height that was clicked. */
export function currentFinish(model: HouseModel, hit: ExploreHit, hostId?: string): CurrentFinish | null {
  if (!hit.surface) return null;
  const stack = createFinishResolver(model).surface(hostId ?? hit.elementId, hit.surface, { x: hit.point[0] * 1000, y: hit.point[2] * 1000 });
  const level = levelOf(model, hit);
  const heightMm = hit.point[1] * 1000 - (level?.elevationMm ?? 0);
  const band = stack.find((b) => b.upToMm === undefined || heightMm <= b.upToMm) ?? stack[stack.length - 1];
  if (!band || !(band.materialId in FINISH_MATERIALS)) return null;
  const material = finishMaterial(band.materialId);
  return { materialId: band.materialId, label: material.label, color: band.color, tintable: material.tintable };
}

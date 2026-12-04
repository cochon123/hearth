import type { HouseElement } from "@/core/model/elements";
import type { FinishPlacement } from "./catalog";
import type { FinishSurface } from "./types";

/**
 * Which surfaces a host can wear, and which catalogue placements those
 * surfaces belong to. Wall faces pick interior or exterior once the resolver
 * knows whether the face looks outside.
 */

export type FinishHostKind = "wall" | "room" | "door" | "window" | "roof" | "object";

const OBJECT_KINDS = new Set([
  "furnishings.object",
  "plumbing.fixture",
  "electrical.device",
  "hvac.equipment",
  "hvac.register",
  "hvac.thermostat",
]);

export function finishHostKind(el: { kind: string }): FinishHostKind | null {
  switch (el.kind) {
    case "wall":
      return "wall";
    case "room":
      return "room";
    case "door":
      return "door";
    case "window":
      return "window";
    case "roof":
      return "roof";
    default:
      return OBJECT_KINDS.has(el.kind) ? "object" : null;
  }
}

const SURFACES: Record<FinishHostKind, readonly FinishSurface[]> = {
  wall: ["left", "right"],
  room: ["floor", "ceiling", "walls"],
  door: ["leaf", "frame"],
  window: ["frame"],
  roof: ["covering"],
  object: ["body", "accent"],
};

export function surfacesForKind(kind: FinishHostKind): readonly FinishSurface[] {
  return SURFACES[kind];
}

export function surfaceAllowed(kind: FinishHostKind, surface: FinishSurface): boolean {
  return SURFACES[kind].includes(surface);
}

/**
 * Placements a material must include to be allowed here.
 * Body and accent accept furniture or a worktop — a cabinet and its quartz
 * top share those two surfaces.
 */
export function placementsFor(
  kind: FinishHostKind,
  surface: FinishSurface,
  outside: boolean,
): readonly FinishPlacement[] | null {
  if (!surfaceAllowed(kind, surface)) return null;
  switch (surface) {
    case "left":
    case "right":
      return [outside ? "exterior-wall" : "interior-wall"];
    case "walls":
      return ["interior-wall"];
    case "floor":
      return ["floor"];
    case "ceiling":
      return ["ceiling"];
    case "leaf":
      return ["leaf"];
    case "frame":
      return ["frame"];
    case "covering":
      return ["roof"];
    case "body":
    case "accent":
      return ["furniture", "countertop"];
    default:
      return null;
  }
}

/** A stable type key for furnishings, fixtures and devices (`kind:type`). */
export function objectTypeKey(el: HouseElement): string | null {
  if (finishHostKind(el) !== "object") return null;
  const rec = el as unknown as Record<string, unknown>;
  const typed =
    rec.objectType ?? rec.fixtureType ?? rec.deviceType ?? rec.equipmentType ?? rec.registerType;
  if (typeof typed === "string" && typed) return `${el.kind}:${typed}`;
  if (el.kind === "hvac.thermostat") return "hvac.thermostat:thermostat";
  return el.kind;
}

const SURFACE_WORDS: Record<FinishSurface, string> = {
  left: "the left face",
  right: "the right face",
  floor: "the floor",
  ceiling: "the ceiling",
  walls: "the walls",
  leaf: "the door",
  frame: "the frame",
  covering: "the roof",
  body: "the main finish",
  accent: "the accent",
};

export function surfaceWord(surface: FinishSurface): string {
  return SURFACE_WORDS[surface];
}

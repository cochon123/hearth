import { doorSwingLayout } from "@/core/geometry/doors";
import { pointInPolygon, polygonBounds } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { pointAlongSegment, segmentDirection, segmentNormal } from "@/core/geometry/segments";
import { isBeam, isDoor, isPost, isRoom, isWall, isWindow } from "@/core/model/guards";
import type { DoorElement, WallElement } from "@/core/model/elements";
import { openingsOnWall, roomsOnLevel, wallLengthOf } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import { levelElevationMm, levelHeightMm } from "@/systems/levels";
import {
  rectangleFootprint,
  segmentFootprint,
  type SpatialBody,
  type SpatialPairRule,
} from "@/core/spatial";
import { panelWorldPosition } from "@/systems/electrical/geometry";
import { isElectricalPanel } from "@/systems/electrical/elements";
import { isFurnishing } from "@/systems/furnishings/elements";
import { equipmentFootprintMm } from "@/systems/hvac/catalog";
import { isHvacDuct, isHvacEquipment } from "@/systems/hvac/elements";
import { devicePosition } from "@/systems/hvac/helpers";
import { specFor } from "@/systems/plumbing/catalog";
import { isPlumbingFixture, isPlumbingRun } from "@/systems/plumbing/elements";

/** Clear floor a person needs in front of a door, on each side, to step through it. */
const DOOR_LANDING_MM = 500;
const FLOOR_OBJECTS = ["solid.furnishing", "solid.fixture", "solid.hvac-equipment"] as const;
const SERVICE_RUNS = ["service.hvac", "service.plumbing"] as const;
const LAYERABLE_FURNISHINGS = new Set([
  "rug",
  "desk-lamp",
  "table-lamp",
  "potted-plant",
]);

/**
 * Rule modes follow established clash-review practice: hard intersections,
 * required clearances, and a small tolerance for model noise are distinct.
 * See docs/research/spatial-validation.md for sources and applicability.
 */
export const ARCHITECTURAL_SPATIAL_RULES: readonly SpatialPairRule[] = [
  {
    id: "arch.spatial.solid-clash",
    categoriesA: FLOOR_OBJECTS,
    categoriesB: FLOOR_OBJECTS,
    mode: "collision",
    severity: "warning",
    toleranceMm: 50,
  },
  {
    id: "arch.spatial.post-clash",
    categoriesA: FLOOR_OBJECTS,
    categoriesB: ["structure.post"],
    mode: "collision",
    severity: "warning",
    toleranceMm: 15,
  },
  {
    id: "arch.spatial.wall-penetration",
    categoriesA: ["structure.wall"],
    categoriesB: ["solid.furnishing"],
    mode: "collision",
    severity: "warning",
    toleranceMm: 75,
  },
  {
    id: "arch.spatial.wall-penetration-fixed",
    categoriesA: ["structure.wall"],
    categoriesB: ["solid.fixture", "solid.hvac-equipment"],
    mode: "collision",
    severity: "error",
    toleranceMm: 25,
  },
  {
    id: "arch.spatial.door-swing",
    categoriesA: ["clearance.door-swing"],
    categoriesB: ["solid.furnishing"],
    mode: "collision",
    severity: "warning",
    toleranceMm: 10,
  },
  {
    id: "arch.spatial.door-swing-fixed",
    categoriesA: ["clearance.door-swing"],
    categoriesB: ["solid.fixture", "solid.hvac-equipment", "structure.post", "structure.wall"],
    mode: "collision",
    severity: "error",
    toleranceMm: 10,
  },
  {
    id: "arch.spatial.door-passage",
    categoriesA: ["clearance.door-passage"],
    categoriesB: ["structure.wall", "structure.post", ...FLOOR_OBJECTS],
    mode: "collision",
    severity: "error",
    toleranceMm: 25,
  },
  {
    id: "arch.spatial.door-landing",
    categoriesA: ["clearance.door-landing"],
    categoriesB: ["structure.wall"],
    mode: "collision",
    severity: "error",
    toleranceMm: 25,
  },
  {
    id: "arch.spatial.door-swing-door-swing",
    categoriesA: ["clearance.door-swing"],
    categoriesB: ["clearance.door-swing"],
    mode: "collision",
    severity: "warning",
    toleranceMm: 10,
  },
  {
    id: "arch.spatial.panel-clearance",
    categoriesA: ["clearance.electrical-panel"],
    categoriesB: [...FLOOR_OBJECTS, "structure.post"],
    mode: "collision",
    severity: "error",
  },
  {
    id: "arch.spatial.stair-headroom",
    categoriesA: ["clearance.stair-headroom"],
    categoriesB: ["structure.beam"],
    mode: "collision",
    severity: "error",
  },
  {
    id: "arch.spatial.mep-structure",
    categoriesA: SERVICE_RUNS,
    categoriesB: ["structure.beam", "structure.post"],
    mode: "collision",
    severity: "warning",
    toleranceMm: 8,
  },
  {
    id: "arch.spatial.mep-clearance",
    categoriesA: ["service.hvac"],
    categoriesB: ["service.plumbing"],
    mode: "clearance",
    severity: "warning",
    clearanceMm: 25,
    toleranceMm: 2,
  },
] as const;

function namedBody(
  element: { id: string; levelId: string; name?: string },
  part: string,
  category: string,
  footprint: SpatialBody["footprint"],
  zMinMm: number,
  zMaxMm: number,
  fallback: string,
): SpatialBody {
  return {
    id: `${element.id}:${part}`,
    elementId: element.id,
    levelId: element.levelId,
    category,
    label: element.name ?? fallback,
    footprint,
    zMinMm: Math.min(zMinMm, zMaxMm),
    zMaxMm: Math.max(zMinMm, zMaxMm),
  };
}

function doorSwingFootprint(wall: WallElement, door: DoorElement): { x: number; y: number }[] {
  const layout = doorSwingLayout(wall.a, wall.b, door);
  const direction = segmentDirection(wall.a, wall.b);
  const closedAngle = Math.atan2(direction.y, direction.x);
  const side = door.swing === "left" ? 1 : -1;
  const points = [layout.hinge];
  for (let step = 0; step <= 12; step += 1) {
    const angle = closedAngle + side * (Math.PI / 2) * (step / 12);
    points.push({
      x: layout.hinge.x + Math.cos(angle) * layout.radiusMm,
      y: layout.hinge.y + Math.sin(angle) * layout.radiusMm,
    });
  }
  return points;
}

/** The clear route through an opening extends beyond both wall faces. Inset
 * the ends slightly so a wall joined at a jamb is not mistaken for a blocker. */
function doorPassageFootprint(wall: WallElement, door: DoorElement): Point2[] {
  const inset = Math.min(50, door.widthMm / 4);
  const start = doorSwingLayout(wall.a, wall.b, door).hinge;
  const direction = segmentDirection(wall.a, wall.b);
  const a = { x: start.x + direction.x * inset, y: start.y + direction.y * inset };
  const b = {
    x: start.x + direction.x * (door.widthMm - inset),
    y: start.y + direction.y * (door.widthMm - inset),
  };
  return segmentFootprint(a, b, wall.thicknessMm + 200);
}

/** The floor someone stands on to use a door, on both sides, as wide as the clear passage. */
function landingInset(door: DoorElement): number {
  return Math.min(50, door.widthMm / 4);
}

function doorLandingFootprint(wall: WallElement, door: DoorElement): Point2[] {
  const inset = landingInset(door);
  const start = doorSwingLayout(wall.a, wall.b, door).hinge;
  const direction = segmentDirection(wall.a, wall.b);
  const a = { x: start.x + direction.x * inset, y: start.y + direction.y * inset };
  const b = {
    x: start.x + direction.x * (door.widthMm - inset),
    y: start.y + direction.y * (door.widthMm - inset),
  };
  return segmentFootprint(a, b, wall.thicknessMm + 2 * DOOR_LANDING_MM);
}

function panelClearanceBody(model: HouseModel, panel: Parameters<typeof panelWorldPosition>[0]): SpatialBody | null {
  if (!panel.wallId) return null;
  const wall = model.elements[panel.wallId];
  if (!wall || wall.kind !== "wall") return null;
  const position = panelWorldPosition(panel, model);
  const normal = segmentNormal(wall.a, wall.b);
  const probes = [
    { x: position.x + normal.x * 300, y: position.y + normal.y * 300, sign: 1 },
    { x: position.x - normal.x * 300, y: position.y - normal.y * 300, sign: -1 },
  ];
  const rooms = roomsOnLevel(model, panel.levelId);
  const occupiedSides = probes.filter((probe) => rooms.some((room) => pointInPolygon(probe, room.polygon)));
  // The model has no panel-facing field. Only enforce the code clearance when
  // the surrounding rooms make the front side unambiguous.
  if (occupiedSides.length !== 1) return null;
  const side = occupiedSides[0]!.sign;
  const depthMm = 914;
  const widthMm = 762;
  const center = {
    x: position.x + normal.x * side * depthMm / 2,
    y: position.y + normal.y * side * depthMm / 2,
  };
  const direction = segmentDirection(wall.a, wall.b);
  const rotationDeg = (Math.atan2(direction.y, direction.x) * 180) / Math.PI;
  const z = levelElevationMm(model, panel.levelId);
  return namedBody(
    panel,
    "working-space",
    "clearance.electrical-panel",
    rectangleFootprint(center, widthMm, depthMm, rotationDeg),
    z,
    z + 1981,
    "electrical panel",
  );
}

/** Wall volumes are split around hosted openings so objects are only checked
 * against the portion of wall that is physically present. */
function wallBodies(model: HouseModel, wall: WallElement): SpatialBody[] {
  const length = wallLengthOf(wall);
  if (length <= 0 || wall.thicknessMm <= 0 || wall.heightMm <= 0) return [];
  const openings = openingsOnWall(model, wall.id);
  const horizontalCuts = new Set([0, length]);
  for (const opening of openings) {
    horizontalCuts.add(Math.max(0, Math.min(length, opening.offsetMm)));
    horizontalCuts.add(Math.max(0, Math.min(length, opening.offsetMm + opening.widthMm)));
  }
  const sortedCuts = [...horizontalCuts].sort((a, b) => a - b);
  const bodies: SpatialBody[] = [];
  const base = levelElevationMm(model, wall.levelId);
  const pointAt = (distance: number): Point2 => pointAlongSegment(wall.a, wall.b, distance);

  for (let index = 1; index < sortedCuts.length; index += 1) {
    const start = sortedCuts[index - 1]!;
    const end = sortedCuts[index]!;
    if (end - start <= 1) continue;
    const midpoint = (start + end) / 2;
    const horizontalOpenings = openings.filter(
      (opening) => midpoint > opening.offsetMm && midpoint < opening.offsetMm + opening.widthMm,
    );
    const verticalCuts = new Set([0, wall.heightMm]);
    for (const opening of horizontalOpenings) {
      verticalCuts.add(isWindow(opening) ? Math.max(0, Math.min(wall.heightMm, opening.sillHeightMm)) : 0);
      verticalCuts.add(Math.max(0, Math.min(wall.heightMm, (isWindow(opening) ? opening.sillHeightMm : 0) + opening.heightMm)));
    }
    const sortedVerticalCuts = [...verticalCuts].sort((a, b) => a - b);
    for (let zIndex = 1; zIndex < sortedVerticalCuts.length; zIndex += 1) {
      const z0 = sortedVerticalCuts[zIndex - 1]!;
      const z1 = sortedVerticalCuts[zIndex]!;
      const zMid = (z0 + z1) / 2;
      const openAtHeight = horizontalOpenings.some((opening) => {
        const openingBottom = isWindow(opening) ? opening.sillHeightMm : 0;
        return zMid >= openingBottom && zMid < openingBottom + opening.heightMm;
      });
      if (openAtHeight) continue;
      bodies.push(namedBody(
        wall,
        `solid-${Math.round(start)}-${Math.round(end)}-${Math.round(z0)}-${Math.round(z1)}`,
        "structure.wall",
        segmentFootprint(pointAt(start), pointAt(end), wall.thicknessMm),
        base + z0,
        base + z1,
        wall.name ?? "wall",
      ));
    }
  }
  return bodies;
}

export function spatialBodiesFor(model: HouseModel): SpatialBody[] {
  const bodies: SpatialBody[] = [];
  for (const element of Object.values(model.elements)) {
    const base = levelElevationMm(model, element.levelId);
    if (isWall(element)) {
      bodies.push(...wallBodies(model, element));
      continue;
    }
    if (isFurnishing(element)) {
      if (LAYERABLE_FURNISHINGS.has(element.objectType)) continue;
      bodies.push(namedBody(
        element,
        "solid",
        "solid.furnishing",
        rectangleFootprint(element.position, element.widthMm, element.depthMm, element.rotation),
        base + element.elevationMm,
        base + element.elevationMm + element.heightMm,
        element.objectType,
      ));
      continue;
    }
    // A hose bib is a tap through the outside wall and the sewer cleanout stands in the yard: neither is a body in a room.
    if (isPlumbingFixture(element) && (element.fixtureType === "hose-bib" || element.fixtureType === "sewer-connection")) continue;
    if (isPlumbingFixture(element)) {
      const spec = specFor(element.fixtureType);
      bodies.push(namedBody(
        element,
        "solid",
        "solid.fixture",
        // A fixture faces along its rotation: depth runs that way, as in plan.
        rectangleFootprint(element.position, spec.depthMm, spec.widthMm, element.rotation),
        base + element.elevationMm,
        base + element.elevationMm + element.heightMm,
        spec.label,
      ));
      continue;
    }
    if (isHvacEquipment(element)) {
      const [width, depth] = equipmentFootprintMm(element.equipmentType);
      const height = element.equipmentType.includes("outdoor")
        ? 900
        : element.equipmentType === "exhaust-fan"
          ? 180
          : element.equipmentType === "range-hood"
            ? 600
            : 1400;
      bodies.push(namedBody(
        element,
        "solid",
        "solid.hvac-equipment",
        rectangleFootprint(devicePosition(element, model), width, depth, element.rotation),
        base + element.elevationMm,
        base + element.elevationMm + height,
        element.equipmentType,
      ));
      continue;
    }
    if (isPost(element)) {
      bodies.push(namedBody(
        element,
        "solid",
        "structure.post",
        rectangleFootprint(element.position, element.sizeMm, element.sizeMm),
        base,
        base + element.heightMm,
        "post",
      ));
      continue;
    }
    if (isBeam(element)) {
      const top = base + levelHeightMm(model, element.levelId);
      bodies.push(namedBody(
        element,
        "solid",
        "structure.beam",
        segmentFootprint(element.a, element.b, element.widthMm),
        top - element.depthMm,
        top,
        "beam",
      ));
      continue;
    }
    if (isDoor(element)) {
      const wall = model.elements[element.wallId];
      if (!wall || wall.kind !== "wall") continue;
      bodies.push(namedBody(element, "passage", "clearance.door-passage",
        doorPassageFootprint(wall, element), base, base + element.heightMm, "door"));
      bodies.push(namedBody(element, "landing", "clearance.door-landing",
        doorLandingFootprint(wall, element), base, base + element.heightMm, "door"));
      if (element.doorType !== "sliding" && element.doorType !== "opening") {
        bodies.push(namedBody(
          element,
          "swing",
          "clearance.door-swing",
          doorSwingFootprint(wall, element),
          base,
          base + element.heightMm,
          "door",
        ));
      }
      continue;
    }
    if (isElectricalPanel(element)) {
      const clearance = panelClearanceBody(model, element);
      if (clearance) bodies.push(clearance);
      continue;
    }
    if (isRoom(element) && element.roomType === "stair") {
      bodies.push(namedBody(
        element,
        "headroom",
        "clearance.stair-headroom",
        element.polygon,
        base,
        base + 2032,
        "stair",
      ));
      continue;
    }
    if (isPlumbingRun(element) || isHvacDuct(element)) {
      const diameter = isPlumbingRun(element)
        ? element.diameterMm
        : element.shape === "round"
          ? element.diameterMm ?? 100
          : Math.max(...(element.sizeMm ?? [200, 100]));
      const radius = Math.max(diameter / 2, isHvacDuct(element) ? 40 : 8);
      const category = isPlumbingRun(element) ? "service.plumbing" : "service.hvac";
      const slope = isPlumbingRun(element) ? (element.slopePercent ?? 0) / 100 : 0;
      let travelledMm = 0;
      for (let index = 1; index < element.points.length; index += 1) {
        const a = element.points[index - 1]!;
        const b = element.points[index]!;
        const segmentLengthMm = Math.hypot(b.x - a.x, b.y - a.y);
        const zAtA = base + element.elevationMm - travelledMm * slope;
        const zAtB = base + element.elevationMm - (travelledMm + segmentLengthMm) * slope;
        bodies.push(namedBody(
          element,
          `segment-${index - 1}`,
          category,
          segmentFootprint(a, b, radius * 2),
          Math.min(zAtA, zAtB) - radius,
          Math.max(zAtA, zAtB) + radius,
          isPlumbingRun(element) ? "pipe" : "duct",
        ));
        travelledMm += segmentLengthMm;
      }
    }
  }
  return bodies;
}

function verticalIntervalsAtX(polygon: readonly Point2[], x: number): [number, number][] {
  const crossings: number[] = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    if ((a.x <= x && x < b.x) || (b.x <= x && x < a.x)) {
      crossings.push(a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x));
    }
  }
  crossings.sort((a, b) => a - b);
  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    if (crossings[i + 1]! > crossings[i]!) intervals.push([crossings[i]!, crossings[i + 1]!]);
  }
  return intervals;
}

function edgeIntersectionX(a: Point2, b: Point2, c: Point2, d: Point2): number | undefined {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-9) return undefined;
  const qx = c.x - a.x;
  const qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / denominator;
  const u = (qx * ry - qy * rx) / denominator;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? a.x + t * rx : undefined;
}

/** Exact positive-area coverage check for simple polygons via vertical slabs.
 * Slabs split at every vertex and edge intersection, so interval order cannot
 * change within a slab. */
function polygonHasUncoveredArea(room: readonly Point2[], covers: readonly (readonly Point2[])[]): boolean {
  const bounds = polygonBounds(room);
  if (!bounds || room.length < 3) return false;
  const polygons = [room, ...covers.filter((poly) => poly.length >= 3)];
  const edges = polygons.flatMap((polygon) => polygon.map((a, i) => [a, polygon[(i + 1) % polygon.length]!] as const));
  const events = new Set<number>([bounds.min.x, bounds.max.x]);
  for (const polygon of polygons) for (const point of polygon) {
    if (point.x > bounds.min.x && point.x < bounds.max.x) events.add(point.x);
  }
  for (let i = 0; i < edges.length; i += 1) for (let j = i + 1; j < edges.length; j += 1) {
    const x = edgeIntersectionX(...edges[i]!, ...edges[j]!);
    if (x !== undefined && x > bounds.min.x && x < bounds.max.x) events.add(x);
  }
  const xs = [...events].sort((a, b) => a - b);
  for (let i = 0; i + 1 < xs.length; i += 1) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    if (x1 - x0 < 1e-7) continue;
    const x = (x0 + x1) / 2;
    const target = verticalIntervalsAtX(room, x);
    const cover = covers.flatMap((polygon) => verticalIntervalsAtX(polygon, x)).sort((a, b) => a[0] - b[0]);
    for (const [start, end] of target) {
      let cursor = start;
      for (const [coverStart, coverEnd] of cover) {
        if (coverEnd <= cursor + 1e-7) continue;
        if (coverStart > cursor + 1e-7) break;
        cursor = Math.max(cursor, coverEnd);
        if (cursor >= end - 1e-7) break;
      }
      if (cursor < end - 1e-7) return true;
    }
  }
  return false;
}

/** Check each lower-level room's entire positive-area footprint against every
 * higher room and roof footprint. */
/** True when part of the room's floor has neither a higher room nor a roof over it. An open-to-sky court is not exposed. */
export function roomLeavesFloorUncovered(model: HouseModel, room: { id: string; levelId: string; roomType: string; polygon: readonly Point2[]; tags?: readonly string[] }): boolean {
  if (room.roomType === "other" && room.tags?.includes("envelope:open-to-sky")) return false;
  if (room.polygon.length < 3) return false;
  const rooms = Object.values(model.elements).filter(isRoom);
  const roofs = Object.values(model.elements).filter((element) => element.kind === "roof");
  const base = levelElevationMm(model, room.levelId);
  const upperRooms = rooms
    .filter((candidate) => levelElevationMm(model, candidate.levelId) > base)
    .map((candidate) => candidate.polygon);
  const roomCeilingMm = base + (model.levels.find((level) => level.id === room.levelId)?.heightMm ?? 0);
  const roofsAtOrAbove = roofs
    .filter((roof) => {
      const roofLevel = model.levels.find((level) => level.id === roof.levelId);
      const roofElevationMm = (roofLevel?.elevationMm ?? 0) + (roofLevel?.heightMm ?? 0);
      return roofElevationMm >= roomCeilingMm - 1;
    })
    .map((roof) => roof.polygon);
  return polygonHasUncoveredArea(room.polygon, [...upperRooms, ...roofsAtOrAbove]);
}


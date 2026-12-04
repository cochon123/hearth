import type { Point2 } from "@/core/geometry/points";
import { polygonCentroid, signedPolygonArea } from "@/core/geometry/polygons";
import type { WallElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";

const JOIN_TOLERANCE_MM = 25;
const DEFAULT_EAVE_OVERHANG_MM = 450;

interface FootprintNode {
  point: Point2;
  neighbors: Set<string>;
}

function nodeKey(point: Point2): string {
  return `${Math.round(point.x / JOIN_TOLERANCE_MM)}:${Math.round(point.y / JOIN_TOLERANCE_MM)}`;
}

function cross(a: Point2, b: Point2): number {
  return a.x * b.y - a.y * b.x;
}

function subtract(a: Point2, b: Point2): Point2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function addScaled(point: Point2, direction: Point2, scale: number): Point2 {
  return { x: point.x + direction.x * scale, y: point.y + direction.y * scale };
}

function offsetPolygon(polygon: readonly Point2[], distanceMm: number): Point2[] {
  const orientation = Math.sign(signedPolygonArea(polygon)) || 1;
  return polygon.map((point, index) => {
    const previous = polygon[(index + polygon.length - 1) % polygon.length]!;
    const next = polygon[(index + 1) % polygon.length]!;
    const previousEdge = subtract(point, previous);
    const nextEdge = subtract(next, point);
    const previousLength = Math.hypot(previousEdge.x, previousEdge.y);
    const nextLength = Math.hypot(nextEdge.x, nextEdge.y);
    if (previousLength < 1 || nextLength < 1) return point;

    const previousNormal = {
      x: orientation * previousEdge.y / previousLength,
      y: -orientation * previousEdge.x / previousLength,
    };
    const nextNormal = {
      x: orientation * nextEdge.y / nextLength,
      y: -orientation * nextEdge.x / nextLength,
    };
    const a = addScaled(point, previousNormal, distanceMm);
    const b = addScaled(point, nextNormal, distanceMm);
    const denominator = cross(previousEdge, nextEdge);
    if (Math.abs(denominator) < 1e-6) {
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    const alongPrevious = cross(subtract(b, a), nextEdge) / denominator;
    return addScaled(a, previousEdge, alongPrevious);
  });
}

function exteriorWallLoop(model: HouseModel, levelId: string): { polygon: Point2[]; wallThicknessMm: number } | undefined {
  const walls = Object.values(model.elements).filter(
    (element): element is WallElement =>
      element.kind === "wall" && element.levelId === levelId && element.wallRole === "external",
  );
  if (walls.length < 3) return undefined;

  const nodes = new Map<string, FootprintNode>();
  const edges: [string, string][] = [];
  const edgeSet = new Set<string>();
  const ensureNode = (point: Point2) => {
    const key = nodeKey(point);
    if (!nodes.has(key)) nodes.set(key, { point, neighbors: new Set() });
    return key;
  };

  for (const wall of walls) {
    const a = ensureNode(wall.a);
    const b = ensureNode(wall.b);
    if (a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (edgeSet.has(key)) continue;
    edgeSet.add(key);
    edges.push([a, b]);
    nodes.get(a)!.neighbors.add(b);
    nodes.get(b)!.neighbors.add(a);
  }

  const sortedNeighbors = new Map<string, string[]>();
  for (const [key, node] of nodes) {
    sortedNeighbors.set(
      key,
      [...node.neighbors].sort((left, right) => {
        const a = subtract(nodes.get(left)!.point, node.point);
        const b = subtract(nodes.get(right)!.point, node.point);
        return Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x);
      }),
    );
  }

  const directedEdges = new Set<string>();
  let largest: Point2[] | undefined;
  let largestArea = 0;
  const directedKey = (from: string, to: string) => `${from}>${to}`;
  const nextNode = (from: string, to: string) => {
    const outgoing = sortedNeighbors.get(to) ?? [];
    const reverseIndex = outgoing.indexOf(from);
    if (reverseIndex < 0 || outgoing.length < 2) return undefined;
    return outgoing[(reverseIndex - 1 + outgoing.length) % outgoing.length];
  };

  for (const [a, b] of edges) {
    for (const [startFrom, startTo] of [[a, b], [b, a]] as const) {
      if (directedEdges.has(directedKey(startFrom, startTo))) continue;
      const path: string[] = [];
      let from = startFrom;
      let to = startTo;
      let closed = false;
      for (let step = 0; step <= edges.length * 2; step += 1) {
        const key = directedKey(from, to);
        if (directedEdges.has(key)) break;
        directedEdges.add(key);
        path.push(from);
        const next = nextNode(from, to);
        if (!next) break;
        from = to;
        to = next;
        if (from === startFrom && to === startTo) {
          closed = true;
          break;
        }
      }
      if (!closed || path.length < 3) continue;
      const polygon = path.map((key) => nodes.get(key)!.point);
      const area = signedPolygonArea(polygon);
      if (area > largestArea) {
        largest = polygon;
        largestArea = area;
      }
    }
  }

  if (!largest || largest.length < 3) return undefined;
  return {
    polygon: largest,
    wallThicknessMm: Math.max(...walls.map((wall) => wall.thicknessMm)),
  };
}

/** Trace the largest exterior wall loop and add a typical eave overhang. */
export function roofFootprintFromExteriorWalls(model: HouseModel, levelId: string): Point2[] | undefined {
  const outline = exteriorWallLoop(model, levelId);
  if (!outline) return undefined;
  return offsetPolygon(outline.polygon, outline.wallThicknessMm / 2 + DEFAULT_EAVE_OVERHANG_MM);
}

/** Move a supplied roof shape over the exterior footprint without changing its shape or size. */
export function placeRoofOverExteriorWalls(
  polygon: readonly Point2[],
  exteriorFootprint: readonly Point2[],
): Point2[] {
  const sourceCenter = polygonCentroid(polygon);
  const targetCenter = polygonCentroid(exteriorFootprint);
  const dx = targetCenter.x - sourceCenter.x;
  const dy = targetCenter.y - sourceCenter.y;
  return polygon.map((point) => ({ x: point.x + dx, y: point.y + dy }));
}

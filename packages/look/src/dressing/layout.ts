import { unitHash } from "../hash";
import { along as pointAlongSegment, centroid as polygonCentroid, distanceToBoundary as distanceToPolygonBoundary, pointInPolygon, segmentLength, signedArea as signedPolygonArea, type Pt as Point2 } from "../plan";

/**
 * Where there is clear floor in a room. The dressing never stands anything on
 * a spot that is not clear: not in a doorway's sweep, not on the line between
 * two doors, not inside furniture, not against a wall's thickness.
 */

/** A turned rectangle on the plan, millimetres: `u` is the width axis, `v = (-uy, ux)` the depth axis. */
export interface Footprint {
  cx: number;
  cy: number;
  hx: number;
  hy: number;
  ux: number;
  uy: number;
}

export interface Walkway {
  a: Point2;
  b: Point2;
  /** Half the width kept clear, mm. */
  r: number;
}

/** The footprint of something placed on the plan the way furniture is: centre, turn in degrees, width and depth. */
export function footprintOf(position: Point2, rotationDeg: number, widthMm: number, depthMm: number): Footprint {
  const a = (rotationDeg * Math.PI) / 180;
  return { cx: position.x, cy: position.y, hx: widthMm / 2, hy: depthMm / 2, ux: Math.cos(a), uy: Math.sin(a) };
}

/** Distance from a plan point to the rectangle; 0 inside it. */
export function distanceToFootprint(p: Point2, f: Footprint): number {
  const dx = p.x - f.cx, dy = p.y - f.cy;
  const along = dx * f.ux + dy * f.uy;
  const across = -dx * f.uy + dy * f.ux;
  const outX = Math.max(Math.abs(along) - f.hx, 0), outY = Math.max(Math.abs(across) - f.hy, 0);
  return Math.hypot(outX, outY);
}

export function distanceToWalkway(p: Point2, w: Walkway): number {
  const abx = w.b.x - w.a.x, aby = w.b.y - w.a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - w.a.x) * abx + (p.y - w.a.y) * aby) / len2));
  return Math.hypot(p.x - (w.a.x + abx * t), p.y - (w.a.y + aby * t)) - w.r;
}

/** Local offset (along the width, along the depth) of a turned footprint as a plan point. */
export function planPoint(origin: Point2, rotationDeg: number, across: number, depth: number): Point2 {
  const a = (rotationDeg * Math.PI) / 180;
  const ux = Math.cos(a), uy = Math.sin(a);
  return { x: origin.x + ux * across - uy * depth, y: origin.y + uy * across + ux * depth };
}

export class RoomSpace {
  readonly polygon: readonly Point2[];
  readonly centre: Point2;
  readonly areaM2: number;
  private readonly blockers: Footprint[];
  private readonly walkways: Walkway[];
  private readonly orientation: 1 | -1;

  constructor(
    /** The room: its name and its outline on the plan. */
    readonly room: { id: string; polygon: readonly Point2[] },
    blockers: readonly Footprint[],
    /** Each door that opens into it: where it is on the wall and how wide. */
    readonly doors: readonly { widthMm: number; at: Point2 }[],
    /** Smaller rooms drawn inside this one's outline (a bathroom in a bedroom): not this room's floor. */
    private readonly nested: readonly (readonly Point2[])[] = [],
  ) {
    this.polygon = room.polygon;
    this.centre = polygonCentroid(room.polygon);
    this.areaM2 = Math.abs(signedPolygonArea(room.polygon)) / 1e6;
    this.blockers = [...blockers];
    this.orientation = signedPolygonArea(room.polygon) > 0 ? 1 : -1;
    this.walkways = [];
    // The sweep of every door, and the way between doors (or from the one door into the room).
    for (const { widthMm, at } of doors) {
      const dx = this.centre.x - at.x, dy = this.centre.y - at.y;
      const length = Math.hypot(dx, dy) || 1;
      const reach = widthMm + 300;
      this.walkways.push({ a: at, b: { x: at.x + (dx / length) * reach, y: at.y + (dy / length) * reach }, r: widthMm / 2 + 150 });
    }
    if (doors.length === 1) this.walkways.push({ a: doors[0]!.at, b: this.centre, r: 450 });
    for (let i = 0; i < doors.length; i += 1) {
      for (let j = i + 1; j < doors.length; j += 1) this.walkways.push({ a: doors[i]!.at, b: doors[j]!.at, r: 450 });
    }
  }

  /** True when a round object of this radius can stand here. */
  clear(p: Point2, radiusMm: number): boolean {
    // Past the wall's own thickness (a room drawn to the centre line) and a little air.
    if (!pointInPolygon(p, this.polygon) || distanceToPolygonBoundary(p, this.polygon) < radiusMm + 160) return false;
    for (const inner of this.nested) if (pointInPolygon(p, inner) || distanceToPolygonBoundary(p, inner) < radiusMm + 100) return false;
    for (const f of this.blockers) if (distanceToFootprint(p, f) < radiusMm + 80) return false;
    for (const w of this.walkways) if (distanceToWalkway(p, w) < radiusMm) return false;
    return true;
  }

  /** Marks floor as taken so nothing else is put on it. */
  take(p: Point2, radiusMm: number): void {
    this.blockers.push({ cx: p.x, cy: p.y, hx: radiusMm, hy: radiusMm, ux: 1, uy: 0 });
  }

  /**
   * Spots along the walls, corners first, in an order fixed by the room's name.
   * `offsetMm` is how far from the wall line the centre stands.
   */
  wallSpots(offsetMm: number, salt: number): { at: Point2; facing: number }[] {
    const spots: { at: Point2; facing: number; order: number }[] = [];
    const n = this.polygon.length;
    for (let i = 0; i < n; i += 1) {
      const a = this.polygon[i]!, b = this.polygon[(i + 1) % n]!;
      const length = segmentLength(a, b);
      if (length < 500) continue;
      // Inward normal of this edge, whichever way the outline runs.
      const nx = -(b.y - a.y) / length * this.orientation, ny = (b.x - a.x) / length * this.orientation;
      const facing = (Math.atan2(ny, nx) * 180) / Math.PI;
      for (const t of [0.0, 1.0, 0.5, 0.25, 0.75]) {
        const p = t === 0 || t === 1 ? pointAlongSegment(a, b, Math.min(Math.max(length * t, 0), length)) : pointAlongSegment(a, b, length * t);
        // Corners sit a little in from the end so the object clears the next wall too.
        const along = t === 0 ? offsetMm : t === 1 ? -offsetMm : 0;
        const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
        spots.push({
          at: { x: p.x + nx * offsetMm + ux * along, y: p.y + ny * offsetMm + uy * along },
          facing,
          order: unitHash(`${this.room.id}:${i}:${t}`, salt) + (t === 0 || t === 1 ? 0 : 0.6),
        });
      }
    }
    return spots.sort((x, y) => x.order - y.order).map(({ at, facing }) => ({ at, facing }));
  }

  /** The first clear wall spot for something round, taken so the next thing keeps away. */
  placeAtWall(radiusMm: number, salt: number): { at: Point2; facing: number } | null {
    for (const spot of this.wallSpots(radiusMm + 200, salt)) {
      if (!this.clear(spot.at, radiusMm)) continue;
      this.take(spot.at, radiusMm);
      return spot;
    }
    return null;
  }
}

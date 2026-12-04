import { doorSwingLayout } from '@hearth/engine/src/core/geometry/doors';
import { pointInPolygon, polygonBounds } from '@hearth/engine/src/core/geometry/polygons';
import type { Point2 } from '@hearth/engine/src/core/geometry/points';
import { segmentDirection, segmentNormal } from '@hearth/engine/src/core/geometry/segments';
import { rectangleFootprint, segmentFootprint, scanSpatialRules, type SpatialBody, type SpatialHit, type SpatialPairRule } from '@hearth/engine/src/core/spatial';
import type { Issue } from '@hearth/engine/src/core/validation/types';
import { specFor } from '@hearth/engine/src/systems/plumbing/catalog';
import type { FixtureType } from '@hearth/engine/src/systems/plumbing/types';
import { equipmentFootprintMm } from '@hearth/engine/src/systems/hvac/catalog';
import type { HvacEquipmentType } from '@hearth/engine/src/systems/hvac/elements';
import { CheckContext, mm, point, formatModelSize, type WallFact, type OpeningFact, type RoomFact } from './context';
const levelElevationMm = (c:CheckContext,id:string) => c.levels.find(s=>s.id===id)?.elevationMm??0;
const SYS = "architecture";
/** Clear floor a person needs in front of a door, on each side, to step through it. */
const DOOR_LANDING_MM = 500;
/** A wide opening still works while this much of its width has clear floor in front. */
const MIN_CLEAR_LANDING_MM = 860;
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

function doorSwingFootprint(wall: WallFact, door: OpeningFact): { x: number; y: number }[] {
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
function doorPassageFootprint(wall: WallFact, door: OpeningFact): Point2[] {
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
function landingInset(door: OpeningFact): number {
  return Math.min(50, door.widthMm / 4);
}

function doorLandingFootprint(wall: WallFact, door: OpeningFact): Point2[] {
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


function namedBody(element: { id: string; levelId: string; name?: string }, part:string, category:string, footprint:SpatialBody['footprint'], zMinMm:number,zMaxMm:number,fallback:string):SpatialBody {
  return {id:`${element.id}:${part}`,elementId:element.id,levelId:element.levelId,category,label:element.name??fallback,footprint,zMinMm:Math.min(zMinMm,zMaxMm),zMaxMm:Math.max(zMinMm,zMaxMm)};
}
/** The clear floor in front of a panel: 914 mm deep and 762 mm wide, on the one side that is a room. Both sides, or neither, leaves it unenforced, as today's check does. */
function panelWorkingSpace(c: CheckContext, f: { fitting: string; storey: string; at: { x: number; y: number }; label: string | null }, element: { id: string; levelId: string; name?: string }, base: number): SpatialBody | null {
  const at = point(f.at);
  let host: WallFact | null = null;
  let best = Infinity;
  for (const wall of c.walls) {
    if (wall.levelId !== f.storey) continue;
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((at.x - wall.a.x) * dx + (at.y - wall.a.y) * dy) / len2));
    const dist = Math.hypot(at.x - (wall.a.x + dx * t), at.y - (wall.a.y + dy * t));
    if (dist < best) { best = dist; host = wall; }
  }
  if (!host || best > host.thicknessMm / 2 + 200) return null;
  const normal = segmentNormal(host.a, host.b);
  const probes = [
    { x: at.x + normal.x * 300, y: at.y + normal.y * 300, sign: 1 },
    { x: at.x - normal.x * 300, y: at.y - normal.y * 300, sign: -1 },
  ];
  const rooms = c.rooms.filter((r) => r.levelId === f.storey);
  const occupied = probes.filter((probe) => rooms.some((room) => pointInPolygon(probe, room.polygon)));
  if (occupied.length !== 1) return null;
  const side = occupied[0]!.sign;
  const center = { x: at.x + normal.x * side * 914 / 2, y: at.y + normal.y * side * 914 / 2 };
  const direction = segmentDirection(host.a, host.b);
  const rotation = (Math.atan2(direction.y, direction.x) * 180) / Math.PI;
  return namedBody(element, "working-space", "clearance.electrical-panel", rectangleFootprint(center, 762, 914, rotation), base, base + 1981, "electrical panel");
}

export function spatialBodiesFor(c:CheckContext):SpatialBody[] {
  const b=c.building, out:SpatialBody[]=[];
  const name=(of:string,id:string)=>c.name(of,id);
  const source=(id:string,levelId:string,name?:string)=>({id,levelId,name});
  // The compiler has already cut every physical piece around openings and joined its corners.
  for(const wall of b.walls){const fact=c.wallById.get(wall.wall);const e=source(wall.wall,wall.storey,fact?.name);wall.pieces.forEach((p,i)=>out.push(namedBody(e,`${wall.wall}-${i}`,'structure.wall',p.ring.map(point),mm(p.z0),mm(p.z1),'wall')));}
  for(const f of b.furniture){if(LAYERABLE_FURNISHINGS.has(f.kind))continue;out.push(namedBody(source(f.furniture,f.storey,name('furnishings',f.furniture)),'solid','solid.furnishing',f.ring.map(point),mm(f.z0),mm(f.z1),f.kind));}
  for(const f of b.fixtures){if(f.kind==='hose-bib'||f.kind==='sewer-connection')continue;const spec=specFor(f.kind as FixtureType);const base=levelElevationMm(c,f.storey);out.push(namedBody(source(f.fixture,f.storey,name('fixtures',f.fixture)),'solid','solid.fixture',f.ring.map(point),base+spec.elevationMm,base+spec.elevationMm+spec.heightMm,spec.label));}
  for(const f of b.fittings){const base=levelElevationMm(c,f.storey);const e=source(f.fitting,f.storey,f.label??undefined);if(f.system==='hvac'&&!f.kind.startsWith('supply-')&&!f.kind.startsWith('return-')&&f.kind!=='thermostat'){const [w,d]=equipmentFootprintMm(f.kind as HvacEquipmentType);const height=f.kind.includes('outdoor')?900:f.kind==='exhaust-fan'?180:f.kind==='range-hood'?600:1400;out.push(namedBody(e,'solid','solid.hvac-equipment',rectangleFootprint(point(f.at),w,d,f.rotation),base+mm(f.elevation),base+mm(f.elevation)+height,f.kind));}else if(f.kind==='panel'){const body=panelWorkingSpace(c,f,e,base);if(body)out.push(body);}}
  for(const p of b.posts)out.push(namedBody(source(p.post,p.storey,name('posts',p.post)),'solid','structure.post',p.ring.map(point),mm(p.z0),mm(p.z1),'post'));
  for(const p of b.beams)out.push(namedBody(source(p.beam,p.storey,name('beams',p.beam)),'solid','structure.beam',p.ring.map(point),mm(p.z0),mm(p.z1),'beam'));
  for(const door of c.doors){const wall=c.wallById.get(door.wallId);if(!wall)continue;const base=levelElevationMm(c,door.levelId);out.push(namedBody(door,'passage','clearance.door-passage',doorPassageFootprint(wall,door),base,base+door.heightMm,'door'));out.push(namedBody(door,'landing','clearance.door-landing',doorLandingFootprint(wall,door),base,base+door.heightMm,'door'));if(door.doorType!=='sliding'&&door.doorType!=='opening')out.push(namedBody(door,'swing','clearance.door-swing',doorSwingFootprint(wall,door),base,base+door.heightMm,'door'));}
  for(const room of c.rooms.filter(r=>r.roomType==='stair')){const base=levelElevationMm(c,room.levelId);out.push(namedBody(room,'headroom','clearance.stair-headroom',room.polygon,base,base+2032,'stair'));}
  for(const pipe of b.pipes){const base=levelElevationMm(c,pipe.storey);const elevation=pipe.elevation??0;const radius=Math.max(mm(pipe.diameter)/2,8);let travelled=0;for(let i=1;i<pipe.path.length;i++){const a=point(pipe.path[i-1]!),d=point(pipe.path[i]!);const len=Math.hypot(d.x-a.x,d.y-a.y);const slope=pipe.length>0?pipe.drop/pipe.length:0;const z0=base+mm(elevation)-travelled*slope,z1=z0-len*slope;out.push(namedBody(source(pipe.pipe,pipe.storey,name('runs',pipe.pipe)),`segment-${i-1}`,'service.plumbing',segmentFootprint(a,d,radius*2),Math.min(z0,z1)-radius,Math.max(z0,z1)+radius,'pipe'));travelled+=len;}}
  for(const line of b.lines.filter(l=>l.system==='hvac')){const base=levelElevationMm(c,line.storey)+mm(line.elevation);const radius=Math.max(mm(Math.max(line.width,line.height))/2,40);for(let i=1;i<line.path.length;i++)out.push(namedBody(source(line.line,line.storey,name('lines',line.line)),`segment-${i-1}`,'service.hvac',segmentFootprint(point(line.path[i-1]!),point(line.path[i]!),radius*2),base-radius,base+radius,'duct'));}
  return out;
}
function pairIds(hit:SpatialHit):string[]{return [...new Set([hit.a.elementId,hit.b.elementId])].sort();}
function pairKey(a:string,b:string):string{return a<b?`${a}|${b}`:`${b}|${a}`;}
const FUNCTIONAL_FURNISHING_OVERLAPS = new Set([
  pairKey("television", "tv-stand"),
  pairKey("kitchen-island", "kitchen-stool"),
  pairKey("kitchen-island", "bar-stool"),
  pairKey("dining-table-4", "dining-chair"),
  pairKey("dining-table-6", "dining-chair"),
  pairKey("desk", "office-chair"),
  pairKey("bed-twin", "nightstand"),
  pairKey("bed-queen", "nightstand"),
  pairKey("bed-king", "nightstand"),
  pairKey("bed-twin", "bench-bed"),
  pairKey("bed-queen", "bench-bed"),
  pairKey("bed-king", "bench-bed"),
]);

function suppressHit(c:CheckContext,hit:SpatialHit):boolean {
  if(hit.ruleId==='arch.spatial.door-passage'||hit.ruleId==='arch.spatial.door-landing'){
    const door=c.doors.find(d=>d.id===hit.a.elementId||d.id===hit.b.elementId);
    if(door&&(hit.a.elementId===door.wallId||hit.b.elementId===door.wallId))return true;
  }
  const a=c.furnitureKind(hit.a.elementId),b=c.furnitureKind(hit.b.elementId);
  return hit.ruleId==='arch.spatial.solid-clash'&&!!a&&!!b&&FUNCTIONAL_FURNISHING_OVERLAPS.has(pairKey(a,b));
}
export function roomLeavesFloorUncovered(c:CheckContext,room:RoomFact):boolean {
  if(room.intent==='open-to-sky')return false;
  const floor=levelElevationMm(c,room.levelId);
  const ceiling=floor+(c.levels.find(s=>s.id===room.levelId)?.heightMm??0);
  return uncoveredArea(room.polygon,coversOver(c,floor,ceiling));
}

interface Cover { ring: readonly Point2[]; minX: number; maxX: number; minY: number; maxY: number }
const coverCache=new WeakMap<CheckContext,Map<string,readonly Cover[]>>();

/**
 * What stands over a room on a floor at `floor` with its ceiling at `ceiling`: the rooms of higher storeys, the walls between them (a wall is floor over the room below, as the old check's drawn
 * rooms ran wall to wall), and the roof planes at or above the ceiling. The same for every room of a storey, so it is gathered once per storey and building.
 */
function coversOver(c:CheckContext,floor:number,ceiling:number):readonly Cover[] {
  let byStorey=coverCache.get(c);
  if(!byStorey)coverCache.set(c,byStorey=new Map());
  const key=`${floor}|${ceiling}`;
  const known=byStorey.get(key);
  if(known)return known;
  const upper=[...c.rooms.filter(r=>levelElevationMm(c,r.levelId)>floor).map(r=>r.polygon),...c.building.walls.filter(w=>levelElevationMm(c,w.storey)>floor).flatMap(w=>w.pieces.map(p=>p.ring.map(point)))];
  const roofs=c.building.roofs.filter(r=>mm(r.eave)>=ceiling-1).flatMap(r=>r.planes.filter(p=>p.kind!=='unresolved').map(p=>p.ring.map(point)));
  const covers=[...upper,...roofs].filter(ring=>ring.length>=3).map(ringWithBounds);
  byStorey.set(key,covers);
  return covers;
}

function ringWithBounds(ring:readonly Point2[]):Cover {
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const p of ring){if(p.x<minX)minX=p.x;if(p.x>maxX)maxX=p.x;if(p.y<minY)minY=p.y;if(p.y>maxY)maxY=p.y;}
  return {ring,minX,maxX,minY,maxY};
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

/** Whether some of `room` (positive area) lies under none of `covers`. */
export function polygonHasUncoveredArea(room: readonly Point2[], covers: readonly (readonly Point2[])[]): boolean {
  return uncoveredArea(room, covers.filter((ring) => ring.length >= 3).map(ringWithBounds));
}

/** An edge with its bounding box, so pairs whose boxes do not meet are never intersected. */
interface Edge { a: Point2; b: Point2; minX: number; maxX: number; minY: number; maxY: number }

/**
 * Exact positive-area coverage check for simple polygons via vertical slabs. Slabs split at every vertex and edge intersection, so interval order cannot change within a slab.
 *
 * Only what can touch the room is looked at: a cover whose bounding box misses the room's gives no interval inside it, and two edges whose boxes miss each other cannot cross. Both are exact, so
 * the answer is the one the whole house would give; without them every room was tested against every edge of every storey above it, edge against edge.
 */
function uncoveredArea(room: readonly Point2[], allCovers: readonly Cover[]): boolean {
  const bounds = polygonBounds(room);
  if (!bounds || room.length < 3) return false;
  const covers = allCovers.filter((cover) => cover.maxX >= bounds.min.x && cover.minX <= bounds.max.x && cover.maxY >= bounds.min.y && cover.minY <= bounds.max.y);
  const polygons = [room, ...covers.map((cover) => cover.ring)];
  const edges: Edge[] = [];
  for (const polygon of polygons) for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    // An edge wholly left or right of the room cannot cross another inside the room's span.
    if (maxX < bounds.min.x || minX > bounds.max.x) continue;
    edges.push({ a, b, minX, maxX, minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) });
  }
  const events = new Set<number>([bounds.min.x, bounds.max.x]);
  for (const polygon of polygons) for (const point of polygon) {
    if (point.x > bounds.min.x && point.x < bounds.max.x) events.add(point.x);
  }
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i]!;
    for (let j = i + 1; j < edges.length; j += 1) {
      const f = edges[j]!;
      if (f.minX > e.maxX || f.maxX < e.minX || f.minY > e.maxY || f.maxY < e.minY) continue;
      const x = edgeIntersectionX(e.a, e.b, f.a, f.b);
      if (x !== undefined && x > bounds.min.x && x < bounds.max.x) events.add(x);
    }
  }
  const xs = [...events].sort((a, b) => a - b);
  for (let i = 0; i + 1 < xs.length; i += 1) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    if (x1 - x0 < 1e-7) continue;
    const x = (x0 + x1) / 2;
    const target = verticalIntervalsAtX(room, x);
    const cover = covers.flatMap((polygon) => verticalIntervalsAtX(polygon.ring, x)).sort((a, b) => a[0] - b[0]);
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

function validateUncoveredFloor(model: CheckContext): Issue[] {
  const rooms = model.rooms;
  const issues: Issue[] = [];

  for (const room of rooms) {
    if (!roomLeavesFloorUncovered(model, room)) continue;
    issues.push({
      id: `arch.envelope.uncovered.${room.id}`,
      systemId: SYS,
      severity: "error",
      code: "arch.envelope.uncovered",
      title: "Part of this room has no floor or roof above it",
      message: `Part of “${room.name ?? room.id}” is not covered by a floor above or a roof footprint.`,
      suggestion: "Extend the upper floor or add a roof over the exposed area. An open terrace needs an explicit surface definition.",
      elementIds: [room.id],
      levelId: room.levelId,
    });
  }
  return issues;
}

function issueForHit(model: CheckContext, hit: SpatialHit): Issue {
  const ids = pairIds(hit);
  const idSuffix = ids.join(".");
  const common = {
    id: `${hit.ruleId}.${idSuffix}`,
    systemId: SYS,
    severity: hit.severity,
    code: hit.ruleId,
    elementIds: ids,
    levelId: hit.a.levelId,
    groupKey: `${hit.ruleId}:${hit.a.levelId}`,
  } satisfies Partial<Issue>;

  if (hit.ruleId === "arch.spatial.door-swing" || hit.ruleId === "arch.spatial.door-swing-fixed") {
    const door = hit.a.category === "clearance.door-swing" ? hit.a : hit.b;
    const blocker = door === hit.a ? hit.b : hit.a;
    return {
      ...common,
      title: hit.ruleId === "arch.spatial.door-swing-fixed" ? "A fixed object blocks this door" : "Something blocks this door",
      message: `“${blocker.label}” sits inside the swing of “${door.label}”. The door cannot open fully.`,
      suggestion: hit.ruleId === "arch.spatial.door-swing-fixed"
        ? "Move the door or fixed object, or reverse the swing."
        : "Move the obstruction clear of the door arc, or reverse the swing.",
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.door-passage") {
    const door = hit.a.category === "clearance.door-passage" ? hit.a : hit.b;
    const blocker = door === hit.a ? hit.b : hit.a;
    return {
      ...common,
      title: "The doorway is blocked",
      message: `“${blocker.label}” occupies the opening of “${door.label}”. People cannot pass through the full doorway.`,
      suggestion: "Move the obstruction clear of the opening, or move the doorway.",
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.door-landing") {
    const door = hit.a.category === "clearance.door-landing" ? hit.a : hit.b;
    const wall = door === hit.a ? hit.b : hit.a;
    return {
      ...common,
      title: "A wall stands right in front of this door",
      message: `“${wall.label}” is less than ${formatModelSize(model, DOOR_LANDING_MM)} in front of “${door.label}”, so nobody can step through the door.`,
      suggestion: "Move the wall back, or move the door to where there is room in front of it.",
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.door-swing-door-swing") {
    const [doorA, doorB] = [hit.a, hit.b].sort((a, b) => a.elementId.localeCompare(b.elementId));
    return {
      ...common,
      title: "Two doors cannot open together",
      message: `The swing arcs of “${doorA.label}” and “${doorB.label}” overlap. Opening one door can block the other.`,
      suggestion: "Reverse one swing, move an opening, or use a sliding door where it fits.",
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.panel-clearance") {
    const blocker = hit.a.category === "clearance.electrical-panel" ? hit.b : hit.a;
    return {
      ...common,
      title: "Electrical panel access is blocked",
      message: `“${blocker.label}” occupies the required working area in front of the electrical panel.`,
      suggestion: `Keep a clear area about ${formatModelSize(model, 760)} wide, ${formatModelSize(model, 915)} deep, and ${formatModelSize(model, 1980)} high in front of the panel.`,
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.stair-headroom") {
    const beam = hit.a.category === "structure.beam" ? hit.a : hit.b;
    const room = hit.a.category === "clearance.stair-headroom" ? hit.a : hit.b;
    const floor = levelElevationMm(model, room.levelId);
    const clear = Math.max(0, beam.zMinMm - floor);
    return {
      ...common,
      title: "Beam cuts into stair headroom",
      message: `“${beam.label}” leaves about ${formatModelSize(model, clear)} above the stair. Residential stairs need at least ${formatModelSize(model, 2032)}.`,
      suggestion: "Raise or reroute the beam, or move the stair clear of it.",
      roomId: room.elementId,
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.mep-structure") {
    const service = hit.a.category.startsWith("service.") ? hit.a : hit.b;
    const structure = service === hit.a ? hit.b : hit.a;
    return {
      ...common,
      title: "A service run crosses structure",
      message: `“${service.label}” passes through “${structure.label}”. This needs a designed opening or a different route.`,
      suggestion: "Reroute the service, or coordinate a properly sized structural opening.",
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.mep-clearance") {
    return {
      ...common,
      title: "Pipe and duct need separation",
      message: `“${hit.a.label}” and “${hit.b.label}” are only about ${formatModelSize(model, hit.distanceMm)} apart.`,
      suggestion: `Separate the runs by at least ${formatModelSize(model, 25)} so they can be installed and maintained.`,
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.post-clash") {
    const post = hit.a.category === "structure.post" ? hit.a : hit.b;
    const object = post === hit.a ? hit.b : hit.a;
    return {
      ...common,
      title: "An object overlaps a post",
      message: `“${object.label}” occupies the same space as “${post.label}”.`,
      suggestion: "Move the object or coordinate the structure so their 3D volumes do not overlap.",
    } as Issue;
  }
  if (hit.ruleId === "arch.spatial.wall-penetration" || hit.ruleId === "arch.spatial.wall-penetration-fixed") {
    const wall = hit.a.category === "structure.wall" ? hit.a : hit.b;
    const object = wall === hit.a ? hit.b : hit.a;
    const fixed = hit.ruleId === "arch.spatial.wall-penetration-fixed";
    return {
      ...common,
      title: fixed ? "A fixed object crosses a wall" : "An object overlaps a wall",
      message: `“${object.label}” extends into the solid part of “${wall.label}”.${` This is more than the ${formatModelSize(model, fixed ? 25 : 75)} geometry tolerance.`}`,
      suggestion: fixed
        ? "Move the fixture or equipment clear of the wall, or route it through a designed opening."
        : "Move the object away from the wall or into a hosted opening.",
    } as Issue;
  }
  return {
    ...common,
    title: "Two objects occupy the same space",
    message: `“${hit.a.label}” and “${hit.b.label}” overlap in 3D.`,
    suggestion: "Move one object until their physical volumes no longer overlap.",
  } as Issue;
}

/**
 * Whether a door's landing still leaves a way through: the longest clear stretch along the door,
 * between the walls standing in front of it, is a doorway wide (all of a narrower door).
 */
function landingPassable(model: CheckContext, doorId: string, blockers: readonly SpatialBody[]): boolean {
  const door = model.doors.find(d=>d.id===doorId);
  const wall = door && model.wallById.get(door.wallId);
  if (!door || !wall) return false;
  const start = doorSwingLayout(wall.a, wall.b, door).hinge;
  const direction = segmentDirection(wall.a, wall.b);
  const blocked = blockers
    .map((body) => {
      const along = body.footprint.map((p) => (p.x - start.x) * direction.x + (p.y - start.y) * direction.y);
      return [Math.max(0, Math.min(...along)), Math.min(door.widthMm, Math.max(...along))] as const;
    })
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0]);
  let cursor = 0;
  let longest = 0;
  for (const [from, to] of blocked) {
    longest = Math.max(longest, from - cursor);
    cursor = Math.max(cursor, to);
  }
  longest = Math.max(longest, door.widthMm - cursor);
  return longest >= Math.min(MIN_CLEAR_LANDING_MM, door.widthMm - 2 * landingInset(door) - 1);
}

export function validateSpatialCoordination(model: CheckContext): Issue[] {
  const bodies = spatialBodiesFor(model);
  const rawHits = scanSpatialRules(bodies, ARCHITECTURAL_SPATIAL_RULES).hits
    .filter((hit) => !suppressHit(model, hit));
  const landingBlockers = new Map<string, SpatialBody[]>();
  for (const hit of rawHits) {
    if (hit.ruleId !== "arch.spatial.door-landing") continue;
    const [door, wall] = hit.a.category === "clearance.door-landing" ? [hit.a, hit.b] : [hit.b, hit.a];
    landingBlockers.set(door.elementId, [...(landingBlockers.get(door.elementId) ?? []), wall]);
  }
  const passableLandings = new Set([...landingBlockers]
    .filter(([doorId, blockers]) => landingPassable(model, doorId, blockers))
    .map(([doorId]) => doorId));
  const blockedPassages = new Set(rawHits
    .filter((hit) => hit.ruleId === "arch.spatial.door-passage")
    .map((hit) => pairIds(hit).join("|")));
  const hits = rawHits
    .filter((hit) => !(hit.ruleId === "arch.spatial.door-landing" &&
      passableLandings.has(hit.a.category === "clearance.door-landing" ? hit.a.elementId : hit.b.elementId)))
    .filter((hit) => !(
      (hit.ruleId === "arch.spatial.door-swing-fixed" || hit.ruleId === "arch.spatial.door-swing" || hit.ruleId === "arch.spatial.door-landing") &&
      blockedPassages.has(pairIds(hit).join("|"))
    ))
    .map((hit) => issueForHit(model, hit));
  return [...hits, ...validateUncoveredFloor(model)];
}

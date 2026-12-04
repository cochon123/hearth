/** Where electrical and HVAC fittings stand, the spaces they serve, and whether solid wall or ceiling supports their whole back. */
import { whereIs } from "@hearth/model/adapter";
import { facesOf, wallRuns, alongRun, type Doc, type StoreyFaces } from "@hearth/model";
import { distanceToPolygonBoundary, pointInPolygon, DEVICE_SPECS, wallSurfaceForIn, PANEL_MOUNT_HEIGHT_MM, type PlanFacts, type PlanRoom } from "@hearth/engine/services";
import { buildingPlan, wholeWallPlan } from "./plan";
import type { FittingSolid, Product, Pt, ResolvedBuilding } from "../types";
export interface PlacementFact {
  id: string;
  source: string[];
}
/** Where a fitting hangs, found from the walls and the spaces each time: the wall (a piece of it), the distance along that piece, the side of the wall it faces, and the space it serves. */
export interface Placement extends PlacementFact {
  fitting: string;
  storey: string;
  system: "electrical" | "hvac";
  wall: string | null;
  offset: number | null;
  side: -1 | 1 | null;
  room: string | null;
  /** The fitting's own place, on its wall where it says how far along (`wall-offset`), tenths. */
  at: Pt;
  support: "wall" | "ceiling" | null;
  supported: boolean | null;
}
export interface PlacementProduct extends Product {
  placements: Placement[];
}
export const emptyPlacements = (): PlacementProduct => ({ id: "placements/building", key: "placements/building", source: [], placements: [] });
const tenth = (n: number) => Math.round(n * 10);
const mm = (p: Pt) => ({ x: p.x / 10, y: p.y / 10 });
function inRoom(at: ReturnType<typeof mm>, room: PlanRoom): boolean {
  return pointInPolygon(at, room.polygon) && !room.holes?.some((hole) => pointInPolygon(at, hole));
}
/** Where a fitting stands: its own place, or, where it says how far along its wall it is, that place on the wall's centreline. */
function worldOf(plan: PlanFacts, f: FittingSolid, p: Placement): {
  x: number;
  y: number;
} {
  const wall = p.wall ? plan.wall(p.wall) : undefined;
  if (wall && p.offset !== null && f.numbers["wall-offset"]) {
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1, t = p.offset / 10 / len;
    return { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t };
  }
  return mm(f.at);
}
export function resolvePlacements(b: ResolvedBuilding, doc: Doc): PlacementProduct {
  const out = emptyPlacements();
  if (b.fittings.length === 0) return out;
  const plan = buildingPlan(b);
  const fit = (id: string, source: string[]): PlacementFact => ({ id: `placement/${id}`, source });
  out.source = b.fittings.flatMap(f => f.source).sort();
  const fittingOf = new Map(b.fittings.map((f) => [f.fitting, f]));
  const faces = new Map<string, StoreyFaces>();
  for (const f of b.fittings) {
    const docFitting = doc.fittings[f.fitting as keyof Doc["fittings"]];
    if (docFitting && !faces.has(f.storey))
      faces.set(f.storey, facesOf(doc, f.storey as never));
    const w = docFitting ? whereIs(doc, docFitting, faces.get(f.storey)) : {};
    // A wall fitting serves the room on the side it faces. An outward-facing fitting must not borrow the room behind its wall.
    const side: -1 | 1 | null = w.wall?.side ?? null;
    let room: string | null = w.room ?? null;
    const here = mm(f.at);
    const rooms = plan.roomsOn(f.storey);
    if (w.wall) {
      const wall = plan.wall(w.wall.id);
      if (wall) {
        const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1, t = w.wall.offset / 10 / len;
        const on = { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t };
        const n = { x: -(wall.b.y - wall.a.y) / len, y: (wall.b.x - wall.a.x) / len }, reach = wall.thicknessMm / 2 + 60;
        const direction = w.wall.side;
        const facing = { x: on.x + n.x * direction * reach, y: on.y + n.y * direction * reach };
        room = rooms.find((r) => inRoom(facing, r))?.id ?? null;
      }
    }
    if (!room && !w.wall) {
      let best = 250;
      for (const r of rooms) {
        if (inRoom(here, r)) {
          room = r.id;
          break;
        }
        const d = Math.min(...[r.polygon, ...(r.holes ?? [])].map((ring) => distanceToPolygonBoundary(here, ring)));
        if (d < best) {
          best = d;
          room = r.id;
        }
      }
    }
    const placement: Placement = { ...fit(f.fitting, [`fittings/${f.fitting}`]), fitting: f.fitting, storey: f.storey, system: f.system, wall: w.wall?.id ?? null, offset: w.wall ? Math.round(w.wall.offset) : null, side, room, at: f.at, support: null, supported: null };
    out.placements.push(placement);
  }
  for (const p of out.placements) {
    const f = fittingOf.get(p.fitting)!;
    const world = worldOf(plan, f, p);
    p.at = { x: tenth(world.x), y: tenth(world.y) };
  }
  const runs = wallRuns(doc, "support");
  const whole = wholeWallPlan(b, doc);
  const storeys = [...b.storeys].sort((a, c) => a.floor - c.floor);
  const covered = (storey: string, at: {
    x: number;
    y: number;
  }) => {
    const room = b.rooms.find(r => r.part === 'own' && r.storey === storey && pointInPolygon(at, r.ring.map(mm)) && !r.holes.some(h => pointInPolygon(at, h.map(mm))));
    if (!room || b.labels.find(l => l.space === room.space)?.intent === 'open-to-sky')
      return false;
    const upper = storeys[storeys.findIndex(s => s.id === storey) + 1];
    return !upper || !b.floors.filter(f => f.storey === upper.id).some(f => f.openings.some(o => pointInPolygon(at, o.ring.map(mm))));
  };
  for (const p of out.placements) {
    const f = fittingOf.get(p.fitting)!, panel = f.system === 'electrical' && f.kind === 'panel';
    const electrical = f.system === 'electrical' ? DEVICE_SPECS[f.kind as keyof typeof DEVICE_SPECS] : undefined;
    const register = f.system === 'hvac' && (f.kind.startsWith('supply-') || f.kind.startsWith('return-'));
    const wallMounted = panel || electrical?.wallHosted || f.system === 'hvac' && (f.kind === 'thermostat' || register && f.kind.endsWith('wall'));
    const ceilingMounted = electrical && !electrical.wallHosted || register && f.kind.endsWith('ceiling');
    if (wallMounted) {
      p.support = 'wall';
      const run = p.wall ? runs.of.get(p.wall as keyof Doc["walls"]) : undefined;
      const offset = run && p.offset !== null ? alongRun(run, p.wall as keyof Doc["walls"], p.offset) / 10 : undefined;
      const hit = wallSurfaceForIn(whole, f.storey, { position: mm(f.at), wallId: run?.id, offsetMm: f.numbers['wall-offset'] ? offset : undefined }, panel ? PANEL_MOUNT_HEIGHT_MM : f.elevation / 10, register ? f.width / 10 : panel ? 400 : 95, register ? f.depth / 10 : panel ? 700 : ['wall-sconce', 'exterior-light'].includes(f.kind) ? 180 : 90);
      p.supported = !!hit;
    }
    else if (ceilingMounted) {
      p.support = 'ceiling';
      const radius = register ? Math.max(f.width, f.depth) / 20 : ['recessed-light', 'smoke-detector', 'co-detector'].includes(f.kind) ? 55 : 130;
      const at = mm(f.at);
      p.supported = [[0, 0], [-radius, 0], [radius, 0], [0, -radius], [0, radius]].every(([x, y]) => covered(f.storey, { x: at.x + x!, y: at.y + y! }));
    }
  }
  out.placements.sort((a, c) => a.fitting.localeCompare(c.fitting));
  return out;
}

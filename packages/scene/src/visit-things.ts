/**
 * What a thing the visitor picked is, from the resolved building alone: its kind, the catalogue's id for it where it has one, the name a person gave it, and the storey it stands on. Keyed by the id the
 * app selects things by (the document's own id; a wall is the run of its pieces, a stack is one on each storey it crosses): `VisitSource.oldIdOf` gives it, as for every other reader of the visit.
 * Words are not here: a reader that speaks to a person turns `kind` and `catalogue` into the catalogue's plain label.
 */
import type { Pt, ResolvedBuilding } from "@hearth/compiler";
import type { VisitSource } from "./visit";

export type ThingKind = "wall" | "room" | "door" | "window" | "roof" | "furniture" | "fixture" | "post" | "beam" | "fitting" | "line" | "pipe" | "stack" | "circuit" | "zone";

export interface VisitThing {
  id: string;
  kind: ThingKind;
  /** The catalogue's id: a fixture's, a piece of furniture's, a fitting's or a cable's or a duct's; a pipe's is its system (`drain`, `supply-cold`...). Null for what has none. */
  catalogue: string | null;
  /** For a fitting or a line: the trade (`electrical`, `hvac`). */
  system: string | null;
  /** What the person (or the importer, from the old house) called it, if anyone did. */
  name: string | null;
  levelId: string | null;
  /** For a wall (the run of pieces a person sees as one wall): where its middle is, how thick it is, whether it is an outside wall, and which way its left face looks, in plan mm. */
  wall?: { middle: Pt; thicknessMm: number; external: boolean; leftNormal: Pt };
}

export function readThings(source: VisitSource, levelOf: (storey: string) => string): ReadonlyMap<string, VisitThing> {
  const b: ResolvedBuilding = source.building;
  const idOf = (entity: string): string => source.oldIdOf(entity) ?? entity;
  const named = (collection: string, id: string): string | null => b.names[`${collection}.${id}`] ?? null;
  const out = new Map<string, VisitThing>();
  const put = (thing: VisitThing): void => {
    if (!out.has(thing.id)) out.set(thing.id, thing);
  };
  // A wall of the shape is a run of pieces. It is named for its lowest piece, which it runs the way that piece is drawn (`wallRuns`): so the wall's name is that piece's own name and its left face is the left
  // of that piece's own direction, never another piece's name or another run's direction (the compiler's `finishes.faces` say a face's side in the support runs, which ignore finishes: a piece with a
  // finish of its own is a wall of its own to the shape and not to them). It is as long as its pieces together, and outside if any piece is.
  const outside = new Set(b.outside);
  const runs = new Map<string, { name: string | null; storey: string; points: Pt[]; thickness: number; external: boolean; normal: Pt | null }>();
  for (const solid of b.walls) {
    const run = idOf(`walls/${solid.wall}`);
    const name = solid.wall === run ? named("walls", solid.wall) : null;
    const [a, c] = solid.axis;
    const held = runs.get(run) ?? { name: null, storey: solid.storey, points: [], thickness: solid.thickness, external: false, normal: null };
    if (held.name === null && name !== null) held.name = name;
    held.points.push(a, c);
    held.external ||= outside.has(solid.wall);
    if (solid.wall === run || held.normal === null) {
      const len = Math.hypot(c.x - a.x, c.y - a.y) || 1;
      const n = { x: (c.y - a.y) / len, y: -(c.x - a.x) / len };
      held.normal = n;
    }
    runs.set(run, held);
    for (const o of solid.openings) {
      const id = idOf(`openings/${o.id}`);
      put({ id, kind: o.kind, catalogue: null, system: null, name: named("openings", o.id), levelId: levelOf(solid.storey) });
    }
  }
  for (const [id, r] of runs) {
    // the run's two ends are its extreme points along its own line
    const d = r.normal ? { x: r.normal.y * -1, y: r.normal.x } : { x: 1, y: 0 };
    const along = (p: Pt) => p.x * d.x + p.y * d.y;
    const lo = r.points.reduce((m, p) => (along(p) < along(m) ? p : m)), hi = r.points.reduce((m, p) => (along(p) > along(m) ? p : m));
    put({ id, kind: "wall", catalogue: null, system: null, name: r.name, levelId: levelOf(r.storey), wall: { middle: { x: (lo.x + hi.x) / 20, y: (lo.y + hi.y) / 20 }, thicknessMm: r.thickness / 10, external: r.external, leftNormal: r.normal ?? { x: 0, y: -1 } } });
  }
  const labels = new Map(b.labels.map((l) => [l.space, l]));
  for (const room of b.rooms) {
    if (room.part !== "own") continue;
    put({ id: idOf(`spaces/${room.space}`), kind: "room", catalogue: labels.get(room.space)?.use ?? null, system: null, name: labels.get(room.space)?.name || null, levelId: levelOf(room.storey) });
  }
  for (const r of b.roofs) put({ id: idOf(`roofs/${r.roof}`), kind: "roof", catalogue: null, system: null, name: named("roofs", r.roof), levelId: levelOf(r.storey) });
  for (const f of b.furniture) put({ id: idOf(`furniture/${f.furniture}`), kind: "furniture", catalogue: f.kind, system: null, name: named("furnishings", f.furniture), levelId: levelOf(f.storey) });
  for (const f of b.fixtures) put({ id: idOf(`fixtures/${f.fixture}`), kind: "fixture", catalogue: f.kind, system: null, name: named("fixtures", f.fixture), levelId: levelOf(f.storey) });
  for (const p of b.posts) put({ id: idOf(`posts/${p.post}`), kind: "post", catalogue: null, system: null, name: named("posts", p.post), levelId: levelOf(p.storey) });
  for (const beam of b.beams) put({ id: idOf(`beams/${beam.beam}`), kind: "beam", catalogue: null, system: null, name: named("beams", beam.beam), levelId: levelOf(beam.storey) });
  for (const p of b.pipes) put({ id: idOf(`runs/${p.pipe}`), kind: "pipe", catalogue: p.system, system: null, name: named("runs", p.pipe), levelId: levelOf(p.storey) });
  for (const s of b.stacks) {
    for (const id of source.oldIdsOf?.(`stacks/${s.stack}`) ?? [idOf(`stacks/${s.stack}`)]) put({ id, kind: "stack", catalogue: null, system: null, name: named("stacks", s.stack), levelId: levelOf(id.split("@")[1] ?? s.storeys[0] ?? "") });
  }
  for (const f of b.fittings) put({ id: idOf(`fittings/${f.fitting}`), kind: "fitting", catalogue: f.kind, system: f.system, name: f.label, levelId: levelOf(f.storey) });
  for (const l of b.lines) put({ id: idOf(`lines/${l.line}`), kind: "line", catalogue: l.kind, system: l.system, name: named("lines", l.line), levelId: levelOf(l.storey) });
  for (const c of b.electrical.circuits) put({ id: c.circuit, kind: "circuit", catalogue: null, system: "electrical", name: c.label || null, levelId: levelOf(c.storey) });
  for (const z of b.hvac.zones) put({ id: z.zone, kind: "zone", catalogue: null, system: "hvac", name: z.name || null, levelId: z.storey ? levelOf(z.storey) : null });
  return out;
}

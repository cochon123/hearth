/**
 * Furniture and plumbing fixtures as products (model contract v1.5): `furniture/<id>` and `fixture/<id>`. Each is the outline of what stands there, in the plan's axes, so a reader that
 * draws or counts it has a place and a size and nothing to look up in the document.
 *
 * The turn is the document's number of degrees applied the way today's drawings apply it (`x' = x cos r - y sin r`, `y' = x sin r + y cos r`, y down the page), which is how the
 * importer carried the old pieces' turns across.
 */
import { portPlace, runPath, runStorey, specOf, type Doc, type Fitting, type Fixture, type Furnishing, type Line, type Run, type RunEnd, type Stack } from "@hearth/model";
import { area2, pt } from "./geom";
import type { FittingSolid, FixtureSolid, FurnitureSolid, LineSolid, PipeEnd, PipeSolid, Pt, Ring, StackSolid } from "./types";

const floorOf = (doc: Doc, storey: string): number | undefined => {
  const s = doc.storeys[storey];
  return s ? doc.datums[s.floor]?.elevation : undefined;
};

/** A rectangle of `w` along the frame's x and `d` along its y, centred on `at` and turned by `rotation` degrees; counter-clockwise. */
export function turnedRect(at: Pt, rotation: number, w: number, d: number): Ring {
  const r = (rotation * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  const p = (x: number, y: number) => pt(at.x + x * c - y * s, at.y + x * s + y * c);
  const ring = [p(-w / 2, -d / 2), p(w / 2, -d / 2), p(w / 2, d / 2), p(-w / 2, d / 2)];
  return area2(ring) < 0 ? ring.reverse() : ring;
}

export function compileFurniture(doc: Doc, f: Furnishing): FurnitureSolid | undefined {
  const floor = floorOf(doc, f.storey);
  if (floor === undefined) return undefined;
  const z0 = floor + f.elevation;
  return {
    id: `furniture/${f.id}`,
    key: `furniture/${f.id}`,
    source: [`furnishings/${f.id}`],
    furniture: f.id,
    ...(f.openStorage !== undefined ? { openStorage: f.openStorage } : {}),
    storey: f.storey,
    kind: f.kind,
    at: f.at,
    rotation: f.rotation,
    width: f.width,
    depth: f.depth,
    height: f.height,
    elevation: f.elevation,
    ring: turnedRect(f.at, f.rotation, f.width, f.depth),
    z0,
    z1: z0 + f.height,
  };
}

/**
 * A fixture of a kind the catalogue does not have has no size: it is kept in the document and left out of the building (the model lists it as `catalogue.unknown`). The catalogue gives a
 * fixture a plan size and no height, so the product has no height either, and nothing in it depends on a datum.
 */
export function compileFixture(doc: Doc, f: Fixture): FixtureSolid | undefined {
  const spec = specOf(f.kind);
  if (!doc.storeys[f.storey] || !spec) return undefined;
  return {
    id: `fixture/${f.id}`,
    key: `fixture/${f.id}`,
    source: [`fixtures/${f.id}`],
    fixture: f.id,
    ...(f.elevation !== undefined ? { elevation: f.elevation } : {}),
    storey: f.storey,
    kind: f.kind,
    at: f.at,
    rotation: f.rotation,
    width: spec.width,
    depth: spec.depth,
    // x runs from the wall to the front: the depth is along x, the width along y
    ring: turnedRect(f.at, f.rotation, spec.depth, spec.width),
    ports: spec.ports.map((p) => ({ name: p.name, type: p.type, at: portPlace(doc, f.id, p.name), elevation: p.elevation })),
    traits: { ...(f.traits ?? {}) },
  };
}

function endOf(doc: Doc, end: RunEnd, path: readonly Pt[], first: boolean): PipeEnd {
  if ("fixture" in end) return { kind: "port", fixture: end.fixture, port: end.port, at: doc.fixtures[end.fixture] ? portPlace(doc, end.fixture, end.port) : (path[first ? 0 : path.length - 1] ?? { x: 0, y: 0 }) };
  if ("stack" in end) return { kind: "stack", stack: end.stack, storey: end.storey, at: doc.stacks[end.stack]?.at ?? path[first ? 0 : path.length - 1] ?? { x: 0, y: 0 } };
  const at = path[first ? 0 : path.length - 1] ?? { x: 0, y: 0 };
  return "run" in end ? { kind: "pipe", pipe: end.run, at } : { kind: "open", at };
}

/** A pipe as a product, or undefined for one with no storey to be on or fewer than two points (a pipe whose ends have no place). */
export function compilePipe(doc: Doc, r: Run): PipeSolid | undefined {
  const storey = runStorey(doc, r);
  const path = runPath(doc, r).map((p) => pt(p.x, p.y));
  if (!storey || !doc.storeys[storey] || path.length < 2) return undefined;
  let length = 0;
  for (let i = 0; i + 1 < path.length; i++) length += Math.hypot(path[i + 1]!.x - path[i]!.x, path[i + 1]!.y - path[i]!.y);
  return {
    id: `pipe/${r.id}`,
    key: `pipe/${r.id}`,
    source: [`runs/${r.id}`],
    pipe: r.id,
    storey,
    system: r.system,
    material: r.material,
    diameter: r.diameter,
    drop: r.drop,
    elevation: r.elevation ?? null,
    path,
    length: Math.round(length),
    from: endOf(doc, r.from, path, true),
    to: endOf(doc, r.to, path, false),
  };
}

/** A stack as a product: the storeys it goes through are those whose floor is at or above its lower datum and under its upper one. */
export function compileStack(doc: Doc, s: Stack): StackSolid | undefined {
  const from = doc.datums[s.from]?.elevation, to = doc.datums[s.to]?.elevation;
  if (from === undefined || to === undefined) return undefined;
  const storeys = Object.values(doc.storeys)
    .filter((st) => {
      const floor = doc.datums[st.floor]?.elevation;
      return floor !== undefined && floor >= Math.min(from, to) && floor < Math.max(from, to);
    })
    .sort((a, b) => (doc.datums[a.floor]?.elevation ?? 0) - (doc.datums[b.floor]?.elevation ?? 0) || (a.id < b.id ? -1 : 1))
    .map((st) => st.id);
  return { id: `stack/${s.id}`, key: `stack/${s.id}`, source: [`stacks/${s.id}`], stack: s.id, at: s.at, diameter: s.diameter, storeys };
}


/** A fitting as a product, or undefined for one on a storey the document does not have. */
export function compileFitting(doc: Doc, f: Fitting): FittingSolid | undefined {
  if (!doc.storeys[f.storey]) return undefined;
  return {
    id: `fitting/${f.id}`,
    key: `fitting/${f.id}`,
    source: [`fittings/${f.id}`],
    fitting: f.id,
    ...(f.host ? { host: f.host } : {}),
    storey: f.storey,
    system: f.system,
    kind: f.kind,
    at: f.at,
    rotation: f.rotation,
    elevation: f.elevation,
    width: f.width,
    depth: f.depth,
    numbers: { ...f.numbers },
    label: f.label ?? null,
    circuit: f.circuit ?? null,
    circuitSlot: f.circuit ? (doc.circuits[f.circuit]?.slot ?? null) : null,
    controls: [...(f.controls ?? [])],
    zone: f.zone ?? null,
  };
}

/** A cable or a duct as a product, or undefined for one on a storey the document does not have. */
export function compileLine(doc: Doc, l: Line): LineSolid | undefined {
  if (!doc.storeys[l.storey]) return undefined;
  return {
    id: `line/${l.id}`,
    key: `line/${l.id}`,
    source: [`lines/${l.id}`],
    line: l.id,
    storey: l.storey,
    system: l.system,
    kind: l.kind,
    path: l.path.map((p) => pt(p.x, p.y)),
    elevation: l.elevation,
    width: l.width,
    height: l.height,
    material: l.material,
    circuit: l.circuit ?? null,
    from: l.from ?? null,
    to: l.to ?? null,
    numbers: { ...l.numbers },
  };
}

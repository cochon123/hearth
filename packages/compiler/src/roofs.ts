/**
 * Roof planes. A roof names the spaces it covers; its outline (the union of their faces, hung over by the overhang) is the model's
 * `roofPlates`. What is made here is the planes over that outline.
 *
 * Every plane rises from the eaves (the height of the storey's top plate) at the pitch.
 *   flat   one level plane, with the holes of its outline.
 *   shed   one plane through the longest edge, rising away from it: any outline.
 *   hip    over a convex outline, exactly the lower envelope of the planes through its edges: each edge owns the part of the outline nearer to it than to any other.
 *          Over any other outline (an L, a T, a courtyard) the straight skeleton (skeleton.ts): the planes meet in hips over corners that turn in and valleys over corners
 *          that turn out. If it cannot be worked out (it checks itself) the outline is one level plane marked `unresolved`.
 *   gable  a rectangle: two planes through its long edges and a ridge between them (the short ends stay vertical: they are the gable walls); any other outline is made as a
 *          hip and says so.
 * The edges of the outline from which no plane springs (the ends of a gable, the sides of a shed) are `gables`: the walls under them rise to the roof (wall tops follow it).
 */
import { facesOf, inFace, roofPlates, type Doc, type Roof } from "@hearth/model";
import { area2, clean, cross, pt, same, startAtLeast, unionRings } from "./geom";
import { straightSkeleton } from "./skeleton";
import type { Diagnostic, Pt, Pt3, Ring, RoofPlane, RoofSolid } from "./types";

function isConvex(ring: Ring): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) if (cross(ring[i]!, ring[(i + 1) % n]!, ring[(i + 2) % n]!) < 0) return false;
  return true;
}

/** The inward distance from a point to the line of edge i of a counter-clockwise ring, and its gradient, as a function. */
function edgeDistance(ring: Ring, i: number): (p: { x: number; y: number }) => number {
  const a = ring[i]!;
  const b = ring[(i + 1) % ring.length]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return (p) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
}

/** Clip a convex polygon (counter-clockwise) to {p : f(p) <= 0}, where f is affine. New corners are rounded once. */
function clipAffine(poly: readonly { x: number; y: number }[], f: (p: { x: number; y: number }) => number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const fp = f(p);
    const fq = f(q);
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const t = fp / (fp - fq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

function lift(ring: readonly { x: number; y: number }[], height: (p: { x: number; y: number }) => number): Pt3[] {
  return ring.map((p) => ({ ...pt(p.x, p.y), z: Math.round(height(p)) }));
}

export function compileRoof(doc: Doc, roof: Roof, eave: number, diagnostics: Diagnostic[]): RoofSolid {
  const plates = roofPlates(doc, roof);
  // Roof planes include eaves. The structural strip solver instead needs the covered face domain, at wall centrelines.
  // Only public model facts are read; a public centreline-roof helper could later avoid this second face walk.
  const covered = facesOf(doc, roof.storey).faces.filter((face) => roof.spaces.some((id) => {
    const space = doc.spaces[id];
    const at = space?.storey === roof.storey ? space.anchor : space?.span === roof.storey ? space.spanAnchor : undefined;
    return at !== undefined && inFace(face, at);
  }));
  const coverage = unionRings(covered.flatMap((f) => [f.outline, ...f.holes.map((h) => h.outline)]));
  const sources = [`roofs/${roof.id}`, ...roof.spaces.map((s) => `spaces/${s}`)];
  const { planes, gables } = planesOver(plates.map((p) => ({ outer: p.outer, holes: p.holes })), roof.form, roof.pitch, eave, `roofs/${roof.id}`, diagnostics);
  return { id: `roof/${roof.id}`, key: `roof/${roof.id}`, source: sources, roof: roof.id, storey: roof.storey, form: roof.form, pitch: roof.pitch, eave, overhang: roof.overhang, planes, coverage, gables };
}

/**
 * The planes over the outlines of a roof: each outline an outer ring (counter-clockwise) and its holes, in tenths of a millimetre; `form`, `pitch` (permille) and the height of the
 * eaves as the roof has them. The outline is the roof's own (the compiler hangs it over the walls); a reader that has an outline of its own (a comparison against another roof) can
 * ask for the planes over that.
 */
export function planesOver(plates: readonly { outer: readonly { x: number; y: number }[]; holes: readonly (readonly { x: number; y: number }[])[] }[], form: string, pitch: number, eave: number, at: string, diagnostics: Diagnostic[]): { planes: RoofPlane[]; gables: { a: Pt; b: Pt }[] } {
  const planes: RoofPlane[] = [];
  const gables: { a: Pt; b: Pt }[] = [];
  const slope = pitch / 1000;
  for (const plate of plates) {
    const outer = clean(plate.outer.map((p) => ({ x: p.x, y: p.y })));
    const holes = plate.holes.map((h) => clean(h.map((p) => ({ x: p.x, y: p.y }))));
    const level = (kind: "flat" | "unresolved"): RoofPlane => ({ kind, ring: outer.map((p) => ({ ...p, z: eave })), holes: holes.map((h) => h.map((p) => ({ ...p, z: eave }))) });
    if (form === "flat" || pitch === 0) {
      planes.push(level("flat"));
      continue;
    }
    if (outer.length < 3 || area2(outer) <= 0) {
      planes.push(level("unresolved"));
      diagnostics.push({ code: "roof.unresolved", at: at, detail: "its outline has no area" });
      continue;
    }
    const n = outer.length;
    const edgeLen = outer.map((p, i) => Math.hypot(outer[(i + 1) % n]!.x - p.x, outer[(i + 1) % n]!.y - p.y));
    if (form === "shed") {
      // One plane through the longest edge, rising away from it: over any outline, holes and all. Every other edge of the outline stands against the plane (a wall there rises to it).
      let i = 0;
      for (let k = 1; k < n; k++) if (edgeLen[k]! > edgeLen[i]!) i = k;
      const d = edgeDistance(outer, i);
      const up = (p: { x: number; y: number }) => eave + slope * d(p);
      planes.push({ kind: "slope", ring: lift(outer, up), holes: holes.map((h) => lift(h, up)) });
      for (let k = 0; k < n; k++) if (k !== i) gables.push({ a: outer[k]!, b: outer[(k + 1) % n]! });
      continue;
    }
    const convex = holes.length === 0 && isConvex(outer);
    const rectangle = convex && n === 4 && isRightAngled(outer);
    if (convex) {
      const dist = outer.map((_, i) => edgeDistance(outer, i));
      const rise = (i: number) => (p: { x: number; y: number }) => eave + slope * dist[i]!(p);
      const pieceOf = (owners: number[], i: number) => {
        let poly: { x: number; y: number }[] = outer;
        for (const j of owners) if (j !== i) poly = clipAffine(poly, (p) => dist[i]!(p) - dist[j]!(p));
        return poly;
      };
      if (form === "gable" && rectangle) {
        // The two long edges (the longer pair), the ridge between them; the short ends stay vertical.
        const longest = edgeLen[0]! + edgeLen[2]! >= edgeLen[1]! + edgeLen[3]! ? [0, 2] : [1, 3];
        for (const i of longest) {
          const poly = pieceOf(longest, i);
          if (poly.length >= 3) planes.push({ kind: "slope", ring: lift(poly, rise(i)), holes: [] });
        }
        for (let k = 0; k < 4; k++) if (!longest.includes(k)) gables.push({ a: outer[k]!, b: outer[(k + 1) % 4]! });
      } else {
        const all = outer.map((_, i) => i);
        for (const i of all) {
          const poly = pieceOf(all, i);
          if (poly.length >= 3) planes.push({ kind: "slope", ring: lift(poly, rise(i)), holes: [] });
        }
        if (form === "gable") diagnostics.push({ code: "roof.form-changed", at: at, detail: "a gable over an outline that is not a rectangle is made as a hip" });
      }
      continue;
    }
    // Any other outline (an L, a T, a courtyard): the straight skeleton gives its planes, hips and valleys.
    const sk = straightSkeleton([outer, ...holes]);
    if (!sk) {
      planes.push(level("unresolved"));
      diagnostics.push({ code: "roof.unresolved", at: at, detail: "the planes over its outline could not be worked out" });
      continue;
    }
    for (const f of sk.faces) {
      const ring = f.ring.map((id) => ({ x: sk.nodes[id]!.x, y: sk.nodes[id]!.y, z: eave + slope * sk.nodes[id]!.t }));
      const cleaned = clean(ring.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })));
      if (cleaned.length < 3) continue;
      planes.push({ kind: "slope", ring: ring.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) })), holes: [] });
    }
    if (form === "gable") diagnostics.push({ code: "roof.form-changed", at: at, detail: "a gable over an outline that is not a rectangle is made as a hip" });
  }
  // Rings start at a fixed corner and planes are ordered, so a compile is always the same bytes.
  const ordered = planes
    .map((pl) => ({ ...pl, ring: startAt3(pl.ring), holes: pl.holes.map(startAt3) }))
    .sort((a, b) => a.ring[0]!.x - b.ring[0]!.x || a.ring[0]!.y - b.ring[0]!.y || a.ring[0]!.z - b.ring[0]!.z || a.ring.length - b.ring.length);
  return { planes: ordered, gables };
}

function startAt3(ring: Pt3[]): Pt3[] {
  const flat = startAtLeast(ring.map((p) => ({ x: p.x, y: p.y })));
  const first = flat[0]!;
  const at = ring.findIndex((p) => same(p, first));
  return [...ring.slice(at), ...ring.slice(0, at)];
}

function isRightAngled(r: Ring): boolean {
  for (let i = 0; i < 4; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % 4]!;
    const c = r[(i + 2) % 4]!;
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (Math.abs(dot) > 1e-6 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y) + 1e3) return false;
  }
  return true;
}

export type { Pt };

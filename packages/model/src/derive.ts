/**
 * What follows from the spaces, found from them every time and never stored: the roof over a storey and the floor of a storey.
 *
 * Both are the union of some faces. A union is found exactly, on the graph: every face is walked round with itself on its left, so
 * where two faces meet along a wall each walks it once, in opposite directions, and the two cancel. What is left is the boundary of
 * the union: rings with the region on the left, counter-clockwise round the outside and clockwise round a hole.
 */
import { facesFor, inFace, offsetCycle, thicknessOf, type Face } from "./faces";
import { area2, locate, type P } from "./geometry";
import type { Doc, NodeId, Roof, Space, StoreyId, WallId } from "./schema/shapes";

export interface Plate {
  outer: P[];
  /** Clockwise. */
  holes: P[][];
}

interface DirectedEdge {
  from: NodeId;
  to: NodeId;
  wall: WallId;
}

/** The space standing in a face: by its anchor on its own storey, or, for a void, by its span anchor on the storey above. */
export function spaceOfFace(doc: Doc, face: Face): { space: Space; upper: boolean } | undefined {
  for (const s of Object.values(doc.spaces).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (s.storey === face.storey && inFace(face, s.anchor)) return { space: s, upper: false };
    if (s.span === face.storey && s.spanAnchor && inFace(face, s.spanAnchor)) return { space: s, upper: true };
  }
  return undefined;
}

/** The rings bounding the union of some faces of one storey: node sequences with the wall each step runs along. */
function boundaryRings(faces: readonly Face[]): { nodes: NodeId[]; edges: WallId[] }[] {
  const live = new Map<string, DirectedEdge>();
  const add = (nodes: NodeId[], edges: WallId[]) => {
    nodes.forEach((from, i) => {
      const to = nodes[(i + 1) % nodes.length]!;
      const wall = edges[i]!;
      const back = `${to}>${from}>${wall}`;
      if (live.has(back)) live.delete(back);
      else live.set(`${from}>${to}>${wall}`, { from, to, wall });
    });
  };
  for (const f of faces) {
    add(f.cycle.nodes, f.cycle.edges);
    for (const h of f.holes) add(h.cycle.nodes, h.cycle.edges);
  }
  const out = new Map<NodeId, DirectedEdge[]>();
  for (const k of [...live.keys()].sort()) {
    const e = live.get(k)!;
    out.set(e.from, [...(out.get(e.from) ?? []), e]);
  }
  const used = new Set<DirectedEdge>();
  const rings: { nodes: NodeId[]; edges: WallId[] }[] = [];
  for (const k of [...live.keys()].sort()) {
    const start = live.get(k)!;
    if (used.has(start)) continue;
    const nodes: NodeId[] = [];
    const edges: WallId[] = [];
    let e: DirectedEdge | undefined = start;
    while (e && !used.has(e)) {
      used.add(e);
      nodes.push(e.from);
      edges.push(e.wall);
      e = out.get(e.to)?.find((x) => !used.has(x));
    }
    if (nodes.length >= 3) rings.push({ nodes, edges });
  }
  return rings;
}

/** Group rings into plates: each clockwise ring is a hole of the smallest counter-clockwise ring that contains it. */
function plates(doc: Doc, rings: { points: P[]; shifted: P[] }[]): Plate[] {
  const outers = rings.filter((r) => area2(r.points) > 0);
  const holes = rings.filter((r) => area2(r.points) < 0);
  const result = outers.map((o) => ({ ring: o, holes: [] as P[][] }));
  for (const h of holes) {
    let best: (typeof result)[number] | undefined;
    for (const o of result) if (locate(h.points[0]!, o.ring.points) === "inside" && (!best || area2(o.ring.points) < area2(best.ring.points))) best = o;
    best?.holes.push(h.shifted);
  }
  void doc;
  return result.map((r) => ({ outer: r.ring.shifted, holes: r.holes }));
}

/** Union of faces as plates, each edge moved to its right by `out(wall)` (negative: to its left). Zero gives the centreline plates. */
function union(doc: Doc, faces: readonly Face[], out: (wall: WallId) => number): Plate[] {
  const rings = boundaryRings(faces).map((r) => {
    const points = r.nodes.map((n) => doc.nodes[n]!.at);
    // A ring too small for what is asked of it keeps its own line.
    const shifted = out(r.edges[0]!) === 0 && r.edges.every((w) => out(w) === 0) ? points : (offsetCycle(points, r.edges.map((w) => -out(w))) ?? points);
    return { points, shifted };
  });
  return plates(doc, rings).sort((a, b) => (a.outer[0]!.x - b.outer[0]!.x) || (a.outer[0]!.y - b.outer[0]!.y));
}

/**
 * A roof covers the spaces it names: the union of their faces on its storey, so a space left out (a courtyard, a terrace) is a hole or a notch in it. A void is named
 * by the roof of the storey it stands up into. The edge hangs over by the overhang and half the wall under it.
 */
export function roofPlates(doc: Doc, roof: Roof): Plate[] {
  const faces = facesFor(doc, roof.storey).faces;
  const covered = new Set<Face>();
  for (const id of roof.spaces) {
    const s = doc.spaces[id];
    if (!s) continue;
    // A space stands in a face of its own storey by its anchor, and a void in one of the storey above by its span anchor.
    const at = s.storey === roof.storey ? s.anchor : s.span === roof.storey ? s.spanAnchor : undefined;
    const face = at && faces.find((f) => inFace(f, at));
    if (face) covered.add(face);
  }
  return union(doc, [...covered], (w) => thicknessOf(doc, w) / 2 + roof.overhang);
}

/**
 * The floor of a storey: every face, except the footprint of a void rising from below, where there is no floor. (A courtyard has its ground, and a terrace
 * its deck.) Centreline plates; the thickness of the slab belongs to the assemblies, which are not here yet.
 */
export function floorPlates(doc: Doc, storey: StoreyId): Plate[] {
  const floored = facesFor(doc, storey).faces.filter((f) => !spaceOfFace(doc, f)?.upper);
  return union(doc, floored, () => 0);
}

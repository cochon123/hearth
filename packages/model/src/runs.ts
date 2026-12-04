/**
 * Wall runs: a wall as a person sees it and as today's shape holds it, one straight wall from one end to the other, however many corners stand on it.
 *
 * The model splits a wall at every corner a T meets it (the graph needs a corner there). That is the model's business; a person, today's engine and the rules written for it see one wall.
 * A run is found, never stored: at each corner, two walls that run straight through it (the corner within `identity.collinearHeal` of the line between their far ends, the same type, the
 * same role and height, the same finish) are one run, and so on along the chain. A corner where three walls meet joins the two that run through it and leaves the third alone; a crossing joins
 * each straight pair. This is the same test `node.remove` uses to heal a corner, so a run is exactly what healing every such corner would make.
 *
 * Two things keep a run honest (the review of PR #112 found both): a run does not cross from the outside to the inside (a wall that is outside along one piece and inside along the next is two
 * walls to today's shape: whether a door in it is an entrance depends on it), and a run is straight as a whole (every corner within `identity.collinearHeal` of the line between the run's two
 * ends, not only of the line between its two neighbours: fifty pieces each bending by half a millimetre are not one straight wall). A chain that fails is cut at the corner that is furthest
 * from the line, and each part is looked at again.
 *
 * Everything that wants a whole wall (the adapter, the span rule, the compiler's labels) reads runs; nothing is changed in the document.
 */
import { spaceOfFace } from "./derive";
import { facesOf } from "./faces";
import { cross, dist, projectOnSegment, type P } from "./geometry";
import type { Doc, NodeId, StoreyId, Wall, WallId } from "./schema/shapes";
import { IDENTITY } from "./tolerances";

export interface RunPiece {
  id: WallId;
  /** How far along the run (tenths of a millimetre) the piece starts, and its length. */
  from: number;
  length: number;
  /** True when the piece is drawn the other way round to the run. */
  reversed: boolean;
}

export interface WallRun {
  /** The id of the piece with the lowest id: the id the whole wall had before the model cut it (a cut leaves the old id on the first piece). */
  id: WallId;
  storey: StoreyId;
  pieces: RunPiece[];
  a: NodeId;
  b: NodeId;
  length: number;
}

export interface Runs {
  runs: Map<WallId, WallRun>;
  /** Each wall to its run. */
  of: Map<WallId, WallRun>;
}

const sameKind = (x: Wall, y: Wall, support: boolean): boolean =>
  x.storey === y.storey && x.type === y.type && x.height === y.height && JSON.stringify(x.role) === JSON.stringify(y.role) && (support || JSON.stringify(x.finishes ?? null) === JSON.stringify(y.finishes ?? null));

/** Do two walls meeting at `node` run straight through it? The deviation (tenths) of the corner from the line between their far ends, or null. */
function through(doc: Doc, node: NodeId, x: Wall, y: Wall): number | null {
  const far = (w: Wall): NodeId => (w.a === node ? w.b : w.a);
  const n = doc.nodes[node]?.at;
  const p = doc.nodes[far(x)]?.at;
  const q = doc.nodes[far(y)]?.at;
  if (!n || !p || !q) return null;
  const span = dist(p, q);
  if (span === 0) return null;
  const off = Math.abs(cross(p, q, n)) / span;
  const { along } = projectOnSegment(n, p, q);
  if (off > IDENTITY.collinearHeal || along <= 0 || along >= span) return null;
  return off;
}

/** The walls of the outside: a wall with nothing enclosed on one side, and the walls round a space open to the sky (a courtyard). Found each time. */
export function exteriorWalls(doc: Doc): Set<string> {
  const out = new Set<string>();
  for (const s of Object.keys(doc.storeys)) {
    const sf = facesOf(doc, s as StoreyId);
    for (const w of sf.exterior) out.add(w);
    for (const f of sf.faces) if (spaceOfFace(doc, f)?.space.intent === "open-to-sky") for (const w of f.walls) out.add(w);
  }
  return out;
}

/** Support runs ignore decorative finishes and whether a segment faces outside; neither interrupts a continuous backing wall. */
export function wallRuns(doc: Doc, purpose: "shape" | "support" = "shape"): Runs {
  const support = purpose === "support";
  const outside = support ? new Set<string>() : exteriorWalls(doc);
  const walls = Object.values(doc.walls).filter((w) => w.role.kind !== "soft").sort((a, b) => (a.id < b.id ? -1 : 1));
  const incident = new Map<NodeId, Wall[]>();
  for (const w of walls) for (const n of [w.a, w.b]) incident.set(n, [...(incident.get(n) ?? []), w]);
  // partner[wall][node] = the wall it runs on into at that corner
  const partner = new Map<WallId, Map<NodeId, Wall>>();
  const link = (node: NodeId, x: Wall, y: Wall): void => {
    partner.set(x.id, (partner.get(x.id) ?? new Map()).set(node, y));
    partner.set(y.id, (partner.get(y.id) ?? new Map()).set(node, x));
  };
  for (const [node, here] of [...incident].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (here.length < 2) continue;
    const pairs: { x: Wall; y: Wall; off: number }[] = [];
    for (let i = 0; i < here.length; i++) {
      for (let j = i + 1; j < here.length; j++) {
        const x = here[i]!;
        const y = here[j]!;
        if (!sameKind(x, y, support) || (!support && outside.has(x.id) !== outside.has(y.id))) continue;
        // finishes are on the left and right of a wall: two walls with finishes drawn against each other are not one wall
        if (!support && (x.finishes || y.finishes) && (x.b === node) !== (y.a === node)) continue;
        const off = through(doc, node, x, y);
        if (off !== null) pairs.push({ x, y, off });
      }
    }
    pairs.sort((p, q) => p.off - q.off || (p.x.id < q.x.id ? -1 : p.x.id > q.x.id ? 1 : p.y.id < q.y.id ? -1 : 1));
    const used = new Set<WallId>();
    for (const { x, y } of pairs) {
      if (used.has(x.id) || used.has(y.id)) continue;
      used.add(x.id);
      used.add(y.id);
      link(node, x, y);
    }
  }

  // A chain is straight as a whole: every corner within the slack of the line between its two ends. Cut at the corner furthest from that line, and look at each part again.
  const chainsOf = (): { wall: Wall; enter: NodeId }[][] => {
    const done = new Set<WallId>();
    const out: { wall: Wall; enter: NodeId }[][] = [];
    const walkFrom = (start: Wall, from: NodeId): { wall: Wall; enter: NodeId }[] => {
      const chain: { wall: Wall; enter: NodeId }[] = [];
      let wall = start;
      let enter = from;
      for (;;) {
        chain.push({ wall, enter });
        done.add(wall.id);
        const exit = wall.a === enter ? wall.b : wall.a;
        const next = partner.get(wall.id)?.get(exit);
        if (!next || done.has(next.id)) break;
        wall = next;
        enter = exit;
      }
      return chain;
    };
    for (const w of walls) {
      if (done.has(w.id)) continue;
      for (const end of [w.a, w.b]) {
        if (partner.get(w.id)?.has(end)) continue;
        out.push(walkFrom(w, end));
        break;
      }
    }
    for (const w of walls) if (!done.has(w.id)) out.push(walkFrom(w, w.a));
    return out;
  };
  const unlink = (node: NodeId, x: Wall, y: Wall): void => {
    partner.get(x.id)?.delete(node);
    partner.get(y.id)?.delete(node);
  };
  for (let round = 0; round < 1000; round++) {
    let cut = false;
    for (const chain of chainsOf()) {
      if (chain.length < 2) continue;
      const first = chain[0]!;
      const last = chain[chain.length - 1]!;
      const start = doc.nodes[first.enter]!.at;
      const end = doc.nodes[last.wall.a === last.enter ? last.wall.b : last.wall.a]!.at;
      const span = dist(start, end);
      let worst = { at: -1, off: 0 };
      for (let i = 0; i + 1 < chain.length; i++) {
        const w = chain[i]!.wall;
        const corner = w.a === chain[i]!.enter ? w.b : w.a;
        const p = doc.nodes[corner]!.at;
        const off = span === 0 ? Infinity : Math.abs(cross(start, end, p)) / span;
        if (off > worst.off) worst = { at: i, off };
      }
      if (worst.off > IDENTITY.collinearHeal && worst.at >= 0) {
        const x = chain[worst.at]!;
        const corner = x.wall.a === x.enter ? x.wall.b : x.wall.a;
        unlink(corner, x.wall, chain[worst.at + 1]!.wall);
        cut = true;
        break;
      }
    }
    if (!cut) break;
  }

  const runs = new Map<WallId, WallRun>();
  const of = new Map<WallId, WallRun>();
  const seen = new Set<WallId>();
  const point = (n: NodeId): P => doc.nodes[n]!.at;
  const walk = (start: Wall, from: NodeId): { wall: Wall; enter: NodeId }[] => {
    // from `from` (an unpaired end of `start`) along the chain to its other end
    const chain: { wall: Wall; enter: NodeId }[] = [];
    let wall = start;
    let enter = from;
    for (;;) {
      chain.push({ wall, enter });
      seen.add(wall.id);
      const exit = wall.a === enter ? wall.b : wall.a;
      const next = partner.get(wall.id)?.get(exit);
      if (!next || seen.has(next.id)) break;
      wall = next;
      enter = exit;
    }
    return chain;
  };
  const build = (chain: { wall: Wall; enter: NodeId }[]): WallRun => {
    // orient so that the piece with the lowest id (the first piece of the wall as it was drawn) runs the way it is drawn
    const lowest = chain.reduce((m, c) => (c.wall.id < m.wall.id ? c : m), chain[0]!);
    let ordered = chain;
    if (lowest.wall.a !== lowest.enter) {
      ordered = [...chain].reverse().map((c) => ({ wall: c.wall, enter: c.wall.a === c.enter ? c.wall.b : c.wall.a }));
    }
    let at = 0;
    const pieces: RunPiece[] = ordered.map(({ wall, enter }) => {
      const length = dist(point(wall.a), point(wall.b));
      const piece: RunPiece = { id: wall.id, from: at, length, reversed: wall.a !== enter };
      at += length;
      return piece;
    });
    const first = ordered[0]!;
    const last = ordered[ordered.length - 1]!;
    return { id: lowest.wall.id, storey: first.wall.storey, pieces, a: first.enter, b: last.wall.a === last.enter ? last.wall.b : last.wall.a, length: at };
  };
  const add = (run: WallRun): void => {
    runs.set(run.id, run);
    for (const p of run.pieces) of.set(p.id, run);
  };
  // chains that start at a free end first, then whatever is left (a closed loop of collinear walls cannot be, but a cycle must not hang)
  for (const w of walls) {
    if (seen.has(w.id)) continue;
    for (const end of [w.a, w.b]) {
      if (partner.get(w.id)?.has(end)) continue;
      // `end` is free: the chain starts here
      add(build(walk(w, end)));
      break;
    }
  }
  for (const w of walls) if (!seen.has(w.id)) add(build(walk(w, w.a)));
  return { runs, of };
}

/** Where along its run a piece's own coordinate lies (tenths from the run's start), for something measured along the piece (an opening's edge, a fitting's offset). */
export function alongRun(run: WallRun, piece: WallId, along: number): number {
  const p = run.pieces.find((x) => x.id === piece);
  if (!p) return along;
  return p.reversed ? p.from + (p.length - along) : p.from + along;
}

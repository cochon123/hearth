/**
 * The fuzzer. Separate from the seeded random walk in `random.test.ts` (which stays: it is the part that runs in every test run): this runs for as long as it is told
 * (`pnpm model:fuzz --seconds N`), over any number of starting houses, and tries every one of the operations with random arguments and with the arguments that break
 * things (zero, one tenth, the edge of the range, one past it, a corner 59 / 60 / 61 tenths of a millimetre from another, a name of exactly the longest length and one
 * longer, an id that is not an id, a thing that is not there, a thing of another kind).
 *
 * The invariants, checked after every step:
 *  - a valid edit is accepted (edits that are valid by construction: renaming a space, an opening moved to where it already is, a closed ring of walls in open ground);
 *  - an edit that is accepted gives a head that passes `checkEverything` and the shape of a document, and the incremental check gave the same answer as the full one;
 *  - an edit with a value the shape forbids is refused as malformed, never accepted, never thrown;
 *  - a refusal names its reasons, and nothing it was given is changed;
 *  - undo of an accepted edit gives back exactly the document before it, and redo exactly the document after it;
 *  - a retry of a transaction is idempotent; a history saved and loaded is the same history; replaying the entries gives the head.
 *
 * A step is a pure function of (start, walk seed, step number): a failure is reproduced by those three. Nothing here reads a clock except to know when to stop.
 */
import { checkEverything, sortReasons } from "./check";
import { applyTransaction, canonical, commit, load, redo, replay, save, undo, verifyChain, type History, type TransactionInput } from "./index";
import { digest } from "./hash";
import { MAX_COORD } from "./tolerances";
import { Doc as DocShape, type Doc } from "./schema/shapes";

// ---- Chance ------------------------------------------------------------------------------------------------------------

/** mulberry32: a small seeded generator. */
export class Rng {
  private a: number;
  constructor(seed: number) {
    this.a = seed >>> 0;
  }
  next(): number {
    this.a = (this.a + 0x6d2b79f5) >>> 0;
    let t = this.a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(lo: number, hi: number): number {
    return Math.round(lo + this.next() * (hi - lo));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)]!;
  }
}

// ---- What a step is told about the house ------------------------------------------------------------------------------

type Op = Record<string, unknown>;
type Kind = "datums" | "storeys" | "wallTypes" | "nodes" | "walls" | "openings" | "spaces" | "stairs" | "roofs" | "fixtures" | "stacks" | "runs" | "posts" | "beams" | "furnishings" | "fittings" | "lines" | "circuits" | "zones";
const KINDS: Kind[] = ["datums", "storeys", "wallTypes", "nodes", "walls", "openings", "spaces", "stairs", "roofs", "fixtures", "stacks", "runs", "posts", "beams", "furnishings", "fittings", "lines", "circuits", "zones"];

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

class World {
  /** Set when anything in the transaction is a value the shape forbids: the transaction must then be refused as malformed. */
  tainted = false;
  private made: Record<Kind, string[]> = Object.fromEntries(KINDS.map((k) => [k, [] as string[]])) as Record<Kind, string[]>;
  private counter = 0;
  readonly box: Box;
  constructor(
    readonly doc: Doc,
    readonly r: Rng,
    private readonly tag: string,
  ) {
    const nodes = Object.values(doc.nodes);
    this.box = nodes.length === 0 ? { x0: 0, y0: 0, x1: 90000, y1: 70000 } : { x0: Math.min(...nodes.map((n) => n.at.x)), y0: Math.min(...nodes.map((n) => n.at.y)), x1: Math.max(...nodes.map((n) => n.at.x)), y1: Math.max(...nodes.map((n) => n.at.y)) };
  }
  /** What exists, plus what this transaction has made so far. */
  pool(kind: Kind): string[] {
    return [...Object.keys(this.doc[kind]), ...this.made[kind]];
  }
  made_(kind: Kind, id: string): string {
    this.made[kind].push(id);
    return id;
  }
  freshId(kind: Kind): string {
    return `${this.tag}${kind[0]}${this.counter++}`;
  }
  taint(): void {
    this.tainted = true;
  }

  // Ids. Mostly a thing that is there; sometimes a thing that is not, a thing of another kind.
  ref(kind: Kind): string {
    const list = this.pool(kind);
    if (list.length > 0 && !this.r.chance(0.07)) return this.r.pick(list);
    if (this.r.chance(0.5)) return `nx${this.counter++}`;
    const other = this.pool(this.r.pick(KINDS));
    return other.length > 0 ? this.r.pick(other) : `nx${this.counter++}`;
  }
  /** An id for something being made: new, or (rarely) one that is in use, or (rarer) one that is not an id. */
  newId(kind: Kind): string {
    if (this.r.chance(0.02)) {
      this.taint();
      return this.r.pick(["", "UPPER", "1abc", "a b", "x".repeat(70), "é", "a/b"]);
    }
    const existing = this.pool(kind);
    if (existing.length > 0 && this.r.chance(0.04)) return this.r.pick(existing);
    return this.made_(kind, this.freshId(kind));
  }

  // Lengths.
  edgeLen(): number {
    const v = this.r.pick([0, 1, -1, 5, 10, 59, 60, 61, 100, 599, 600, 601, MAX_COORD, -MAX_COORD, MAX_COORD - 1, -MAX_COORD + 1, MAX_COORD + 1, -MAX_COORD - 1, 0.5, Number.NaN, 1e9]);
    if (!Number.isInteger(v) || Math.abs(v) > MAX_COORD) this.taint();
    return v;
  }
  len(lo: number, hi: number): number {
    return this.r.chance(0.1) ? this.edgeLen() : this.r.int(lo, hi);
  }
  point(): Op {
    const { x0, y0, x1, y1 } = this.box;
    const m = 20000;
    const kind = this.r.next();
    if (kind < 0.08) return { x: this.edgeLen(), y: this.edgeLen() };
    if (kind < 0.35 && Object.keys(this.doc.nodes).length > 0) {
      const n = this.doc.nodes[this.r.pick(Object.keys(this.doc.nodes))]!;
      const d = () => this.r.pick([0, 0, 3, -3, 59, -59, 61, -61, 300, -600, 5000, -20000]);
      return { x: clamp(n.at.x + d()), y: clamp(n.at.y + d()) };
    }
    return { x: clamp(this.r.int(x0 - m, x1 + m)), y: clamp(this.r.int(y0 - m, y1 + m)) };
  }
  /** A place on a wall of the house, for a corner that splits it. */
  onWall(): Op | null {
    const walls = Object.values(this.doc.walls);
    if (walls.length === 0) return null;
    const w = this.r.pick(walls);
    const a = this.doc.nodes[w.a];
    const b = this.doc.nodes[w.b];
    if (!a || !b) return null;
    const t = this.r.pick([0.5, 0.25, 0.75, this.r.next()]);
    return { x: Math.round(a.at.x + (b.at.x - a.at.x) * t), y: Math.round(a.at.y + (b.at.y - a.at.y) * t) };
  }
  str(max: number): string {
    const roll = this.r.next();
    if (roll < 0.03) {
      this.taint();
      return "x".repeat(max + 1);
    }
    if (roll < 0.1) return "";
    if (roll < 0.17) return "y".repeat(max);
    return this.r.pick(["Kitchen", "Küche ☃", "a", "  ", "Room 12", "日本語", "x\ny", "\"quoted\""]);
  }
}

const clamp = (n: number): number => Math.max(-MAX_COORD, Math.min(MAX_COORD, Math.round(n)));
const lengthOf = (doc: Doc, wall: string): number => {
  const w = doc.walls[wall];
  const a = w && doc.nodes[w.a];
  const b = w && doc.nodes[w.b];
  return a && b ? Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) : 0;
};

// ---- One generator for each operation ---------------------------------------------------------------------------------

function role(w: World): Op {
  const r = w.r;
  const kind = r.pick(["wall", "wall", "half", "counter", "soft", "outdoor-edge", "guard"]);
  return kind === "half" || kind === "counter" || kind === "guard" ? { kind, height: w.len(0, 30000) } : { kind };
}

function pointRef(w: World): Op {
  const r = w.r;
  const nodes = w.pool("nodes");
  const roll = r.next();
  if (roll < 0.5 && nodes.length > 0) return { node: r.pick(nodes) };
  if (roll < 0.58) return { node: w.ref("nodes") };
  if (roll < 0.66) {
    const on = w.onWall();
    if (on) return { at: on };
  }
  return r.chance(0.5) ? { at: w.point(), as: w.newId("nodes") } : { at: w.point() };
}

const GEN: Record<string, (w: World) => Op | null> = {
  "datum.add": (w) => ({ op: "datum.add", id: w.newId("datums"), name: w.str(1000), elevation: w.len(-30000, 100000) }),
  "datum.set": (w) => ({ op: "datum.set", id: w.ref("datums"), ...(w.r.chance(0.5) ? { name: w.str(80) } : {}), ...(w.r.chance(0.7) ? { elevation: w.len(-30000, 100000) } : {}) }),
  "storey.add": (w) => ({ op: "storey.add", id: w.newId("storeys"), name: w.str(1000), floor: w.ref("datums"), top: w.ref("datums") }),
  "storey.remove": (w) => ({ op: "storey.remove", id: w.ref("storeys") }),
  "wallType.add": (w) => ({ op: "wallType.add", id: w.newId("wallTypes"), name: w.str(1000), thickness: w.len(0, 4000) }),
  "wallType.set": (w) => ({ op: "wallType.set", id: w.ref("wallTypes"), ...(w.r.chance(0.4) ? { name: w.str(80) } : {}), ...(w.r.chance(0.8) ? { thickness: w.len(0, 4000) } : {}) }),
  "wall.add": (w) => ({
    op: "wall.add",
    id: w.newId("walls"),
    storey: w.ref("storeys"),
    a: pointRef(w),
    b: pointRef(w),
    type: w.ref("wallTypes"),
    ...(w.r.chance(0.3) ? { role: role(w) } : {}),
    ...(w.r.chance(0.15) ? { keepPieceAt: w.point() } : {}),
    ...(w.r.chance(0.1) ? { height: w.len(1000, 60000) } : {}),
  }),
  "wall.remove": (w) => ({ op: "wall.remove", id: w.ref("walls"), ...(w.r.chance(0.6) ? { withOpenings: w.r.chance(0.8) } : {}), ...(w.r.chance(0.2) ? { survivor: w.ref("spaces") } : {}) }),
  "wall.setHeight": (w) => ({ op: "wall.setHeight", id: w.ref("walls"), height: w.r.chance(0.3) ? null : w.len(1000, 60000) }),
  "wall.setType": (w) => ({ op: "wall.setType", id: w.ref("walls"), type: w.ref("wallTypes") }),
  "wall.setRole": (w) => ({ op: "wall.setRole", id: w.ref("walls"), role: role(w), ...(w.r.chance(0.2) ? { keepPieceAt: w.point() } : {}), ...(w.r.chance(0.2) ? { survivor: w.ref("spaces") } : {}) }),
  "node.move": (w) => {
    const id = w.ref("nodes");
    const n = w.doc.nodes[id];
    // Often a small move, and often one that keeps the corner's walls straight or turns them a few degrees.
    if (n && w.r.chance(0.6)) return { op: "node.move", id, to: { x: clamp(n.at.x + w.r.pick([0, 3, -59, 61, 300, -5000, 20000])), y: clamp(n.at.y + w.r.pick([0, 3, -59, 61, 300, -5000, 20000])) } };
    return { op: "node.move", id, to: w.point() };
  },
  "node.remove": (w) => ({ op: "node.remove", id: w.ref("nodes") }),
  "opening.add": (w) => {
    const r = w.r;
    const wall = w.ref("walls");
    const len = lengthOf(w.doc, wall) || 40000;
    const from = r.chance(0.7) ? r.int(0, Math.max(1, len - 3000)) : w.len(-1000, len + 1000);
    const to = r.chance(0.7) ? from + r.int(3000, 15000) : w.len(-1000, len + 1000);
    const kind = r.pick(["door", "window", "window"]);
    return {
      op: "opening.add",
      id: w.newId("openings"),
      wall,
      kind,
      style: r.pick(kind === "door" ? ["single", "double", "sliding", "opening"] : ["fixed", "casement", "single"]),
      from,
      to,
      sill: kind === "door" ? w.len(0, 0) : w.len(0, 12000),
      head: kind === "door" ? w.len(18000, 25000) : w.len(12000, 24000),
      ...(r.chance(0.5) ? { swing: r.pick(["left", "right"]) } : {}),
      ...(r.chance(0.25) ? { lintel: { material: r.pick(["timber", "lvl", "steel", "concrete"]), depth: w.len(0, 22000), bearing: w.len(0, 22000) } } : {}),
    };
  },
  "opening.setLintel": (w) => ({ op: "opening.setLintel", id: w.ref("openings"), lintel: w.r.chance(0.25) ? null : { material: w.r.pick(["timber", "lvl", "steel", "concrete", "straw"]), depth: w.len(0, 22000), bearing: w.len(0, 22000) } }),
  "opening.move": (w) => {
    const id = w.ref("openings");
    const o = w.doc.openings[id];
    if (o && w.r.chance(0.7)) {
      const d = w.r.pick([0, 1, -1, 10, -600, 3000, -3000, 100000]);
      return { op: "opening.move", id, from: clamp(o.from + d), to: clamp(o.to + d) };
    }
    return { op: "opening.move", id, from: w.len(-1000, 80000), to: w.len(-1000, 80000) };
  },
  "opening.remove": (w) => ({ op: "opening.remove", id: w.ref("openings") }),
  "space.set": (w) => {
    const r = w.r;
    // v1.2: a third of them name a space by where it stands (a point in some space of a storey, or anywhere at all).
    const sp = Object.values(w.doc.spaces);
    const by = r.chance(0.33) ? (sp.length > 0 && r.chance(0.7) ? { storey: r.pick(sp).storey, at: w.point() } : { storey: w.ref("storeys"), at: w.point() }) : null;
    const op: Op = by ? { op: "space.set", where: by as never } : { op: "space.set", id: w.ref("spaces") };
    if (r.chance(0.4)) op.name = w.str(80);
    if (r.chance(0.3)) op.use = r.pick(["living", "kitchen", "bedroom", "bathroom", "hall", "stair", "closet", "outdoor", "other", "unassigned", "elevator"]);
    if (r.chance(0.3)) op.intent = r.pick(["covered", "open-to-sky", "void"]);
    if (r.chance(0.2)) op.floorFinish = r.chance(0.3) ? null : w.str(40);
    if (r.chance(0.25)) op.span = r.chance(0.3) ? null : w.ref("storeys");
    if (r.chance(0.25)) op.spanAt = r.chance(0.2) ? null : w.point();
    return op;
  },
  "stair.add": (w) => {
    const stairSpaces = Object.values(w.doc.spaces).filter((s) => s.use === "stair").map((s) => s.id);
    const space = () => (stairSpaces.length > 0 && w.r.chance(0.6) ? w.r.pick(stairSpaces) : w.ref("spaces"));
    return { op: "stair.add", id: w.newId("stairs"), lower: w.ref("datums"), upper: w.ref("datums"), lowerSpace: space(), upperSpace: space() };
  },
  "stair.remove": (w) => ({ op: "stair.remove", id: w.ref("stairs") }),
  "roof.set": (w) => {
    const r = w.r;
    const storey = w.ref("storeys");
    const here = Object.values(w.doc.spaces).filter((s) => s.storey === storey).map((s) => s.id);
    const listed = r.chance(0.5) ? undefined : here.length > 0 && r.chance(0.7) ? here.filter(() => r.chance(0.6)) : [w.ref("spaces")];
    // v1.2: sometimes a place stands in for a space.
    const spaces = listed && r.chance(0.25) ? [...listed, { storey, at: w.point() }] : listed;
    return {
      op: "roof.set",
      id: r.chance(0.5) && w.pool("roofs").length > 0 ? r.pick(w.pool("roofs")) : w.newId("roofs"),
      storey,
      form: r.pick(["gable", "hip", "shed", "flat"]),
      pitch: r.chance(0.04) ? (w.taint(), r.pick([-1, 10001, 0.5])) : r.pick([0, 1, 300, 500, 1000, 10000, r.int(0, 3000)]),
      overhang: w.len(0, 8000),
      ...(spaces ? { spaces } : {}),
    };
  },
  "roof.remove": (w) => ({ op: "roof.remove", id: w.ref("roofs") }),
  "fixture.add": (w) => ({
    op: "fixture.add",
    id: w.newId("fixtures"),
    storey: w.ref("storeys"),
    kind: w.r.pick(["toilet", "lavatory", "bathtub", "shower", "kitchen-sink", "dishwasher", "washing-machine", "floor-drain", "water-heater", "hose-bib"]),
    at: w.point(),
    ...(w.r.chance(0.4) ? { rotation: w.r.pick([0, 90, 180, 270, 45, 359, 360, -1]) } : {}),
    ...(w.r.chance(0.2) ? { traits: { fuel: w.r.pick(["electric", "gas", "coal"]), ...(w.r.chance(0.5) ? { venting: w.r.pick(["direct-vent", "atmospheric"]) } : {}) } } : {}),
  }),
  "fixture.set": (w) => {
    const op: Op = { op: "fixture.set", id: w.ref("fixtures") };
    if (w.r.chance(0.5)) op.kind = w.r.pick(["toilet", "lavatory", "shower", "water-heater", "weird"]);
    if (w.r.chance(0.6)) op.traits = w.r.chance(0.2) ? {} : { fuel: w.r.pick(["electric", "heat-pump", "gas", "coal"]) };
    return op;
  },
  "fixture.move": (w) => ({ op: "fixture.move", id: w.ref("fixtures"), at: w.point(), ...(w.r.chance(0.3) ? { rotation: w.r.pick([0, 90, 180, 270, 359, 360]) } : {}) }),
  "fixture.remove": (w) => ({ op: "fixture.remove", id: w.ref("fixtures") }),
  "stack.set": (w) => {
    const op: Op = { op: "stack.set", id: w.ref("stacks") };
    if (w.r.chance(0.6)) op.at = w.point();
    if (w.r.chance(0.5)) op.diameter = w.len(300, 3000);
    return op;
  },
  "stack.remove": (w) => ({ op: "stack.remove", id: w.ref("stacks") }),
  "stack.add": (w) => ({ op: "stack.add", id: w.newId("stacks"), at: w.point(), from: w.ref("datums"), to: w.ref("datums"), diameter: w.len(300, 2000) }),
  "run.add": (w) => {
    const r = w.r;
    const system = r.chance(0.85) ? r.pick(["drain", "vent", "supply-cold", "supply-hot"]) : r.pick(["weird", "drain"]);
    const portName = { drain: "drain", vent: "vent", "supply-cold": "cold", "supply-hot": "hot" }[system as "drain"] ?? "x";
    const end = (): Op => {
      const roll = r.next();
      if (roll < 0.5) return { fixture: w.ref("fixtures"), port: r.chance(0.85) ? portName : r.pick(["drain", "cold", "hot", "vent", "x"]) };
      if (roll < 0.65) return { stack: w.ref("stacks"), storey: w.ref("storeys") };
      if (roll < 0.8) return { run: w.ref("runs") };
      return { open: true };
    };
    const path: Op[] = Array.from({ length: r.chance(0.02) ? 65 : r.int(0, 4) }, () => w.point());
    if (path.length > 64) w.taint();
    const material = r.pick(["PVC", "ABS", "PEX", "copper", "x"]);
    return {
      op: "run.add",
      id: w.newId("runs"),
      from: end(),
      to: end(),
      path,
      drop: w.len(-2000, 2000),
      diameter: w.len(300, 2000),
      system,
      ...(r.chance(0.5) ? { material } : {}),
      ...(r.chance(0.4) ? { elevation: w.len(0, 30000) } : {}),
      ...(r.chance(0.3) ? { storey: w.ref("storeys") } : {}),
    };
  },
  "run.remove": (w) => ({ op: "run.remove", id: w.ref("runs") }),
  "post.add": (w) => ({
    op: "post.add",
    id: w.newId("posts"),
    storey: w.ref("storeys"),
    at: w.point(),
    size: w.len(800, 3000),
    material: w.r.pick(["timber", "steel", "stone"]),
    ...(w.r.chance(0.15) ? { to: w.ref("datums") } : {}),
  }),
  "post.set": (w) => {
    const op: Op = { op: "post.set", id: w.ref("posts") };
    if (w.r.chance(0.5)) op.at = w.point();
    if (w.r.chance(0.4)) op.size = w.len(800, 3000);
    if (w.r.chance(0.2)) op.material = w.r.pick(["timber", "steel"]);
    if (w.r.chance(0.15)) op.to = w.ref("datums");
    return op;
  },
  "post.remove": (w) => ({ op: "post.remove", id: w.ref("posts") }),
  "beam.add": (w) => ({
    op: "beam.add",
    id: w.newId("beams"),
    storey: w.ref("storeys"),
    a: w.point(),
    b: w.point(),
    width: w.len(380, 3000),
    depth: w.len(1400, 6000),
    material: w.r.pick(["timber", "steel", "lvl", "glass"]),
    supports: supportsFor(w),
  }),
  "beam.set": (w) => {
    const op: Op = { op: "beam.set", id: w.ref("beams") };
    if (w.r.chance(0.4)) op.a = w.point();
    if (w.r.chance(0.4)) op.b = w.point();
    if (w.r.chance(0.3)) op.width = w.len(380, 3000);
    if (w.r.chance(0.3)) op.depth = w.len(1400, 6000);
    if (w.r.chance(0.2)) op.material = w.r.pick(["timber", "steel", "lvl"]);
    if (w.r.chance(0.3)) op.supports = supportsFor(w);
    return op;
  },
  "beam.remove": (w) => ({ op: "beam.remove", id: w.ref("beams") }),
  "finish.set": (w) => {
    const r = w.r;
    const surface = r.pick(SURFACES);
    const color = r.chance(0.4) ? r.pick(["#aabbcc", "#000000", "blue", "#AABBCC"]) : undefined;
    const rotation = r.chance(0.2) ? r.pick([0, 45, 90, 359, 360, -1]) : undefined;
    const upTo = r.chance(0.3) ? w.len(-100, 25000) : undefined;
    if (surface === "nowhere" || (color !== undefined && !/^#[0-9a-f]{6}$/.test(color)) || (rotation !== undefined && (rotation < 0 || rotation > 359))) w.taint();
    return { op: "finish.set", on: finishHost(w), surface, material: r.pick(["paint-matte", "wood-oak", "tile-ceramic", "brick", "weird"]), ...(color !== undefined ? { color } : {}), ...(upTo !== undefined ? { upTo } : {}), ...(rotation !== undefined ? { rotation } : {}) };
  },
  "finish.clear": (w) => ({ op: "finish.clear", on: finishHost(w), ...(w.r.chance(0.6) ? { surface: w.r.pick(SURFACES) } : {}) }),
  "furnishing.add": (w) => ({
    op: "furnishing.add",
    id: w.newId("furnishings"),
    storey: w.ref("storeys"),
    kind: w.r.pick(FURNISH_IDS),
    at: w.point(),
    ...(w.r.chance(0.5) ? { rotation: w.r.pick([0, 90, 180, 270, 45, 359]) } : {}),
    width: w.len(300, 20000),
    depth: w.len(300, 20000),
    height: w.len(100, 25000),
    ...(w.r.chance(0.3) ? { elevation: w.len(0, 20000) } : {}),
  }),
  "furnishing.set": (w) => {
    const op: Op = { op: "furnishing.set", id: w.ref("furnishings") };
    if (w.r.chance(0.5)) op.at = w.point();
    if (w.r.chance(0.3)) op.rotation = w.r.pick([0, 90, 180, 270, 359]);
    if (w.r.chance(0.3)) op.width = w.len(300, 20000);
    if (w.r.chance(0.2)) op.kind = w.r.pick(FURNISH_IDS);
    if (w.r.chance(0.2)) op.elevation = w.len(0, 20000);
    return op;
  },
  "furnishing.remove": (w) => ({ op: "furnishing.remove", id: w.ref("furnishings") }),
  // v1.6: services, the rest.
  "fitting.add": (w) => {
    const r = w.r;
    const system = r.pick(["electrical", "hvac"]);
    const fittings = w.pool("fittings");
    return {
      op: "fitting.add",
      id: w.newId("fittings"),
      storey: w.ref("storeys"),
      system,
      kind: r.pick(system === "electrical" ? ["panel", "receptacle", "switch", "ceiling-light", "weird"] : ["air-handler", "supply-floor", "thermostat", "weird"]),
      at: w.point(),
      ...(r.chance(0.5) ? { rotation: r.pick([0, 90, 180, 270, 45, 359, 360]) } : {}),
      ...(r.chance(0.5) ? { elevation: w.len(0, 25000) } : {}),
      ...(r.chance(0.4) ? { width: w.len(0, 8000), depth: w.len(0, 8000) } : {}),
      ...(r.chance(0.5) ? { numbers: { watts: r.int(0, 2000), cfm: r.int(0, 400) } } : {}),
      ...(r.chance(0.2) ? { label: w.str(80) } : {}),
      ...(r.chance(0.2) ? { circuit: w.ref("circuits") } : {}),
      ...(r.chance(0.15) && fittings.length > 0 ? { controls: [r.pick(fittings)] } : {}),
      ...(r.chance(0.1) ? { zone: w.ref("zones") } : {}),
      ...(r.chance(0.2) ? { host: w.ref("walls") } : {}),
    };
  },
  "fitting.set": (w) => {
    const r = w.r;
    const op: Op = { op: "fitting.set", id: w.ref("fittings") };
    if (r.chance(0.5)) op.at = w.point();
    if (r.chance(0.3)) op.rotation = r.pick([0, 90, 180, 270, 359]);
    if (r.chance(0.3)) op.elevation = w.len(0, 25000);
    if (r.chance(0.2)) op.numbers = { watts: r.int(0, 2000) };
    if (r.chance(0.2)) op.circuit = r.chance(0.4) ? null : w.ref("circuits");
    if (r.chance(0.1)) op.label = r.chance(0.5) ? null : w.str(80);
    if (r.chance(0.1)) op.zone = r.chance(0.5) ? null : w.ref("zones");
    return op;
  },
  "fitting.remove": (w) => ({ op: "fitting.remove", id: w.ref("fittings") }),
  "line.add": (w) => {
    const r = w.r;
    const system = r.pick(["electrical", "hvac"]);
    const n = r.chance(0.03) ? 1 : r.int(2, 5);
    if (n === 1) w.taint();
    return {
      op: "line.add",
      id: w.newId("lines"),
      storey: w.ref("storeys"),
      system,
      kind: r.pick(system === "electrical" ? ["nm-b-14-2", "weird"] : ["supply-trunk", "return", "weird"]),
      path: Array.from({ length: n }, () => w.point()),
      ...(r.chance(0.5) ? { elevation: w.len(0, 30000) } : {}),
      width: w.len(300, 6000),
      ...(r.chance(0.4) ? { height: w.len(0, 6000) } : {}),
      material: r.pick(["sheet-metal", "flex", "copper"]),
      ...(r.chance(0.3) ? { from: r.chance(0.7) ? { fitting: w.ref("fittings") } : { line: w.ref("lines") } } : {}),
      ...(r.chance(0.3) ? { to: { fitting: w.ref("fittings") } } : {}),
      ...(r.chance(0.2) ? { circuit: w.ref("circuits") } : {}),
    };
  },
  "line.remove": (w) => ({ op: "line.remove", id: w.ref("lines") }),
  "circuit.set": (w) => {
    const r = w.r;
    const existing = w.pool("circuits");
    const panels = Object.values(w.doc.fittings).filter((f) => f.kind === "panel").map((f) => f.id);
    return {
      op: "circuit.set",
      id: existing.length > 0 && r.chance(0.4) ? r.pick(existing) : w.newId("circuits"),
      panel: panels.length > 0 && r.chance(0.7) ? r.pick(panels) : w.ref("fittings"),
      amps: r.pick([15, 20, 30, 50]),
      poles: r.pick([1, 2]),
      gauge: r.pick([14, 12, 10]),
      protection: r.pick(["none", "gfci", "afci", "dual"]),
      label: w.str(80),
      slot: r.int(0, 40),
    };
  },
  "circuit.remove": (w) => ({ op: "circuit.remove", id: w.ref("circuits") }),
  "zone.set": (w) => {
    const r = w.r;
    const existing = w.pool("zones");
    const spaces = w.pool("spaces");
    return {
      op: "zone.set",
      id: existing.length > 0 && r.chance(0.4) ? r.pick(existing) : w.newId("zones"),
      name: w.str(80),
      spaces: spaces.length > 0 && r.chance(0.9) ? [r.pick(spaces), r.pick(spaces)] : [w.ref("spaces")],
      ...(r.chance(0.3) ? { equipment: r.chance(0.2) ? null : w.ref("fittings") } : {}),
    };
  },
  "zone.remove": (w) => ({ op: "zone.remove", id: w.ref("zones") }),
  "name.set": (w) => {
    const of = w.r.pick(["walls", "openings", "fixtures", "stacks", "runs", "posts", "beams", "roofs", "furnishings", "lines"] as const);
    return { op: "name.set", of, id: w.r.chance(0.9) ? w.ref(of as never) : "nothing-here", name: w.r.chance(0.25) ? null : w.str(80) };
  },
  "house.set": (w) => {
    const r = w.r;
    const op: Op = { op: "house.set" };
    if (r.chance(0.5)) op.site = r.chance(0.2) ? null : { ...(r.chance(0.6) ? { setbacks: { front: w.len(0, 80000), side: w.len(0, 20000) } } : {}), ...(r.chance(0.5) ? { locality: w.str(120) } : {}), ...(r.chance(0.3) ? { soil: "clay" } : {}), ...(r.chance(0.4) ? { boundary: [w.point(), w.point(), w.point()] } : {}) };
    if (r.chance(0.3)) op.envelope = r.chance(0.2) ? null : { wall: { preset: "timber-frame", layers: [{ material: "osb", thickness: w.len(0, 3000) }] }, glazing: "double" };
    if (r.chance(0.3)) op.climate = r.pick(["cold", "mixed", null]);
    if (r.chance(0.2)) op.units = r.pick(["metric", "imperial", null]);
    if (r.chance(0.2)) op.location = r.chance(0.3) ? null : { country: "CA", region: w.str(80) };
    if (r.chance(0.2)) op.engineering = r.chance(0.3) ? null : { ...(r.chance(0.7) ? { engineer: w.str(120) } : {}), ...(r.chance(0.7) ? { confirmedOn: "2026-01-01" } : {}), ...(r.chance(0.5) ? { confirmedFor: w.str(80) } : {}) };
    if (r.chance(0.2)) op.approval = r.chance(0.3) ? null : { ...(r.chance(0.7) ? { reference: w.str(120) } : {}), ...(r.chance(0.5) ? { approvedFor: w.str(80) } : {}) };
    return op;
  },
};

const SURFACES = ["floor", "ceiling", "walls", "left", "right", "leaf", "frame", "covering", "body", "accent", "nowhere"];
const FURNISH_IDS = ["sofa-2", "bed-queen", "desk", "wardrobe", "dining-chair", "refrigerator", "bench", "weird"];

/** What a finish is put on: one of the six kinds of thing, now and then one that is not there. */
function finishHost(w: World): Op {
  const r = w.r;
  switch (r.int(0, 5)) {
    case 0: return { space: w.ref("spaces") };
    case 1: return { wall: w.ref("walls") };
    case 2: return { opening: w.ref("openings") };
    case 3: return { roof: w.ref("roofs") };
    case 4: return { fixture: w.ref("fixtures") };
    default: return { furnishing: w.ref("furnishings") };
  }
}

/** What a beam rests on: one to three walls, posts or beams (now and then none, or one named twice, or a thing that is not there). */
function supportsFor(w: World): Op[] {
  const r = w.r;
  const n = r.chance(0.03) ? 0 : r.int(1, 3);
  const out: Op[] = [];
  for (let i = 0; i < n; i++) {
    const kind = r.pick(["walls", "walls", "posts", "beams"] as const);
    out.push(kind === "walls" ? { wall: w.ref("walls") } : kind === "posts" ? { post: w.ref("posts") } : { beam: w.ref("beams") });
  }
  if (out.length > 0 && r.chance(0.05)) out.push(out[0]!);
  if (out.length === 0) w.taint();
  return out;
}

/** The operation names the fuzzer has a generator for: a test holds this to the schema's own list, so an operation added later cannot be left out of the fuzzer. */
export const FUZZED_OPS = Object.keys(GEN).sort();

// ---- Scenarios: several operations that go together -------------------------------------------------------------------

/** A closed ring of four walls somewhere, of any size. */
function ring(w: World, storey: string, x0: number, y0: number, x1: number, y1: number, tag: string, type?: string, rolePart?: Op): Op[] {
  const corners = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  const ids = corners.map((_, i) => `${tag}n${i}`);
  const t = type ?? w.pool("wallTypes")[0] ?? "wt_int";
  return corners.map((c, i) => ({
    op: "wall.add",
    id: `${tag}w${i}`,
    storey,
    a: i === 0 ? { at: c, as: ids[0] } : { node: ids[i] },
    b: i === 3 ? { node: ids[0] } : { at: corners[i + 1]!, as: ids[i + 1] },
    type: t,
    ...(rolePart ? { role: rolePart } : {}),
  }));
}

function scenario(w: World): Op[] | null {
  const r = w.r;
  const walls = Object.values(w.doc.walls);
  const storeys = Object.keys(w.doc.storeys);
  switch (r.int(0, 7)) {
    // A ring where there is room for one: a courtyard, or a closet.
    case 0: {
      if (storeys.length === 0) return null;
      const { x0, y0, x1, y1 } = w.box;
      const ax = r.int(x0, Math.max(x0, x1 - 10000));
      const ay = r.int(y0, Math.max(y0, y1 - 10000));
      return ring(w, r.pick(storeys), ax, ay, ax + r.int(5000, 35000), ay + r.int(5000, 35000), `${w.freshId("walls")}r`);
    }
    // A wall straight across two walls: a room cut in two, if both walls are the room's, and a wall at any angle.
    case 1:
    case 2: {
      if (walls.length < 2) return null;
      const w1 = r.pick(walls);
      const same = walls.filter((x) => x.storey === w1.storey && x.id !== w1.id);
      if (same.length === 0) return null;
      const w2 = r.pick(same);
      const place = (id: string): Op | null => {
        const wall = w.doc.walls[id]!;
        const a = w.doc.nodes[wall.a];
        const b = w.doc.nodes[wall.b];
        if (!a || !b) return null;
        const t = r.pick([0.5, 0.3, 0.7, r.next()]);
        return { x: Math.round(a.at.x + (b.at.x - a.at.x) * t), y: Math.round(a.at.y + (b.at.y - a.at.y) * t) };
      };
      const p1 = place(w1.id);
      const p2 = place(w2.id);
      if (!p1 || !p2) return null;
      return [{ op: "wall.add", id: w.newId("walls"), storey: w1.storey, a: { at: p1 }, b: { at: p2 }, type: w1.type, ...(r.chance(0.2) ? { keepPieceAt: w.point() } : {}) }];
    }
    // Take a wall away, saying who survives if it joins two rooms.
    case 3: {
      if (walls.length === 0) return null;
      const wall = r.pick(walls);
      const spaces = Object.values(w.doc.spaces).filter((s) => s.storey === wall.storey);
      return [{ op: "wall.remove", id: wall.id, withOpenings: true, ...(spaces.length > 0 && r.chance(0.6) ? { survivor: r.pick(spaces).id } : {}) }];
    }
    // A corner two walls run straight through, and then taken away (the one case in which a corner can go): two walls end to end in open ground, or in line with a loose end.
    case 5: {
      if (storeys.length === 0 || Object.keys(w.doc.wallTypes).length === 0) return null;
      const straight = Object.values(w.doc.nodes).filter((n) => {
        const mine = Object.values(w.doc.walls).filter((x) => x.a === n.id || x.b === n.id);
        if (mine.length !== 2) return false;
        const other = (x: (typeof mine)[number]) => w.doc.nodes[x.a === n.id ? x.b : x.a]!.at;
        const p = other(mine[0]!);
        const q = other(mine[1]!);
        return (p.x - n.at.x) * (q.y - n.at.y) - (p.y - n.at.y) * (q.x - n.at.x) === 0 && mine[0]!.role.kind === "wall" && mine[1]!.role.kind === "wall";
      });
      if (straight.length > 0 && r.chance(0.7)) return [{ op: "node.remove", id: r.pick(straight).id }];
      const { x1, y1 } = w.box;
      const x = x1 + 150000;
      const y = y1 + r.int(0, 40000);
      const tag = w.freshId("walls");
      const type = r.pick(Object.keys(w.doc.wallTypes));
      const storey = r.pick(storeys);
      return [
        { op: "wall.add", id: `${tag}a`, storey, a: { at: { x, y }, as: `${tag}p` }, b: { at: { x: x + 20000, y }, as: `${tag}q` }, type },
        { op: "wall.add", id: `${tag}b`, storey, a: { node: `${tag}q` }, b: { at: { x: x + 45000, y }, as: `${tag}s` }, type },
        { op: "node.remove", id: `${tag}q` },
      ];
    }
    // A piece of furniture in a room, and a finish on the room's floor and on a wall.
    case 7: {
      const spaces = Object.values(w.doc.spaces);
      if (spaces.length === 0) return null;
      const sp = r.pick(spaces);
      const id = w.newId("furnishings");
      const ops: Op[] = [{ op: "furnishing.add", id, storey: sp.storey, kind: r.pick(FURNISH_IDS), at: sp.anchor, rotation: r.pick([0, 90, 180, 270]), width: r.int(3000, 20000), depth: r.int(3000, 10000), height: r.int(4000, 20000) }];
      ops.push({ op: "finish.set", on: { space: sp.id }, surface: r.pick(["floor", "ceiling", "walls"]), material: "paint-matte", ...(r.chance(0.3) ? { upTo: r.int(5000, 20000) } : {}) });
      ops.push({ op: "finish.set", on: { furnishing: id }, surface: r.pick(["body", "accent"]), material: "wood-oak", color: "#aabbcc" });
      return ops;
    }
    // Structure: a beam between two walls of a storey, or between two posts stood in a room of it.
    case 6: {
      const sameStorey = walls.filter((x) => x.role.kind === "wall");
      if (r.chance(0.5) && sameStorey.length >= 2) {
        const w1 = r.pick(sameStorey);
        const others = sameStorey.filter((x) => x.storey === w1.storey && x.id !== w1.id);
        if (others.length === 0) return null;
        const w2 = r.pick(others);
        const mid = (id: string): Op | null => {
          const wall = w.doc.walls[id]!;
          const a = w.doc.nodes[wall.a];
          const b = w.doc.nodes[wall.b];
          return a && b ? { x: Math.round((a.at.x + b.at.x) / 2), y: Math.round((a.at.y + b.at.y) / 2) } : null;
        };
        const p1 = mid(w1.id);
        const p2 = mid(w2.id);
        if (!p1 || !p2) return null;
        return [{ op: "beam.add", id: w.newId("beams"), storey: w1.storey, a: p1, b: p2, width: r.int(380, 1500), depth: r.int(2000, 5000), material: r.pick(["timber", "steel", "lvl"]), supports: [{ wall: w1.id }, { wall: w2.id }] }];
      }
      const spaces = Object.values(w.doc.spaces);
      if (spaces.length === 0) return null;
      const sp = r.pick(spaces);
      const first = sp.anchor;
      const second = { x: clamp(first.x + r.pick([-12000, 12000, 20000, 30000])), y: first.y };
      const p1 = w.newId("posts");
      const p2 = w.newId("posts");
      return [
        { op: "post.add", id: p1, storey: sp.storey, at: first, size: r.int(800, 2000), material: r.pick(["timber", "steel"]) },
        { op: "post.add", id: p2, storey: sp.storey, at: second, size: r.int(800, 2000), material: r.pick(["timber", "steel"]) },
        { op: "beam.add", id: w.newId("beams"), storey: sp.storey, a: first, b: second, width: r.int(380, 1500), depth: r.int(2000, 5000), material: r.pick(["timber", "steel", "lvl"]), supports: [{ post: p1 }, { post: p2 }] },
      ];
    }
    // A void: guards round a place on the storey above and a space standing up into it, set in one transaction.
    default: {
      const upper = Object.values(w.doc.storeys).filter((s) => w.doc.datums[s.floor] && Object.values(w.doc.storeys).some((g) => g.top === s.floor));
      const spaces = Object.values(w.doc.spaces).filter((s) => s.span === undefined && upper.some((u) => Object.values(w.doc.storeys).some((g) => g.id === s.storey && g.top === u.floor)));
      if (upper.length === 0 || spaces.length === 0) return null;
      const space = r.pick(spaces);
      const up = upper.find((u) => Object.values(w.doc.storeys).some((g) => g.id === space.storey && g.top === u.floor))!;
      const x0 = space.anchor.x - r.int(2000, 8000);
      const y0 = space.anchor.y - r.int(2000, 8000);
      const x1 = space.anchor.x + r.int(2000, 8000);
      const y1 = space.anchor.y + r.int(2000, 8000);
      const tag = `${w.freshId("walls")}g`;
      return [...ring(w, up.id, x0, y0, x1, y1, tag, undefined, { kind: "guard", height: 10000 }), { op: "space.set", id: space.id, intent: "void", span: up.id, spanAt: { x: Math.round((x0 + x1) / 2), y: Math.round((y0 + y1) / 2) } }];
    }
  }
}

function batch(w: World, stats: FuzzStats): { ops: Op[]; label: string } {
  const r = w.r;
  if (r.chance(0.3)) {
    const ops = scenario(w);
    if (ops) {
      stats.scenarios++;
      return { ops, label: "scenario" };
    }
  }
  const roll = r.next();
  const n = roll < 0.6 ? 1 : roll < 0.8 ? 2 : roll < 0.9 ? 3 : r.int(4, 8);
  const names = Object.keys(GEN);
  const ops: Op[] = [];
  for (let i = 0; i < n; i++) {
    const o = GEN[r.pick(names)]!(w);
    if (o) ops.push(o);
  }
  return { ops, label: "random" };
}

// ---- Edits that are valid by construction -----------------------------------------------------------------------------

/**
 * An edit every valid house must accept: the document is a valid one, and the edit leaves what the rules measure as it was, or adds something far from everything.
 * Returns null when this house has nothing to do it to.
 */
function validEdit(w: World): { ops: Op[]; label: string } | null {
  const r = w.r;
  const d = w.doc;
  const spaces = Object.values(d.spaces);
  const options: (() => { ops: Op[]; label: string } | null)[] = [
    () => (spaces.length > 0 ? { ops: [{ op: "space.set", id: r.pick(spaces).id, name: r.pick(["Study", "", "Küche ☃", "z".repeat(80)]) }], label: "rename a space" } : null),
    () => (spaces.length > 0 ? { ops: [{ op: "space.set", id: r.pick(spaces).id, floorFinish: r.pick([null, "oak", "tile", "f".repeat(40)]) }], label: "floor finish" } : null),
    () => (Object.keys(d.datums).length > 0 ? { ops: [{ op: "datum.set", id: r.pick(Object.keys(d.datums)), name: r.pick(["Level", "", "n".repeat(80)]) }], label: "rename a datum" } : null),
    () => (Object.keys(d.wallTypes).length > 0 ? { ops: [{ op: "wallType.set", id: r.pick(Object.keys(d.wallTypes)), name: r.pick(["Timber", "", "n".repeat(80)]) }], label: "rename a wall type" } : null),
    () => {
      const ids = Object.keys(d.datums);
      if (ids.length === 0) return null;
      const id = r.pick(ids);
      return { ops: [{ op: "datum.set", id, elevation: d.datums[id]!.elevation }], label: "a datum to where it is" };
    },
    () => {
      const ids = Object.keys(d.wallTypes);
      if (ids.length === 0) return null;
      const id = r.pick(ids);
      return { ops: [{ op: "wallType.set", id, thickness: d.wallTypes[id]!.thickness }], label: "a thickness to what it is" };
    },
    () => {
      const o = Object.values(d.openings);
      if (o.length === 0) return null;
      const x = r.pick(o);
      return { ops: [{ op: "opening.move", id: x.id, from: x.from, to: x.to }], label: "an opening to where it is" };
    },
    () => {
      const n = Object.values(d.nodes);
      if (n.length === 0) return null;
      const x = r.pick(n);
      return { ops: [{ op: "node.move", id: x.id, to: x.at }], label: "a corner to where it is" };
    },
    () => {
      const f = Object.values(d.fixtures);
      if (f.length === 0) return null;
      const x = r.pick(f);
      return { ops: [{ op: "fixture.move", id: x.id, at: x.at }], label: "a fixture to where it is" };
    },
    () => {
      const ws = Object.values(d.walls);
      if (ws.length === 0) return null;
      const x = r.pick(ws);
      return { ops: [{ op: "wall.setRole", id: x.id, role: x.role }], label: "a wall to the role it has" };
    },
    () => {
      const ws = Object.values(d.walls).filter((x) => x.role.kind === "wall");
      if (ws.length === 0) return null;
      const x = r.pick(ws);
      return { ops: [{ op: "wall.setHeight", id: x.id, height: x.height ?? null }], label: "a wall to the height it has" };
    },
    () => {
      const o = Object.keys(d.openings);
      return o.length > 0 ? { ops: [{ op: "opening.remove", id: r.pick(o) }], label: "remove an opening" } : null;
    },
    () => {
      // (a pipe another pipe taps is held by it: not a valid thing to take away alone)
      const tapped = new Set(Object.values(d.runs).flatMap((x) => [x.from, x.to]).flatMap((e) => ("run" in e ? [e.run as string] : [])));
      const o = Object.keys(d.runs).filter((id) => !tapped.has(id));
      return o.length > 0 ? { ops: [{ op: "run.remove", id: r.pick(o) }], label: "remove a run" } : null;
    },
    () => {
      const o = Object.keys(d.stairs);
      return o.length > 0 ? { ops: [{ op: "stair.remove", id: r.pick(o) }], label: "remove a stair" } : null;
    },
    () => {
      const o = Object.keys(d.roofs);
      return o.length > 0 ? { ops: [{ op: "roof.remove", id: r.pick(o) }], label: "remove a roof" } : null;
    },
    // A ring of walls in open ground, ten metres clear of everything on any storey.
    () => {
      const storeys = Object.keys(d.storeys);
      const types = Object.keys(d.wallTypes);
      if (storeys.length === 0 || types.length === 0) return null;
      const { x0, x1, y0 } = w.box;
      const width = r.int(10000, 40000);
      const height = r.int(10000, 40000);
      // Ten metres east of the house, or west of it where the east side is past the edge of the world; where neither fits, there is no open ground to try.
      const x = x1 + 100000 + width <= MAX_COORD ? x1 + 100000 : x0 - 100000 - width >= -MAX_COORD ? x0 - 100000 - width : null;
      const y = y0 + r.int(0, 50000);
      if (x === null || y + height > MAX_COORD) return null;
      // (A post stands within 6 m of its storey's corners, so a ring ten metres out would strand the posts of a storey that had no corners: that storey is not open ground for one.)
      const open = storeys.filter((st) => Object.values(d.posts).every((p) => p.storey !== st) || Object.values(d.nodes).some((n) => n.storey === st));
      if (open.length === 0) return null;
      return { ops: ring(w, r.pick(open), x, y, x + width, y + height, `${w.freshId("walls")}v`, r.pick(types)), label: "a ring in open ground" };
    },
  ];
  for (let i = 0; i < 8; i++) {
    const got = r.pick(options)();
    if (got) return got;
  }
  return null;
}

// ---- The run -----------------------------------------------------------------------------------------------------------

export interface Start {
  name: string;
  history: History;
}

export interface Failure {
  kind: string;
  start: string;
  walkSeed: number;
  step: number;
  message: string;
  /** The transaction that was being tried, as JSON, when there was one. */
  ops?: string;
  reasons?: string[];
  /** Where an exception came from. */
  stack?: string;
  /** The history before the step, saved, so the step can be tried again. */
  before?: string;
}

export interface OpStats {
  tried: number;
  accepted: number;
  refused: number;
  malformed: number;
}

export interface FuzzStats {
  steps: number;
  walks: number;
  seconds: number;
  transactions: number;
  accepted: number;
  refused: number;
  malformedRefused: number;
  withTaint: number;
  scenarios: number;
  validEdits: { tried: number; accepted: number };
  undoExact: number;
  redoExact: number;
  undoRefused: number;
  undoOlder: { tried: number; accepted: number };
  retries: number;
  saves: number;
  replays: number;
  determinism: number;
  immutability: number;
  crossChecked: number;
  headsChecked: number;
  headsWithHoles: number;
  perOp: Record<string, OpStats>;
  refusedBy: Record<string, number>;
  perStart: Record<string, number>;
}

export const newStats = (): FuzzStats => ({
  steps: 0,
  walks: 0,
  seconds: 0,
  transactions: 0,
  accepted: 0,
  refused: 0,
  malformedRefused: 0,
  withTaint: 0,
  scenarios: 0,
  validEdits: { tried: 0, accepted: 0 },
  undoExact: 0,
  redoExact: 0,
  undoRefused: 0,
  undoOlder: { tried: 0, accepted: 0 },
  retries: 0,
  saves: 0,
  replays: 0,
  determinism: 0,
  immutability: 0,
  crossChecked: 0,
  headsChecked: 0,
  headsWithHoles: 0,
  perOp: Object.fromEntries(FUZZED_OPS.map((o) => [o, { tried: 0, accepted: 0, refused: 0, malformed: 0 }])),
  refusedBy: {},
  perStart: {},
});

export interface FuzzOptions {
  starts: Start[];
  /** Stop after this many seconds (checked between steps). */
  seconds: number;
  /** Also stop after this many walks: a test then does the same work on any machine, however fast. */
  maxWalks?: number;
  seed?: number;
  stepsPerWalk?: number;
  /** Called about every ten seconds. */
  progress?: (stats: FuzzStats, failures: number) => void;
  /** Stop at the first failure. */
  stopOnFailure?: boolean;
  now?: () => number;
}

const AT = "2026-11-12T09:00:00.000Z";
const author = { person: "fuzz" } as const;

/** Try one walk and report what it found. The walk is a function of (start, seed). */
export function walk(start: Start, walkSeed: number, steps: number, stats: FuzzStats, failures: Failure[], until: () => boolean = () => false, observe?: (before: History, after: History) => void): void {
  const r = new Rng(walkSeed);
  let h = start.history;
  // `observe` hears of every change of the history, whichever way it came (an edit, an undo, a redo), once, with the history before and after.
  let heard = h;
  stats.walks++;
  const tag = `z${walkSeed.toString(36)}`;
  const fail = (step: number, kind: string, message: string, extra: Partial<Failure> = {}): void => {
    failures.push({ kind, start: start.name, walkSeed, step, message, before: safeSave(h), ...extra });
  };
  const first = checkEverything(h.head);
  if (first.length > 0) {
    fail(0, "start-invalid", `the starting house fails its own checks: ${first.slice(0, 3).map((x) => x.code).join(", ")}`);
    return;
  }
  for (let step = 0; step < steps; step++) {
    if (h !== heard) {
      observe?.(heard, h);
      heard = h;
    }
    if (until()) return;
    stats.steps++;
    stats.perStart[start.name] = (stats.perStart[start.name] ?? 0) + 1;
    const roll = r.next();
    try {
      if (roll < 0.12) {
        // Undo: the latest entry that stands, or an older one (where later edits get in the way).
        if (h.entries.length === 0) continue;
        const older = r.chance(0.4);
        const seq = older ? 1 + Math.floor(r.next() * h.entries.length) : undefined;
        if (older) stats.undoOlder.tried++;
        const res = undo(h, { id: `u${tag}-${step}`, at: AT, author, ...(seq ? { seq } : {}) });
        if (res.ok) {
          if (older) stats.undoOlder.accepted++;
          const broken = checkEverything(res.history.head);
          if (broken.length > 0) fail(step, "undo-broke-house", `an undo was accepted and the head fails: ${broken.slice(0, 3).map((x) => x.code).join(", ")}`);
          h = res.history;
          stats.headsChecked++;
        } else {
          stats.undoRefused++;
          if (res.reasons.length === 0) fail(step, "refusal-without-reason", "an undo was refused with no reason");
        }
        continue;
      }
      if (roll < 0.17) {
        const res = redo(h, { id: `r${tag}-${step}`, at: AT, author });
        if (res.ok) h = res.history;
        continue;
      }
      if (roll < 0.19) {
        // A saved and loaded history is the history.
        if (h.entries.length > 300) continue;
        stats.saves++;
        const text = save(h);
        const back = load(text);
        if (!back.ok) fail(step, "load-refused", `a saved history does not load: ${back.fault.code}`);
        else if (canonical(back.history.head) !== canonical(h.head) || back.history.entries.length !== h.entries.length || canonical(back.history.genesis) !== canonical(h.genesis)) fail(step, "load-differs", "a saved and loaded history differs from the history");
        continue;
      }
      if (roll < 0.205) {
        const last = [...h.entries].reverse().find((e) => e.kind === "tx");
        if (!last || last.kind !== "tx") continue;
        stats.retries++;
        const res = commit(h, last.tx);
        if (!res.ok || res.history.entries.length !== h.entries.length) fail(step, "retry-not-idempotent", "the same transaction sent again was not a no-op", { ops: JSON.stringify(last.tx.ops).slice(0, 2000) });
        continue;
      }

      const w = new World(h.head, r, `${tag}${step}x`);
      const valid = roll < 0.28 ? validEdit(w) : null;
      const made = valid ?? batch(w, stats);
      if (made.ops.length === 0) continue;
      const input = { id: `f${tag}-${step}`, at: AT, author, ops: made.ops } as unknown as TransactionInput;
      const text = JSON.stringify(made.ops);
      stats.transactions++;
      if (w.tainted) stats.withTaint++;
      const names = new Set(made.ops.map((o) => String(o.op)));
      for (const n of names) if (stats.perOp[n]) stats.perOp[n]!.tried++;
      if (valid) stats.validEdits.tried++;

      const keep = roll < 0.4 ? digest(h.head) : null;
      const cross = r.chance(0.25);
      if (cross) stats.crossChecked++;
      const res = commit(h, input, undefined, { crossCheck: cross });
      if (keep !== null) {
        stats.immutability++;
        if (digest(h.head) !== keep) fail(step, "input-mutated", "a transaction changed the document it was applied to", { ops: text.slice(0, 2000) });
      }

      if (res.ok) {
        stats.accepted++;
        for (const n of names) if (stats.perOp[n]) stats.perOp[n]!.accepted++;
        if (valid) stats.validEdits.accepted++;
        if (w.tainted) {
          fail(step, "accepted-malformed", "a transaction with a value the shape forbids was accepted", { ops: text.slice(0, 2000) });
          continue;
        }
        const head = res.history.head;
        const broken = checkEverything(head);
        stats.headsChecked++;
        if (broken.length > 0) {
          fail(step, "accepted-but-broken", `an accepted edit gives a head that fails ${broken.length} checks: ${broken.slice(0, 3).map((x) => x.code).join(", ")}`, { ops: text.slice(0, 2000), reasons: broken.slice(0, 5).map((x) => x.code) });
          continue;
        }
        if (!DocShape.safeParse(head).success) {
          fail(step, "accepted-misshapen", "an accepted edit gives a head that is not a document", { ops: text.slice(0, 2000) });
          continue;
        }
        // Undo is exact, and redo is exact.
        const u = undo(res.history, { id: `ux${tag}-${step}`, at: AT, author });
        if (!u.ok) fail(step, "undo-refused", `the undo of the edit just made was refused: ${u.reasons.slice(0, 3).map((x) => x.code).join(", ")}`, { ops: text.slice(0, 2000) });
        else if (canonical(u.history.head) !== canonical(h.head)) fail(step, "undo-inexact", "the undo of an edit does not give back the document before it", { ops: text.slice(0, 2000) });
        else {
          stats.undoExact++;
          const again = redo(u.history, { id: `rx${tag}-${step}`, at: AT, author });
          if (!again.ok) fail(step, "redo-refused", "the redo of the undo just made was refused", { ops: text.slice(0, 2000) });
          else if (canonical(again.history.head) !== canonical(head)) fail(step, "redo-inexact", "the redo does not give back the document after the edit", { ops: text.slice(0, 2000) });
          else stats.redoExact++;
        }
        // Determinism: the same transaction on the same document gives the same document.
        if (r.chance(0.1)) {
          stats.determinism++;
          const again2 = applyTransaction(h.head, input);
          if (!again2.ok || canonical(again2.doc) !== canonical(head)) fail(step, "not-deterministic", "the same transaction on the same document gave a different result", { ops: text.slice(0, 2000) });
        }
        if (r.chance(0.04)) {
          stats.replays++;
          const rebuilt = replay(res.history.genesis, res.history.entries);
          const chain = verifyChain(res.history.base, res.history.entries);
          if (!rebuilt.ok || canonical(rebuilt.doc) !== canonical(head) || !chain.ok) fail(step, "history-does-not-rebuild", "the entries do not rebuild the head, or the chain is broken", { ops: text.slice(0, 2000) });
        }
        if (Object.keys(head.storeys).length > 0 && Object.values(head.spaces).some((s) => s.intent !== "covered")) stats.headsWithHoles++;
        h = res.history;
      } else {
        stats.refused++;
        for (const n of names) if (stats.perOp[n]) stats.perOp[n]!.refused++;
        if (res.reasons.length === 0) {
          fail(step, "refusal-without-reason", "a transaction was refused with no reason", { ops: text.slice(0, 2000) });
          continue;
        }
        for (const c of new Set(res.reasons.map((x) => x.code))) stats.refusedBy[c] = (stats.refusedBy[c] ?? 0) + 1;
        const malformed = res.reasons.some((x) => x.code === "tx.malformed");
        if (malformed) {
          stats.malformedRefused++;
          for (const n of names) if (stats.perOp[n]) stats.perOp[n]!.malformed++;
        }
        if (w.tainted && !malformed) fail(step, "malformed-not-named", "a transaction with a value the shape forbids was refused, but not as malformed", { ops: text.slice(0, 2000), reasons: res.reasons.slice(0, 5).map((x) => x.code) });
        if (valid) fail(step, "valid-edit-refused", `a valid edit (${valid.label}) was refused: ${sortReasons(res.reasons).slice(0, 3).map((x) => x.code).join(", ")}`, { ops: text.slice(0, 2000), reasons: res.reasons.slice(0, 5).map((x) => x.code) });
      }
    } catch (e) {
      fail(step, "exception", String((e as Error)?.message ?? e).slice(0, 1500), { stack: String((e as Error)?.stack ?? "").split("\n").slice(0, 6).join(" | ") });
      return;
    }
    if (failures.length > 0 && failures.at(-1)!.walkSeed === walkSeed && failures.at(-1)!.step === step) return;
  }
  if (h !== heard) observe?.(heard, h);
}

function safeSave(h: History): string | undefined {
  try {
    return h.entries.length > 400 ? undefined : save(h);
  } catch {
    return undefined;
  }
}

/** Run walks, one start after another, until the time is up. */
export function fuzz(options: FuzzOptions): { stats: FuzzStats; failures: Failure[] } {
  const now = options.now ?? Date.now;
  const t0 = now();
  const stats = newStats();
  const failures: Failure[] = [];
  const steps = options.stepsPerWalk ?? 150;
  const r = new Rng(options.seed ?? 1);
  let lastProgress = t0;
  let i = 0;
  const order = options.starts.map((_, k) => k);
  for (let k = order.length - 1; k > 0; k--) {
    const j = Math.floor(r.next() * (k + 1));
    [order[k], order[j]] = [order[j]!, order[k]!];
  }
  const stop = (): boolean => now() - t0 >= options.seconds * 1000 || (!!options.stopOnFailure && failures.length > 0);
  while (!stop() && (options.maxWalks === undefined || i < options.maxWalks)) {
    const start = options.starts[order[i % order.length]!]!;
    walk(start, (options.seed ?? 1) * 100003 + i, steps, stats, failures, stop);
    i++;
    if (options.progress && now() - lastProgress > 10000) {
      lastProgress = now();
      stats.seconds = (now() - t0) / 1000;
      options.progress(stats, failures.length);
    }
  }
  stats.seconds = (now() - t0) / 1000;
  return { stats, failures };
}

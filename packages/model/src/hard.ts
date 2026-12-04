/**
 * The hard fixtures of PLAN step 4, as procedures that can be run on any house: split a room and join it again, a half-height wall, a courtyard, a double-height
 * void, angled walls. The model's own fixtures prove each on a house made for it; these prove each on a house nobody made for it (the imported ones).
 *
 * A procedure has three outcomes: `passed` (it found a place for the thing and everything it claims held), `none` (this house has no place for it, and why), and
 * `failed` (it found a place, the model accepted, and a claim did not hold: that is a fault in the model, and the fuzzer's kind of finding).
 * A refusal of a candidate edit is not a failure: the model may refuse a cut for a good reason (a window in the way); the next candidate is tried.
 */
import { checkEverything } from "./check";
import { canonical, commit, undo, type History, type TransactionInput } from "./index";
import { facesOf, type Face } from "./faces";
import { dist, type P } from "./geometry";
import type { Doc, Space, StoreyId } from "./schema/shapes";

export type HardName = "split-and-join" | "half-wall" | "courtyard" | "double-height-void" | "angled-cut" | "angled-plan";
export const HARD_NAMES: HardName[] = ["split-and-join", "half-wall", "courtyard", "double-height-void", "angled-cut", "angled-plan"];

export interface HardResult {
  name: HardName;
  outcome: "passed" | "none" | "failed";
  /** What was tried and what happened: counts and codes only, nothing from inside the house. */
  detail: string;
  /** How many candidate edits were tried before one was accepted. */
  tried: number;
}

const AT = "2026-11-12T09:00:00.000Z";
const author = { person: "hard" } as const;
const T = (id: string, ops: unknown[]): TransactionInput => ({ id, at: AT, author, ops: ops as TransactionInput["ops"] });
const live = (d: Doc): Space[] => Object.values(d.spaces).sort((a, b) => (a.id < b.id ? -1 : 1));
const round = (n: number): number => Math.round(n);

class Fail extends Error {}
const must = (ok: boolean, what: string): void => {
  if (!ok) throw new Fail(what);
};

/** The face of a space, found from where it is anchored. */
function faceOf(d: Doc, s: Space): Face | undefined {
  return facesOf(d, s.storey).faces.find((f) => f.samples.length > 0 && f.corners.length > 0 && inside(f, s.anchor));
}
function inside(f: Face, p: P): boolean {
  let c = false;
  for (let i = 0, j = f.outline.length - 1; i < f.outline.length; j = i++) {
    const a = f.outline[i]!;
    const b = f.outline[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Cuts across a face: a segment from a place on one of its walls to a place on another, many of them, in a fixed order. */
function* cuts(d: Doc, f: Face, angledOnly: boolean): Generator<{ a: P; b: P }> {
  const edges = f.cycle.edges;
  const at = (id: string, t: number): P | null => {
    const w = d.walls[id];
    const a = w && d.nodes[w.a];
    const b = w && d.nodes[w.b];
    return a && b ? { x: round(a.at.x + (b.at.x - a.at.x) * t), y: round(a.at.y + (b.at.y - a.at.y) * t) } : null;
  };
  const fractions = angledOnly ? [0.31, 0.62, 0.43, 0.77] : [0.5, 0.35, 0.65];
  const seen = new Set<string>();
  for (const ta of fractions) {
    for (const tb of fractions) {
      for (let i = 0; i < edges.length; i++) {
        for (let j = i + 1; j < edges.length; j++) {
          const a = at(edges[i]!, ta) as P | null;
          const b = at(edges[j]!, tb) as P | null;
          if (!a || !b || dist(a, b) < 8000) continue;
          const key = `${a.x},${a.y},${b.x},${b.y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const axis = a.x === b.x || a.y === b.y;
          if (angledOnly === axis) continue;
          yield { a, b };
        }
      }
    }
  }
}

const sameKeepers = (a: Space, b: Space): boolean => a.name === b.name && a.use === b.use && a.intent === b.intent && a.floorFinish === b.floorFinish && a.storey === b.storey;

function spaceCandidates(h: History): Space[] {
  // The biggest faces first: a cut across a small closet is the least likely to be allowed.
  return live(h.head)
    .filter((s) => s.span === undefined && s.intent === "covered")
    .map((s) => ({ s, f: faceOf(h.head, s) }))
    .filter((x): x is { s: Space; f: Face } => !!x.f && x.f.holes.length === 0)
    .sort((x, y) => y.f.area2 - x.f.area2 || (x.s.id < y.s.id ? -1 : 1))
    .map((x) => x.s);
}

const MAX_TRIES = 40;

/** Why candidate edits were refused, by code, for the procedure that is running: a house with no place for a thing says what stood in the way. */
let refused = new Map<string, number>();
const attempt = (h: History, t: TransactionInput): ReturnType<typeof commit> => {
  const r = commit(h, t);
  if (!r.ok) for (const c of new Set(r.reasons.map((x) => x.code))) refused.set(c, (refused.get(c) ?? 0) + 1);
  return r;
};
const why = (): string => (refused.size === 0 ? "" : ` (refused for ${[...refused].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => c).join(", ")})`);

// ---- Split a room and join it again --------------------------------------------------------------------------------------

function splitAndJoin(h: History, angled: boolean, name: HardName): HardResult {
  let tried = 0;
  const walls = Object.values(h.head.walls);
  for (const s of spaceCandidates(h).slice(0, 6)) {
    const f = faceOf(h.head, s)!;
    const type = h.head.walls[f.cycle.edges[0]!]?.type ?? walls[0]?.type;
    if (!type) continue;
    for (const cut of cuts(h.head, f, angled)) {
      if (tried >= MAX_TRIES) return { name, outcome: "none", detail: `${tried} cuts tried, none accepted${why()}`, tried };
      tried++;
      const before = h.head;
      const id = `hard${tried}`;
      const split = attempt(h, T(id, [{ op: "wall.add", id: `${id}w`, storey: s.storey, a: { at: cut.a }, b: { at: cut.b }, type }]));
      if (!split.ok) continue;
      const after = split.history.head;
      const gained = live(after).length - live(before).length;
      const record = Object.values(after.lineage).find((l) => l.tx === id);
      // A cut that went outside the room or across other rooms is not the thing under test; the next candidate.
      if (gained !== 1 || !record || record.kind !== "split" || record.from.length !== 1 || record.from[0] !== s.id) continue;
      try {
        must(checkEverything(after).length === 0, "the house after the cut fails its checks");
        const keeper = after.spaces[s.id];
        must(!!keeper && sameKeepers(keeper, s), "the room did not keep its name, use and finishes");
        must(record.to.includes(s.id) && record.to.length === 2, "the record does not name both pieces");
        const child = after.spaces[record.to.find((x) => x !== s.id)!];
        must(!!child && child.derivedFrom === s.id && child.use === s.use && child.intent === s.intent, "the other piece does not say where it came from");
        // Undone exactly.
        const u = undo(split.history, { id: `${id}u`, at: AT, author });
        must(u.ok && canonical(u.history.head) === canonical(before), "the cut is not undone exactly");
        // Joined again by taking the wall out.
        const join = commit(split.history, T(`${id}j`, [{ op: "wall.remove", id: `${id}w` }]));
        must(join.ok, `the wall could not be taken out again: ${join.ok ? "" : join.reasons.map((r) => r.code).join(",")}`);
        if (!join.ok) throw new Fail("unreachable");
        const joined = join.history.head;
        must(checkEverything(joined).length === 0, "the house after the join fails its checks");
        must(live(joined).length === live(before).length, "the join did not give back the number of rooms");
        const back = joined.spaces[s.id];
        must(!!back && sameKeepers(back, s), "the joined room is not the room it was");
        must(!!joined.retired[child.id] && joined.retired[child.id]!.mergedInto === s.id, "the other piece's id is not retired into the room");
        must(Object.keys(joined.walls).length === Object.keys(before.walls).length && Object.keys(joined.nodes).length === Object.keys(before.nodes).length, "the walls were not healed");
        must(canonical(joined.openings) === canonical(before.openings), "the openings are not where they were");
        return { name, outcome: "passed", detail: `${tried} cuts tried; split with lineage, undone exactly, joined with the room back`, tried };
      } catch (e) {
        if (e instanceof Fail) return { name, outcome: "failed", detail: e.message, tried };
        throw e;
      }
    }
  }
  return { name, outcome: "none", detail: tried === 0 ? "no room with a face to cut" : `${tried} cuts tried, none accepted${why()}`, tried };
}

// ---- A half-height wall ----------------------------------------------------------------------------------------------------

function halfWall(h: History): HardResult {
  const name: HardName = "half-wall";
  let tried = 0;
  for (const s of spaceCandidates(h).slice(0, 6)) {
    const f = faceOf(h.head, s)!;
    const type = h.head.walls[f.cycle.edges[0]!]?.type;
    if (!type) continue;
    for (const cut of cuts(h.head, f, false)) {
      if (tried >= MAX_TRIES) return { name, outcome: "none", detail: `${tried} places tried, none accepted${why()}`, tried };
      tried++;
      const id = `half${tried}`;
      const before = h.head;
      // Across the room, as a half wall: it divides nothing.
      const put = attempt(h, T(id, [{ op: "wall.add", id: `${id}w`, storey: s.storey, a: { at: cut.a }, b: { at: cut.b }, type, role: { kind: "half", height: 10000 } }]));
      if (!put.ok) continue;
      try {
        must(checkEverything(put.history.head).length === 0, "the house with the half wall fails its checks");
        must(canonical(live(put.history.head).map((x) => x.id)) === canonical(live(before).map((x) => x.id)), "a half wall changed which rooms there are");
        must(Object.values(put.history.head.lineage).every((l) => l.tx !== id), "a half wall wrote a lineage record");
        // Raised to a full wall it divides (or, if it stands in the room's edge only, does not); brought back down, the room is one again with its id.
        const raised = commit(put.history, T(`${id}r`, [{ op: "wall.setRole", id: `${id}w`, role: { kind: "wall" } }]));
        if (!raised.ok) continue; // refused for a good reason (a window in the way); the next place
        const parts = live(raised.history.head).length - live(before).length;
        const lowered = commit(raised.history, T(`${id}l`, [{ op: "wall.setRole", id: `${id}w`, role: { kind: "counter", height: 9000 } }]));
        must(lowered.ok, `the wall could not be lowered again: ${lowered.ok ? "" : lowered.reasons.map((r) => r.code).join(",")}`);
        if (!lowered.ok) throw new Fail("unreachable");
        must(checkEverything(lowered.history.head).length === 0, "the house with the lowered wall fails its checks");
        must(live(lowered.history.head).length === live(before).length, "lowering the wall did not join the room again");
        const back = lowered.history.head.spaces[s.id];
        must(!!back && sameKeepers(back, s), "the room is not the room it was after the wall was lowered");
        const u = undo(put.history, { id: `${id}u`, at: AT, author });
        must(u.ok && canonical(u.history.head) === canonical(before), "the half wall is not undone exactly");
        return { name, outcome: "passed", detail: `${tried} places tried; the half wall divides nothing, raised it made ${parts} more room(s), lowered the room is one again`, tried };
      } catch (e) {
        if (e instanceof Fail) return { name, outcome: "failed", detail: e.message, tried };
        throw e;
      }
    }
  }
  return { name, outcome: "none", detail: tried === 0 ? "no room with a face" : `${tried} places tried, none accepted${why()}`, tried };
}

// ---- A courtyard -----------------------------------------------------------------------------------------------------------

function ringOps(storey: StoreyId, id: string, c: P, half: number, type: string, role?: unknown): unknown[] {
  const pts = [
    { x: c.x - half, y: c.y - half },
    { x: c.x + half, y: c.y - half },
    { x: c.x + half, y: c.y + half },
    { x: c.x - half, y: c.y + half },
  ];
  return pts.map((at, i) => ({
    op: "wall.add",
    id: `${id}w${i}`,
    storey,
    a: i === 0 ? { at, as: `${id}n0` } : { node: `${id}n${i}` },
    b: i === 3 ? { node: `${id}n0` } : { at: pts[i + 1]!, as: `${id}n${i + 1}` },
    type,
    ...(role ? { role } : {}),
  }));
}

function courtyard(h: History): HardResult {
  const name: HardName = "courtyard";
  let tried = 0;
  for (const s of spaceCandidates(h).slice(0, 8)) {
    const f = faceOf(h.head, s)!;
    const type = h.head.walls[f.cycle.edges[0]!]?.type;
    if (!type) continue;
    for (const half of [6000, 9000, 4000]) {
      for (const c of f.samples.slice(0, 3)) {
        if (tried >= MAX_TRIES) return { name, outcome: "none", detail: `${tried} places tried, none accepted${why()}`, tried };
        tried++;
        const id = `court${tried}`;
        const before = h.head;
        const made = attempt(h, T(id, ringOps(s.storey, id, c, half, type)));
        if (!made.ok) continue;
        const faces = facesOf(made.history.head, s.storey).faces;
        const holes = faces.reduce((n, x) => n + x.holes.length, 0);
        if (holes !== 1) continue; // the ring was not wholly inside the room
        try {
          must(checkEverything(made.history.head).length === 0, "the house with the courtyard fails its checks");
          // Every room that was there still is, with its own id; the ground inside the ring is one new space.
          const idsAfter = new Set(live(made.history.head).map((x) => x.id));
          must(live(before).every((x) => idsAfter.has(x.id)) && idsAfter.size === live(before).length + 1, "the courtyard changed which rooms there are (the rooms that were should all stay, and the ground inside the ring be one more)");
          const kept = made.history.head.spaces[s.id];
          must(!!kept && sameKeepers(kept, s), "the room round the courtyard is not the room it was");
          const closed = commit(made.history, T(`${id}x`, [0, 1, 2, 3].map((i) => ({ op: "wall.remove", id: `${id}w${i}` }))));
          must(closed.ok, `the courtyard could not be closed again: ${closed.ok ? "" : closed.reasons.map((r) => r.code).join(",")}`);
          if (!closed.ok) throw new Fail("unreachable");
          must(checkEverything(closed.history.head).length === 0, "the house with the courtyard closed fails its checks");
          must(canonical(live(closed.history.head).map((x) => x.id)) === canonical(live(before).map((x) => x.id)), "closing the courtyard did not give back the rooms there were");
          must(sameKeepers(closed.history.head.spaces[s.id]!, s), "the room is not the room it was after the courtyard was closed");
          must(facesOf(closed.history.head, s.storey).faces.every((x) => x.holes.length === 0), "a hole is left after the courtyard was closed");
          const u = undo(made.history, { id: `${id}u`, at: AT, author });
          must(u.ok && canonical(u.history.head) === canonical(before), "the courtyard is not undone exactly");
          return { name, outcome: "passed", detail: `${tried} places tried; a ring of walls inside a room made a hole, the room kept its id; closed it again; undone exactly`, tried };
        } catch (e) {
          if (e instanceof Fail) return { name, outcome: "failed", detail: e.message, tried };
          throw e;
        }
      }
    }
  }
  return { name, outcome: "none", detail: tried === 0 ? "no room with a face" : `${tried} places tried, none accepted${why()}`, tried };
}

// ---- A double-height void ---------------------------------------------------------------------------------------------------

function voidProcedure(h: History): HardResult {
  const name: HardName = "double-height-void";
  const d = h.head;
  let tried = 0;
  const above = (st: StoreyId): StoreyId | undefined => Object.values(d.storeys).find((x) => x.floor === d.storeys[st]!.top)?.id;
  for (const s of spaceCandidates(h).slice(0, 8)) {
    const up = above(s.storey);
    if (!up) continue;
    const f = faceOf(d, s)!;
    const type = Object.values(d.walls).find((w) => w.storey === up)?.type ?? d.walls[f.cycle.edges[0]!]?.type;
    if (!type) continue;
    for (const half of [9000, 7000, 12000]) {
      for (const c of f.samples.slice(0, 3)) {
        if (tried >= MAX_TRIES) return { name, outcome: "none", detail: `${tried} places tried, none accepted${why()}`, tried };
        tried++;
        const id = `void${tried}`;
        const made = attempt(h, T(id, [...ringOps(up, id, c, half, type, { kind: "guard", height: 10000 }), { op: "space.set", id: s.id, intent: "void", span: up, spanAt: c }]));
        if (!made.ok) continue;
        try {
          const head = made.history.head;
          must(checkEverything(head).length === 0, "the house with the void fails its checks");
          const v = head.spaces[s.id];
          must(!!v && v.intent === "void" && v.span === up && v.spanAnchor !== undefined, "the room does not stand up through the storey above");
          must(live(head).length === live(d).length, "the void changed which rooms there are");
          must(facesOf(head, up).faces.some((x) => x.holes.length > 0), "the storey above has no opening where the void is");
          const ended = commit(made.history, T(`${id}e`, [{ op: "space.set", id: s.id, intent: "covered", span: null }, ...[0, 1, 2, 3].map((i) => ({ op: "wall.remove", id: `${id}w${i}` }))]));
          must(ended.ok, `the void could not be ended: ${ended.ok ? "" : ended.reasons.map((r) => r.code).join(",")}`);
          if (!ended.ok) throw new Fail("unreachable");
          must(checkEverything(ended.history.head).length === 0, "the house with the void ended fails its checks");
          const e = ended.history.head.spaces[s.id];
          must(!!e && e.intent === "covered" && e.span === undefined && sameKeepers({ ...e, intent: s.intent }, s), "the room is not the room it was after the void ended");
          const u = undo(made.history, { id: `${id}u`, at: AT, author });
          must(u.ok && canonical(u.history.head) === canonical(d), "the void is not undone exactly");
          return { name, outcome: "passed", detail: `${tried} places tried; a guarded opening in the floor above and the room standing up into it; ended; undone exactly`, tried };
        } catch (e) {
          if (e instanceof Fail) return { name, outcome: "failed", detail: e.message, tried };
          throw e;
        }
      }
    }
  }
  return { name, outcome: "none", detail: tried === 0 ? "no room with a storey above it" : `${tried} places tried, none accepted${why()}`, tried };
}

// ---- A plan turned -----------------------------------------------------------------------------------------------------------

/** Every corner of every storey, and every fixture, turned about the first corner by an angle that is not a right angle: the same rooms must be found. */
function angledPlan(h: History): HardResult {
  const name: HardName = "angled-plan";
  const d = h.head;
  const nodes = Object.values(d.nodes);
  if (nodes.length === 0) return { name, outcome: "none", detail: "no walls", tried: 0 };
  const origin = nodes.sort((a, b) => (a.id < b.id ? -1 : 1))[0]!.at;
  let tried = 0;
  const reasons = new Set<string>();
  for (const deg of [15, 30, 45]) {
    tried++;
    const turn = (p: P): P => {
      const t = (deg * Math.PI) / 180;
      const dx = p.x - origin.x;
      const dy = p.y - origin.y;
      return { x: round(origin.x + dx * Math.cos(t) - dy * Math.sin(t)), y: round(origin.y + dx * Math.sin(t) + dy * Math.cos(t)) };
    };
    const ops = [...nodes.map((n) => ({ op: "node.move", id: n.id, to: turn(n.at) })), ...Object.values(d.fixtures).map((f) => ({ op: "fixture.move", id: f.id, at: turn(f.at), rotation: (f.rotation + deg) % 360 }))];
    if (ops.length > 512) {
      reasons.add("too-many-operations");
      continue;
    }
    const r = commit(h, T(`turn${deg}`, ops));
    if (!r.ok) {
      for (const x of r.reasons.slice(0, 2)) reasons.add(x.code);
      continue;
    }
    try {
      must(checkEverything(r.history.head).length === 0, `the house turned ${deg} degrees fails its checks`);
      must(canonical(live(r.history.head).map((x) => x.id)) === canonical(live(d).map((x) => x.id)), `turning the plan ${deg} degrees changed which rooms there are`);
      for (const s of live(d)) {
        const a = faceOf(d, s)?.area2 ?? 0;
        const b = faceOf(r.history.head, r.history.head.spaces[s.id]!)?.area2 ?? 0;
        must(Math.abs(a - b) <= Math.max(a, b) * 0.001 + 2e6, `a room changed its area by more than a thousandth when the plan was turned ${deg} degrees`);
      }
      const u = undo(r.history, { id: `turn${deg}u`, at: AT, author });
      must(u.ok && canonical(u.history.head) === canonical(d), "the turn is not undone exactly");
      return { name, outcome: "passed", detail: `turned ${deg} degrees: the same rooms, the same areas; undone exactly`, tried };
    } catch (e) {
      if (e instanceof Fail) return { name, outcome: "failed", detail: e.message, tried };
      throw e;
    }
  }
  return { name, outcome: "none", detail: `turning refused for ${[...reasons].sort().join(", ") || "no reason"}`, tried };
}

export function hardChecks(h: History): HardResult[] {
  const run = (f: () => HardResult, name: HardName): HardResult => {
    refused = new Map();
    try {
      return f();
    } catch (e) {
      return { name, outcome: "failed", detail: `threw: ${String((e as Error)?.message ?? e).slice(0, 300)}`, tried: 0 };
    }
  };
  return [
    run(() => splitAndJoin(h, false, "split-and-join"), "split-and-join"),
    run(() => halfWall(h), "half-wall"),
    run(() => courtyard(h), "courtyard"),
    run(() => voidProcedure(h), "double-height-void"),
    run(() => splitAndJoin(h, true, "angled-cut"), "angled-cut"),
    run(() => angledPlan(h), "angled-plan"),
  ];
}

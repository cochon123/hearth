/**
 * What each operation does to the draft. A handler changes the draft and may add effects; it stops the transaction
 * (with reasons) only for what it cannot go on without. Everything that must hold of the RESULT is checked afterwards,
 * in check.ts, so an operation never has to guess what the others will do.
 */
import { KNOWN_SYSTEMS, knownFitting, knownFurnishing, knownLine, knownMaterial, knownTrait, specOf } from "./catalogue";
import { Ctx } from "./context";
import { canonical } from "./document";
import { dist, projectOnSegment, roundHalfAway, cross, type P } from "./geometry";
import { divides, facesOf, inFace } from "./faces";
import type { Operation, PointRef } from "./schema/operations";
import { FINISH_SURFACES, HEIGHT_SURFACES, supportKey, type Beam, type CollectionName, type FinishHostKind, type NodeId, type Opening, type Role, type StoreyId, type Support, type Wall, type WallId } from "./schema/shapes";
import { bearing } from "./structure";
import { IDENTITY } from "./tolerances";

type Handler<K extends Operation["op"]> = (ctx: Ctx, op: Extract<Operation, { op: K }>) => void;
type Handlers = { [K in Operation["op"]]: Handler<K> };

const wallLength = (ctx: Ctx, w: Wall): number => dist(ctx.doc.nodes[w.a]!.at, ctx.doc.nodes[w.b]!.at);
const wallsOf = (ctx: Ctx, storey: StoreyId): Wall[] => Object.values(ctx.doc.walls).filter((w) => w.storey === storey);
const openingsOf = (ctx: Ctx, wall: WallId): Opening[] => Object.values(ctx.doc.openings).filter((o) => o.wall === wall).sort((a, b) => a.from - b.from);

/** Name a corner: by id, by place near a corner (snaps), by place on a wall (splits it), or by a new place. */
function corner(ctx: Ctx, storey: StoreyId, ref: PointRef): NodeId {
  if (!("at" in ref)) {
    const n = ctx.doc.nodes[ref.node];
    if (!n) ctx.fail("ref.missing", `nodes/${ref.node}`);
    if (n.storey !== storey) ctx.fail("ref.wrong-storey", `nodes/${ref.node}`, { storey });
    return n.id;
  }
  const at = ref.at as P;
  let near: { id: NodeId; d: number } | null = null;
  for (const n of Object.values(ctx.doc.nodes)) {
    if (n.storey !== storey) continue;
    const d = dist(at, n.at);
    if (d <= IDENTITY.samePoint && (!near || d < near.d || (d === near.d && n.id < near.id))) near = { id: n.id, d };
  }
  if (near) {
    if (near.d > 0) ctx.note("node.snapped", `nodes/${near.id}`, { by: Math.round(near.d) });
    return near.id;
  }
  // On a wall, between its ends: the wall is split there.
  let onto: { wall: Wall; along: number; d: number } | null = null;
  for (const w of wallsOf(ctx, storey)) {
    const a = ctx.doc.nodes[w.a]!.at;
    const b = ctx.doc.nodes[w.b]!.at;
    const { distance, along } = projectOnSegment(at, a, b);
    if (distance <= IDENTITY.onWall && (!onto || distance < onto.d || (distance === onto.d && w.id < onto.wall.id))) onto = { wall: w, along, d: distance };
  }
  const id = (ref.as ?? ctx.fresh("node")) as NodeId;
  if (ctx.taken(id)) ctx.fail("ref.exists", `nodes/${id}`);
  ctx.draft.set("nodes", { id, storey, at: ref.at });
  ctx.dirty.add(storey);
  ctx.note("node.created", `nodes/${id}`);
  if (onto) splitWall(ctx, onto.wall, id, Math.round(onto.along));
  return id;
}

/** Cut a wall at a corner `along` tenths from its first end. The openings go with the piece they sit in. */
function splitWall(ctx: Ctx, wall: Wall, node: NodeId, along: number): void {
  const second = ctx.fresh("wall") as WallId;
  const lengthOfWall = wallLength(ctx, wall);
  const moving: Opening[] = [];
  for (const o of openingsOf(ctx, wall.id)) {
    if (o.to <= along) continue;
    if (o.from >= along) moving.push(o);
    else ctx.fail("opening.straddles-split", `openings/${o.id}`, { wall: wall.id, along });
  }
  ctx.draft.set("walls", { ...wall, b: node });
  ctx.draft.set("walls", { ...wall, id: second, a: node });
  for (const o of moving) {
    ctx.draft.set("openings", { ...o, wall: second, from: (o.from - along) as never, to: (o.to - along) as never });
    ctx.note("opening.moved", `openings/${o.id}`, { to: second });
  }
  void lengthOfWall;
  ctx.note("wall.split", `walls/${wall.id}`, { newWall: second, node, along });
  // A beam that rested on the wall rests on whichever of the two pieces it now meets.
  for (const b of Object.values(ctx.doc.beams)) {
    if (!b.supports.some((s) => "wall" in s && s.wall === wall.id)) continue;
    const kept: Support[] = [];
    for (const s of b.supports) {
      if (!("wall" in s) || s.wall !== wall.id) kept.push(s);
      else for (const w of [wall.id, second]) if (bearing(ctx.doc, b, { wall: w as WallId })?.line) kept.push({ wall: w as WallId });
    }
    setSupports(ctx, b, kept, { from: wall.id, to: second });
  }
}

/** Replace a beam's supports (sorted, without repeats), saying so when they change. */
function setSupports(ctx: Ctx, b: Beam, supports: Support[], via: { from: string; to: string }): void {
  const seen = new Set<string>();
  const next = supports.filter((s) => (seen.has(supportKey(s)) ? false : (seen.add(supportKey(s)), true))).sort((x, y) => (supportKey(x) < supportKey(y) ? -1 : 1));
  if (JSON.stringify(next) === JSON.stringify(b.supports)) return;
  ctx.draft.set("beams", { ...b, supports: next });
  ctx.note("beam.support-followed", `beams/${b.id}`, via);
}

/** Dissolve corners left with two walls that run on as one: the two become one. */
export function heal(ctx: Ctx, node: NodeId): void {
  const n = ctx.doc.nodes[node];
  if (!n) return;
  const here = Object.values(ctx.doc.walls).filter((w) => w.a === node || w.b === node);
  if (here.length === 0) {
    ctx.draft.delete("nodes", node);
    ctx.note("node.removed", `nodes/${node}`);
    return;
  }
  if (here.length !== 2) return;
  const [x, y] = here as [Wall, Wall];
  // (two walls finished differently are not one wall: v1.5)
  if (x.storey !== y.storey || x.type !== y.type || JSON.stringify(x.role) !== JSON.stringify(y.role) || JSON.stringify(x.finishes ?? null) !== JSON.stringify(y.finishes ?? null)) return;
  const far = (w: Wall): NodeId => (w.a === node ? w.b : w.a);
  const pFar1 = ctx.doc.nodes[far(x)]!.at;
  const pFar2 = ctx.doc.nodes[far(y)]!.at;
  // The corner must lie between the far ends and (nearly) on the line through them.
  const span = dist(pFar1, pFar2);
  if (span === 0) return;
  const off = Math.abs(cross(pFar1, pFar2, n.at)) / span;
  const { along } = projectOnSegment(n.at, pFar1, pFar2);
  if (off > IDENTITY.collinearHeal || along <= 0 || along >= span) return;

  // The piece that leads into the corner is the first half of the wall as it was drawn, and a split leaves the old id there:
  // keep it, so cutting a wall and healing it gives the wall back its id. Walls drawn the other way round fall back to the lower id.
  const keep = x.b === node && y.a === node ? x : y.b === node && x.a === node ? y : x.id < y.id ? x : y;
  const gone = keep === x ? y : x;
  const lenKeep = Math.round(wallLength(ctx, keep));
  const lenGone = Math.round(wallLength(ctx, gone));
  const goneFar = far(gone);
  const keepEndsAtNode = keep.b === node;
  ctx.draft.set("walls", keepEndsAtNode ? { ...keep, b: goneFar } : { ...keep, a: goneFar });
  if (!keepEndsAtNode) {
    for (const o of openingsOf(ctx, keep.id)) ctx.draft.set("openings", { ...o, from: (o.from + lenGone) as never, to: (o.to + lenGone) as never });
  }
  for (const o of openingsOf(ctx, gone.id)) {
    // distance from the corner, going away from it along the removed wall
    const d1 = gone.a === node ? o.from : lenGone - o.to;
    const d2 = gone.a === node ? o.to : lenGone - o.from;
    const [from, to] = keepEndsAtNode ? [lenKeep + d1, lenKeep + d2] : [lenGone - d2, lenGone - d1];
    ctx.draft.set("openings", { ...o, wall: keep.id, from: from as never, to: to as never });
  }
  ctx.draft.delete("walls", gone.id);
  ctx.draft.delete("nodes", node);
  ctx.note("wall.healed", `walls/${keep.id}`, { removed: gone.id, node });
  // A beam that rested on the wall that went rests on the one that stayed.
  for (const b of Object.values(ctx.doc.beams)) {
    if (!b.supports.some((s) => "wall" in s && s.wall === gone.id)) continue;
    setSupports(ctx, b, b.supports.map((s) => ("wall" in s && s.wall === gone.id ? { wall: keep.id } : s)), { from: gone.id, to: keep.id });
  }
}


/** What a finish host names: its collection, id and the entity, or a refusal. */
type ResolvedHost = Exclude<Extract<Operation, { op: "finish.set" }>["on"], { spaceAt: unknown }>;
function finishHost(ctx: Ctx, on: ResolvedHost): { kind: FinishHostKind; c: CollectionName; id: string; entity: Record<string, unknown> } {
  const [kind, c, id] = "space" in on ? (["space", "spaces", on.space] as const) : "wall" in on ? (["wall", "walls", on.wall] as const) : "opening" in on ? (["opening", "openings", on.opening] as const) : "roof" in on ? (["roof", "roofs", on.roof] as const) : "fixture" in on ? (["fixture", "fixtures", on.fixture] as const) : (["furnishing", "furnishings", on.furnishing] as const);
  const entity = (ctx.doc[c] as Record<string, Record<string, unknown>>)[id];
  if (!entity) ctx.fail(kind === "space" && ctx.doc.retired[id] ? "ref.retired" : "ref.missing", `${c}/${id}`);
  return { kind, c, id, entity };
}

type FinishSet = Omit<Extract<Operation, { op: "finish.set" }>, "on"> & { on: ResolvedHost };
type FinishClear = Omit<Extract<Operation, { op: "finish.clear" }>, "on"> & { on: ResolvedHost };

function finishSet(ctx: Ctx, op: FinishSet): void {
  const h = finishHost(ctx, op.on);
  const at = `${h.c}/${h.id}`;
  if (!(FINISH_SURFACES[h.kind] as readonly string[]).includes(op.surface)) ctx.fail("finish.surface", at, { surface: op.surface, on: h.kind });
  if (op.upTo !== undefined && !((HEIGHT_SURFACES as readonly string[]).includes(op.surface) && op.upTo > 0)) ctx.fail("finish.height", at, { surface: op.surface, upTo: op.upTo });
  const finish = { material: op.material, ...(op.color !== undefined ? { color: op.color } : {}), ...(op.upTo !== undefined ? { upTo: op.upTo } : {}), ...(op.rotation !== undefined ? { rotation: op.rotation } : {}) };
  const have = (h.entity.finishes as Record<string, unknown> | undefined) ?? {};
  if (canonical(have[op.surface] ?? null) === canonical(finish)) ctx.fail("finish.unchanged", at, { surface: op.surface });
  ctx.draft.set(h.c, { ...h.entity, finishes: { ...have, [op.surface]: finish } } as never);
  if (!knownMaterial(op.material)) ctx.note("catalogue.unknown", at, { id: op.material });
}

function finishClear(ctx: Ctx, op: FinishClear): void {
  const h = finishHost(ctx, op.on);
  const at = `${h.c}/${h.id}`;
  if (op.surface !== undefined && !(FINISH_SURFACES[h.kind] as readonly string[]).includes(op.surface)) ctx.fail("finish.surface", at, { surface: op.surface, on: h.kind });
  const have = { ...((h.entity.finishes as Record<string, unknown> | undefined) ?? {}) };
  const keys = op.surface === undefined ? Object.keys(have) : op.surface in have ? [op.surface] : [];
  if (keys.length === 0) ctx.fail("finish.unchanged", at, { surface: op.surface ?? "" });
  for (const k of keys) delete have[k];
  const { finishes: _gone, ...rest } = h.entity;
  void _gone;
  ctx.draft.set(h.c, (Object.keys(have).length > 0 ? { ...rest, finishes: have } : rest) as never);
}

const defaultRole: Role = { kind: "wall" };

const beamsOn = (ctx: Ctx, key: string): number => Object.values(ctx.doc.beams).filter((b) => b.supports.some((s) => supportKey(s) === key)).length;
const sortedSupports = (ctx: Ctx, supports: readonly Support[], at: string): Support[] => {
  const keys = supports.map(supportKey);
  if (new Set(keys).size !== keys.length) ctx.fail("beam.support-duplicate", at);
  return [...supports].sort((x, y) => (supportKey(x) < supportKey(y) ? -1 : 1));
};

export const HANDLERS: Handlers = {
  "datum.add"(ctx, op) {
    if (ctx.doc.datums[op.id]) ctx.fail("ref.exists", `datums/${op.id}`);
    ctx.draft.set("datums", { id: op.id, name: op.name, elevation: op.elevation });
  },
  "datum.set"(ctx, op) {
    const d = ctx.doc.datums[op.id];
    if (!d) ctx.fail("ref.missing", `datums/${op.id}`);
    ctx.draft.set("datums", { ...d, name: op.name ?? d.name, elevation: op.elevation ?? d.elevation });
  },
  "storey.remove"(ctx, op) {
    if (!ctx.doc.storeys[op.id]) ctx.fail("ref.missing", `storeys/${op.id}`);
    // Only an empty storey: nothing stands on it, and nothing stands up into it.
    const on = {
      nodes: Object.values(ctx.doc.nodes).filter((n) => n.storey === op.id).length,
      walls: Object.values(ctx.doc.walls).filter((w) => w.storey === op.id).length,
      spaces: Object.values(ctx.doc.spaces).filter((s) => s.storey === op.id || s.span === op.id).length,
      fixtures: Object.values(ctx.doc.fixtures).filter((f) => f.storey === op.id).length,
      furnishings: Object.values(ctx.doc.furnishings).filter((f) => f.storey === op.id).length,
      posts: Object.values(ctx.doc.posts).filter((p) => p.storey === op.id).length,
      beams: Object.values(ctx.doc.beams).filter((b) => b.storey === op.id).length,
      roofs: Object.values(ctx.doc.roofs).filter((r) => r.storey === op.id).length,
      runs: Object.values(ctx.doc.runs).filter((r) => ("stack" in r.from && r.from.storey === op.id) || ("stack" in r.to && r.to.storey === op.id)).length,
    };
    if (Object.values(on).some((n) => n > 0)) ctx.fail("storey.in-use", `storeys/${op.id}`, on);
    ctx.draft.delete("storeys", op.id);
  },
  "wallType.set"(ctx, op) {
    const t = ctx.doc.wallTypes[op.id];
    if (!t) ctx.fail("ref.missing", `wallTypes/${op.id}`);
    // A thickness moves the clear space inside every wall of the type: each storey that has one is looked at again.
    if (op.thickness !== undefined && op.thickness !== t.thickness) for (const w of Object.values(ctx.doc.walls)) if (w.type === op.id) ctx.dirty.add(w.storey);
    ctx.draft.set("wallTypes", { ...t, name: op.name ?? t.name, thickness: op.thickness ?? t.thickness });
  },
  "node.remove"(ctx, op) {
    const n = ctx.doc.nodes[op.id];
    if (!n) ctx.fail("ref.missing", `nodes/${op.id}`);
    // A corner goes the way it goes when a wall is taken out: one that two walls run straight through is healed (the walls become one), one that no wall
    // ends in is deleted. Any other corner is held by its walls.
    ctx.dirty.add(n.storey);
    heal(ctx, op.id);
    if (ctx.doc.nodes[op.id]) ctx.fail("node.in-use", `nodes/${op.id}`, { walls: Object.values(ctx.doc.walls).filter((w) => w.a === op.id || w.b === op.id).length });
  },
  "fixture.move"(ctx, op) {
    const f = ctx.doc.fixtures[op.id];
    if (!f) ctx.fail("ref.missing", `fixtures/${op.id}`);
    ctx.draft.set("fixtures", { ...f, at: op.at, rotation: op.rotation ?? f.rotation, ...(op.elevation !== undefined ? { elevation: op.elevation } : {}) });
  },

  "storey.add"(ctx, op) {
    if (ctx.doc.storeys[op.id]) ctx.fail("ref.exists", `storeys/${op.id}`);
    ctx.draft.set("storeys", { id: op.id, name: op.name, floor: op.floor, top: op.top });
  },
  "wallType.add"(ctx, op) {
    if (ctx.doc.wallTypes[op.id]) ctx.fail("ref.exists", `wallTypes/${op.id}`);
    ctx.draft.set("wallTypes", { id: op.id, name: op.name, thickness: op.thickness });
  },

  "wall.add"(ctx, op) {
    if (!ctx.doc.storeys[op.storey]) ctx.fail("ref.missing", `storeys/${op.storey}`);
    if (!ctx.doc.wallTypes[op.type]) ctx.fail("ref.missing", `wallTypes/${op.type}`);
    if (ctx.doc.walls[op.id]) ctx.fail("ref.exists", `walls/${op.id}`);
    const a = corner(ctx, op.storey, op.a);
    const b = corner(ctx, op.storey, op.b);
    if (a === b) ctx.fail("wall.degenerate", `walls/${op.id}`);
    const length = dist(ctx.doc.nodes[a]!.at, ctx.doc.nodes[b]!.at);
    if (wallsOf(ctx, op.storey).some((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a))) ctx.fail("wall.duplicate", `walls/${op.id}`, { a, b });
    ctx.draft.set("walls", { id: op.id, storey: op.storey, a, b, type: op.type, role: op.role ?? defaultRole, ...(op.height !== undefined ? { height: op.height } : {}) });
    ctx.dirty.add(op.storey);
    if (op.keepPieceAt) pushKeep(ctx, op.storey, op.keepPieceAt);
    void length;
  },

  "wall.remove"(ctx, op) {
    const w = ctx.doc.walls[op.id];
    if (!w) ctx.fail("ref.missing", `walls/${op.id}`);
    const hosted = openingsOf(ctx, w.id);
    if (hosted.length > 0 && !op.withOpenings) ctx.fail("wall.has-openings", `walls/${w.id}`, { count: hosted.length });
    if (op.survivor) requireSurvivor(ctx, w, op.survivor);
    // A wall that beams rest on is held by them, as a corner is held by its walls.
    const carried = beamsOn(ctx, `wall:${w.id}`);
    if (carried > 0) ctx.fail("support.in-use", `walls/${w.id}`, { beams: carried });
    for (const o of hosted) ctx.draft.delete("openings", o.id);
    ctx.draft.delete("walls", w.id);
    ctx.dirty.add(w.storey);
    heal(ctx, w.a);
    heal(ctx, w.b);
  },

  "wall.setHeight"(ctx, op) {
    const w = ctx.doc.walls[op.id];
    if (!w) ctx.fail("ref.missing", `walls/${op.id}`);
    const next = { ...w };
    if (op.height === null) delete next.height;
    else next.height = op.height;
    ctx.draft.set("walls", next);
  },

  "wall.setType"(ctx, op) {
    const w = ctx.doc.walls[op.id];
    if (!w) ctx.fail("ref.missing", `walls/${op.id}`);
    if (!ctx.doc.wallTypes[op.type]) ctx.fail("ref.missing", `wallTypes/${op.type}`);
    // No silent no-ops: a wall already of that type is refused, as a move to where a thing is would be.
    if (w.type === op.type) ctx.fail("wall.type-unchanged", `walls/${op.id}`, { type: op.type });
    ctx.draft.set("walls", { ...w, type: op.type });
    // Its thickness changes the room it bounds (the clear space), and what the faces and the checks read.
    ctx.dirty.add(w.storey);
  },

  "wall.setRole"(ctx, op) {
    const w = ctx.doc.walls[op.id];
    if (!w) ctx.fail("ref.missing", `walls/${op.id}`);
    if (op.survivor) requireSurvivor(ctx, w, op.survivor);
    ctx.draft.set("walls", { ...w, role: op.role });
    ctx.dirty.add(w.storey);
    if (op.keepPieceAt) pushKeep(ctx, w.storey, op.keepPieceAt);
    // A boundary that no longer stands may leave its corners with two walls that run on as one.
    if (divides(w) && !divides({ ...w, role: op.role })) {
      /* a wall that stops dividing is still a wall: its corners stay */
    }
  },

  "node.move"(ctx, op) {
    const n = ctx.doc.nodes[op.id];
    if (!n) ctx.fail("ref.missing", `nodes/${op.id}`);
    ctx.draft.set("nodes", { ...n, at: op.to });
    ctx.dirty.add(n.storey);
  },

  "opening.add"(ctx, op) {
    if (ctx.doc.openings[op.id]) ctx.fail("ref.exists", `openings/${op.id}`);
    ctx.draft.set("openings", { id: op.id, wall: op.wall, kind: op.kind, style: op.style, from: op.from, to: op.to, sill: op.sill, head: op.head, swing: op.swing ?? "left", ...(op.lintel ? { lintel: op.lintel } : {}) });
  },
  "name.set"(ctx, op) {
    if (!(ctx.doc[op.of] as Record<string, unknown>)[op.id]) ctx.fail("ref.missing", `${op.of}/${op.id}`);
    const key = `${op.of}.${op.id}`;
    const had = ctx.doc.names[key];
    const name = (op.name ?? "").trim();
    if (name === "") {
      if (!had) ctx.fail("name.unchanged", `names/${key}`);
      ctx.draft.delete("names", key);
      return;
    }
    if (had && had.name === name) ctx.fail("name.unchanged", `names/${key}`);
    ctx.draft.set("names", { id: key, of: op.of, target: op.id, name });
  },
  "opening.setLintel"(ctx, op) {
    const o = ctx.doc.openings[op.id];
    if (!o) ctx.fail("ref.missing", `openings/${op.id}`);
    const { lintel: _was, ...rest } = o;
    void _was;
    const next = op.lintel ? { ...rest, lintel: op.lintel } : rest;
    if (canonical(next) === canonical(o)) ctx.fail("opening.unchanged", `openings/${op.id}`);
    ctx.draft.set("openings", next as never);
  },
  "opening.move"(ctx, op) {
    const o = ctx.doc.openings[op.id];
    if (!o) ctx.fail("ref.missing", `openings/${op.id}`);
    ctx.draft.set("openings", { ...o, from: op.from, to: op.to });
  },
  "opening.remove"(ctx, op) {
    if (!ctx.doc.openings[op.id]) ctx.fail("ref.missing", `openings/${op.id}`);
    ctx.draft.delete("openings", op.id);
  },

  "space.set"(ctx, op) {
    // Naming a space that this transaction makes waits until it is there.
    if (op.where) {
      ctx.deferred.push({ op: ctx.op, operation: op });
      return;
    }
    spaceSet(ctx, op as SpaceSet);
  },

  "stair.add"(ctx, op) {
    if (ctx.doc.stairs[op.id]) ctx.fail("ref.exists", `stairs/${op.id}`);
    ctx.draft.set("stairs", { id: op.id, lower: op.lower, upper: op.upper, lowerSpace: op.lowerSpace, upperSpace: op.upperSpace });
  },
  "stair.remove"(ctx, op) {
    if (!ctx.doc.stairs[op.id]) ctx.fail("ref.missing", `stairs/${op.id}`);
    ctx.draft.delete("stairs", op.id);
  },

  "roof.set"(ctx, op) {
    if (op.spaces?.some((x) => typeof x !== "string")) {
      ctx.deferred.push({ op: ctx.op, operation: op });
      return;
    }
    roofSet(ctx, op as RoofSet);
  },
  "roof.remove"(ctx, op) {
    if (!ctx.doc.roofs[op.id]) ctx.fail("ref.missing", `roofs/${op.id}`);
    ctx.draft.delete("roofs", op.id);
  },

  "fixture.add"(ctx, op) {
    if (ctx.doc.fixtures[op.id]) ctx.fail("ref.exists", `fixtures/${op.id}`);
    ctx.draft.set("fixtures", { id: op.id, storey: op.storey, kind: op.kind, at: op.at, rotation: op.rotation ?? 0, ...(op.elevation !== undefined ? { elevation: op.elevation } : {}), ...(op.traits && Object.keys(op.traits).length > 0 ? { traits: op.traits } : {}) });
    // An id the catalogue does not have is stored, never refused; the result says so.
    if (!specOf(op.kind)) ctx.note("catalogue.unknown", `fixtures/${op.id}`, { id: op.kind });
    for (const [k, v] of Object.entries(op.traits ?? {})) if (!knownTrait(op.kind, k, v)) ctx.note("catalogue.unknown", `fixtures/${op.id}`, { id: `${k}=${v}` });
  },
  "fixture.set"(ctx, op) {
    const f = ctx.doc.fixtures[op.id];
    if (!f) ctx.fail("ref.missing", `fixtures/${op.id}`);
    const next: Record<string, unknown> = { ...f, kind: op.kind ?? f.kind };
    if (op.traits !== undefined) {
      if (Object.keys(op.traits).length === 0) delete next["traits"];
      else next["traits"] = op.traits;
    }
    if (canonical(next) === canonical(f)) ctx.fail("fixture.unchanged", `fixtures/${op.id}`);
    ctx.draft.set("fixtures", next as never);
    if (op.kind !== undefined && !specOf(op.kind)) ctx.note("catalogue.unknown", `fixtures/${op.id}`, { id: op.kind });
    for (const [k, v] of Object.entries(op.traits ?? {})) if (!knownTrait(op.kind ?? f.kind, k, v)) ctx.note("catalogue.unknown", `fixtures/${op.id}`, { id: `${k}=${v}` });
  },
  "fixture.remove"(ctx, op) {
    if (!ctx.doc.fixtures[op.id]) ctx.fail("ref.missing", `fixtures/${op.id}`);
    // The pipes that end at it go, and the pipes that tap those (a branch needs its main).
    const gone = new Set<string>();
    for (const r of Object.values(ctx.doc.runs)) if (("fixture" in r.from && r.from.fixture === op.id) || ("fixture" in r.to && r.to.fixture === op.id)) gone.add(r.id);
    for (let more = true; more; ) {
      more = false;
      for (const r of Object.values(ctx.doc.runs)) if (!gone.has(r.id) && (("run" in r.from && gone.has(r.from.run)) || ("run" in r.to && gone.has(r.to.run)))) { gone.add(r.id); more = true; }
    }
    for (const id of gone) ctx.draft.delete("runs", id);
    ctx.draft.delete("fixtures", op.id);
  },
  "post.add"(ctx, op) {
    if (ctx.doc.posts[op.id]) ctx.fail("ref.exists", `posts/${op.id}`);
    const storey = ctx.doc.storeys[op.storey];
    if (!storey) ctx.fail("ref.missing", `storeys/${op.storey}`);
    ctx.draft.set("posts", { id: op.id, storey: op.storey, at: op.at, size: op.size, material: op.material, to: op.to ?? storey.top });
  },
  "post.set"(ctx, op) {
    const p = ctx.doc.posts[op.id];
    if (!p) ctx.fail("ref.missing", `posts/${op.id}`);
    const next = { ...p, at: op.at ?? p.at, size: op.size ?? p.size, material: op.material ?? p.material, to: op.to ?? p.to };
    if (next.at.x === p.at.x && next.at.y === p.at.y && next.size === p.size && next.material === p.material && next.to === p.to) ctx.fail("post.unchanged", `posts/${op.id}`);
    ctx.draft.set("posts", next);
  },
  "post.remove"(ctx, op) {
    if (!ctx.doc.posts[op.id]) ctx.fail("ref.missing", `posts/${op.id}`);
    const carried = beamsOn(ctx, `post:${op.id}`);
    if (carried > 0) ctx.fail("support.in-use", `posts/${op.id}`, { beams: carried });
    ctx.draft.delete("posts", op.id);
  },
  "beam.add"(ctx, op) {
    if (ctx.doc.beams[op.id]) ctx.fail("ref.exists", `beams/${op.id}`);
    if (!ctx.doc.storeys[op.storey]) ctx.fail("ref.missing", `storeys/${op.storey}`);
    ctx.draft.set("beams", { id: op.id, storey: op.storey, a: op.a, b: op.b, width: op.width, depth: op.depth, material: op.material, supports: sortedSupports(ctx, op.supports, `beams/${op.id}`) });
  },
  "beam.set"(ctx, op) {
    const b = ctx.doc.beams[op.id];
    if (!b) ctx.fail("ref.missing", `beams/${op.id}`);
    const next = { ...b, a: op.a ?? b.a, b: op.b ?? b.b, width: op.width ?? b.width, depth: op.depth ?? b.depth, material: op.material ?? b.material, supports: op.supports ? sortedSupports(ctx, op.supports, `beams/${op.id}`) : b.supports };
    if (canonical(next) === canonical(b)) ctx.fail("beam.unchanged", `beams/${op.id}`);
    ctx.draft.set("beams", next);
  },
  "beam.remove"(ctx, op) {
    if (!ctx.doc.beams[op.id]) ctx.fail("ref.missing", `beams/${op.id}`);
    const carried = beamsOn(ctx, `beam:${op.id}`);
    if (carried > 0) ctx.fail("support.in-use", `beams/${op.id}`, { beams: carried });
    ctx.draft.delete("beams", op.id);
  },
  "finish.set"(ctx, op) {
    // Naming a space this transaction makes waits until it is there (as in v1.2).
    if ("spaceAt" in op.on) {
      ctx.deferred.push({ op: ctx.op, operation: op });
      return;
    }
    finishSet(ctx, op as FinishSet);
  },
  "finish.clear"(ctx, op) {
    if ("spaceAt" in op.on) {
      ctx.deferred.push({ op: ctx.op, operation: op });
      return;
    }
    finishClear(ctx, op as FinishClear);
  },
  "furnishing.add"(ctx, op) {
    if (ctx.doc.furnishings[op.id]) ctx.fail("ref.exists", `furnishings/${op.id}`);
    if (!ctx.doc.storeys[op.storey]) ctx.fail("ref.missing", `storeys/${op.storey}`);
    ctx.draft.set("furnishings", { id: op.id, storey: op.storey, kind: op.kind, at: op.at, rotation: op.rotation ?? 0, width: op.width, depth: op.depth, height: op.height, elevation: op.elevation ?? (0 as never), ...(op.openStorage !== undefined ? { openStorage: op.openStorage } : {}) });
    if (!knownFurnishing(op.kind)) ctx.note("catalogue.unknown", `furnishings/${op.id}`, { id: op.kind });
  },
  "furnishing.set"(ctx, op) {
    const f = ctx.doc.furnishings[op.id];
    if (!f) ctx.fail("ref.missing", `furnishings/${op.id}`);
    const next = { ...f, kind: op.kind ?? f.kind, at: op.at ?? f.at, rotation: op.rotation ?? f.rotation, width: op.width ?? f.width, depth: op.depth ?? f.depth, height: op.height ?? f.height, elevation: op.elevation ?? f.elevation, ...(op.openStorage !== undefined ? { openStorage: op.openStorage } : {}) };
    if (canonical(next) === canonical(f)) ctx.fail("furnishing.unchanged", `furnishings/${op.id}`);
    ctx.draft.set("furnishings", next);
    if (op.kind !== undefined && !knownFurnishing(op.kind)) ctx.note("catalogue.unknown", `furnishings/${op.id}`, { id: op.kind });
  },
  "furnishing.remove"(ctx, op) {
    if (!ctx.doc.furnishings[op.id]) ctx.fail("ref.missing", `furnishings/${op.id}`);
    ctx.draft.delete("furnishings", op.id);
  },
  // ---- Services, the rest (v1.6) ----
  "fitting.add"(ctx, op) {
    if (ctx.doc.fittings[op.id]) ctx.fail("ref.exists", `fittings/${op.id}`);
    if (!ctx.doc.storeys[op.storey]) ctx.fail("ref.missing", `storeys/${op.storey}`);
    ctx.draft.set("fittings", {
      id: op.id,
      storey: op.storey,
      system: op.system,
      kind: op.kind,
      at: op.at,
      rotation: op.rotation ?? 0,
      elevation: op.elevation ?? ((op.system === "electrical" && op.kind === "panel" ? 15000 : 0) as never),
      width: op.width ?? (0 as never),
      depth: op.depth ?? (0 as never),
      numbers: op.numbers ?? {},
      ...(op.label !== undefined ? { label: op.label } : {}),
      ...(op.circuit !== undefined ? { circuit: op.circuit } : {}),
      ...(op.controls !== undefined ? { controls: op.controls } : {}),
      ...(op.zone !== undefined ? { zone: op.zone } : {}),
      ...(op.host !== undefined ? { host: op.host } : {}),
    });
    if (!knownFitting(op.system, op.kind)) ctx.note("catalogue.unknown", `fittings/${op.id}`, { id: op.kind });
  },
  "fitting.set"(ctx, op) {
    const f = ctx.doc.fittings[op.id];
    if (!f) ctx.fail("ref.missing", `fittings/${op.id}`);
    const next: Record<string, unknown> = { ...f, kind: op.kind ?? f.kind, at: op.at ?? f.at, rotation: op.rotation ?? f.rotation, elevation: op.elevation ?? f.elevation, width: op.width ?? f.width, depth: op.depth ?? f.depth, numbers: op.numbers ?? f.numbers };
    for (const k of ["label", "circuit", "controls", "zone", "host"] as const) {
      const v = op[k];
      if (v === null) delete next[k];
      else if (v !== undefined) next[k] = v;
    }
    if (canonical(next) === canonical(f)) ctx.fail("fitting.unchanged", `fittings/${op.id}`);
    ctx.draft.set("fittings", next as never);
    if (op.kind !== undefined && !knownFitting(f.system, op.kind)) ctx.note("catalogue.unknown", `fittings/${op.id}`, { id: op.kind });
  },
  "fitting.remove"(ctx, op) {
    if (!ctx.doc.fittings[op.id]) ctx.fail("ref.missing", `fittings/${op.id}`);
    ctx.draft.delete("fittings", op.id);
  },
  "line.add"(ctx, op) {
    if (ctx.doc.lines[op.id]) ctx.fail("ref.exists", `lines/${op.id}`);
    if (!ctx.doc.storeys[op.storey]) ctx.fail("ref.missing", `storeys/${op.storey}`);
    ctx.draft.set("lines", {
      id: op.id,
      storey: op.storey,
      system: op.system,
      kind: op.kind,
      path: op.path,
      elevation: op.elevation ?? (0 as never),
      width: op.width,
      height: op.height ?? (0 as never),
      material: op.material,
      numbers: op.numbers ?? {},
      ...(op.from !== undefined ? { from: op.from } : {}),
      ...(op.to !== undefined ? { to: op.to } : {}),
      ...(op.circuit !== undefined ? { circuit: op.circuit } : {}),
    });
    if (!knownLine(op.system, op.kind)) ctx.note("catalogue.unknown", `lines/${op.id}`, { id: op.kind });
  },
  "line.remove"(ctx, op) {
    if (!ctx.doc.lines[op.id]) ctx.fail("ref.missing", `lines/${op.id}`);
    ctx.draft.delete("lines", op.id);
  },
  "circuit.set"(ctx, op) {
    const next = { id: op.id, panel: op.panel, amps: op.amps, poles: op.poles, gauge: op.gauge, protection: op.protection, label: op.label, slot: op.slot };
    const was = ctx.doc.circuits[op.id];
    if (was && canonical(was) === canonical(next)) ctx.fail("circuit.unchanged", `circuits/${op.id}`);
    ctx.draft.set("circuits", next);
  },
  "circuit.remove"(ctx, op) {
    if (!ctx.doc.circuits[op.id]) ctx.fail("ref.missing", `circuits/${op.id}`);
    ctx.draft.delete("circuits", op.id);
  },
  "zone.set"(ctx, op) {
    const next = { id: op.id, name: op.name, spaces: [...new Set(op.spaces)].sort() as never, ...(op.equipment ? { equipment: op.equipment } : {}) };
    const was = ctx.doc.zones[op.id];
    if (was && canonical(was) === canonical(next)) ctx.fail("zone.unchanged", `zones/${op.id}`);
    ctx.draft.set("zones", next);
  },
  "zone.remove"(ctx, op) {
    if (!ctx.doc.zones[op.id]) ctx.fail("ref.missing", `zones/${op.id}`);
    ctx.draft.delete("zones", op.id);
  },
  "house.set"(ctx, op) {
    // The record, once there, stays (empty if need be): a house with a record says exactly what it says, and a house without one has the slice's defaults. With no field given, the record is made.
    const had = ctx.doc.house["house"];
    const was = had ?? { id: "house" as const };
    const next: Record<string, unknown> = { ...was };
    for (const k of ["site", "envelope", "climate", "currency", "units", "buildingCode", "location", "engineering", "approval", "entranceDressing"] as const) {
      const v = op[k];
      if (v === null) delete next[k];
      else if (v !== undefined) next[k] = v;
    }
    if (had && canonical(next) === canonical(was)) ctx.fail("house.unchanged", "house/house");
    ctx.draft.set("house", next as never);
  },
  "stack.add"(ctx, op) {
    if (ctx.doc.stacks[op.id]) ctx.fail("ref.exists", `stacks/${op.id}`);
    ctx.draft.set("stacks", { id: op.id, at: op.at, from: op.from, to: op.to, diameter: op.diameter });
  },
  "stack.set"(ctx, op) {
    const k = ctx.doc.stacks[op.id];
    if (!k) ctx.fail("ref.missing", `stacks/${op.id}`);
    const at = op.at ?? k.at;
    const diameter = op.diameter ?? k.diameter;
    // No silent no-ops: nothing named, or only what it already is.
    if (at.x === k.at.x && at.y === k.at.y && diameter === k.diameter) ctx.fail("stack.unchanged", `stacks/${op.id}`);
    ctx.draft.set("stacks", { ...k, at, diameter });
  },
  "stack.remove"(ctx, op) {
    if (!ctx.doc.stacks[op.id]) ctx.fail("ref.missing", `stacks/${op.id}`);
    // A stack the runs are joined to is held by them, as a corner is held by its walls.
    const joined = Object.values(ctx.doc.runs).filter((r) => ("stack" in r.from && r.from.stack === op.id) || ("stack" in r.to && r.to.stack === op.id)).length;
    if (joined > 0) ctx.fail("stack.in-use", `stacks/${op.id}`, { runs: joined });
    ctx.draft.delete("stacks", op.id);
  },
  "run.add"(ctx, op) {
    if (ctx.doc.runs[op.id]) ctx.fail("ref.exists", `runs/${op.id}`);
    const system = op.system ?? "drain";
    ctx.draft.set("runs", { id: op.id, system, from: op.from, to: op.to, path: op.path, drop: op.drop, diameter: op.diameter, material: op.material ?? "PVC", ...(op.elevation !== undefined ? { elevation: op.elevation } : {}), ...(op.storey !== undefined ? { storey: op.storey } : {}) });
    if (!(KNOWN_SYSTEMS as readonly string[]).includes(system)) ctx.note("catalogue.unknown", `runs/${op.id}`, { id: system });
  },
  "run.remove"(ctx, op) {
    if (!ctx.doc.runs[op.id]) ctx.fail("ref.missing", `runs/${op.id}`);
    const tapped = Object.values(ctx.doc.runs).filter((r) => r.id !== op.id && (("run" in r.from && r.from.run === op.id) || ("run" in r.to && r.to.run === op.id))).length;
    if (tapped > 0) ctx.fail("run.in-use", `runs/${op.id}`, { runs: tapped });
    ctx.draft.delete("runs", op.id);
  },
};

/**
 * A named survivor must be one of the spaces that stand on either side of the wall as it is now: the ones losing this face.
 * A retired id, an unknown id, or a room somewhere else is refused, and so is the whole transaction.
 */
function requireSurvivor(ctx: Ctx, wall: Wall, survivor: string): void {
  const before = ctx.doc;
  if (ctx.doc.retired[survivor]) ctx.fail("ref.retired", `spaces/${survivor}`);
  if (!ctx.doc.spaces[survivor]) ctx.fail("ref.missing", `spaces/${survivor}`);
  const losing = new Set<string>();
  for (const face of facesOf(before, wall.storey).faces) {
    if (!face.walls.includes(wall.id)) continue;
    for (const s of Object.values(before.spaces)) if (s.storey === wall.storey && inFace(face, s.anchor)) losing.add(s.id);
  }
  if (!losing.has(survivor)) ctx.fail("ref.missing", `spaces/${survivor}`, { why: "not-in-join", wall: wall.id });
  ctx.survivors.add(survivor);
}

function pushKeep(ctx: Ctx, storey: StoreyId, at: P): void {
  const list = ctx.keepPieceAt.get(storey) ?? [];
  list.push(at);
  ctx.keepPieceAt.set(storey, list);
}


type SpaceSet = Extract<Operation, { op: "space.set" }> & { id: NonNullable<Extract<Operation, { op: "space.set" }>["id"]> };
type RoofSet = Omit<Extract<Operation, { op: "roof.set" }>, "spaces"> & { spaces?: string[] };

function spaceSet(ctx: Ctx, op: SpaceSet): void {
  const s = ctx.doc.spaces[op.id];
  if (!s) ctx.fail(ctx.doc.retired[op.id] ? "ref.retired" : "ref.missing", `spaces/${op.id}`);
  const next = {
    ...s,
    name: op.name ?? s.name,
    use: op.use ?? s.use,
    intent: op.intent ?? s.intent,
    floorFinish: op.floorFinish === undefined ? s.floorFinish : op.floorFinish,
  };
  if (op.dressing === null) delete next.dressing;
  else if (op.dressing !== undefined) next.dressing = op.dressing;
  // A void is set with its storey and its place there, together; they are ended together too. The check judges the result.
  if (op.span === null) {
    delete next.span;
    delete next.spanAnchor;
  } else if (op.span !== undefined) {
    const at = op.spanAt;
    if (!at) ctx.fail("space.void-span", `spaces/${op.id}`, { why: "no-spanAt" });
    next.span = op.span;
    next.spanAnchor = at ?? undefined;
  } else if (op.spanAt) {
    if (!s.span) ctx.fail("space.void-span", `spaces/${op.id}`, { why: "spanAt-without-span" });
    next.spanAnchor = op.spanAt;
  }
  // Setting, moving or ending a void changes what stands in the faces of the storeys it touches, though no wall moved.
  if (op.span !== undefined || op.spanAt) {
    ctx.dirty.add(s.storey);
    if (s.span) ctx.dirty.add(s.span);
    if (next.span) ctx.dirty.add(next.span);
  }
  ctx.draft.set("spaces", next);
}

function roofSet(ctx: Ctx, op: RoofSet): void {
    if (!ctx.doc.storeys[op.storey]) ctx.fail("ref.missing", `storeys/${op.storey}`);
    // Without a list: what is covered on that storey and not already under another roof, as things stand now.
    const taken = new Set(Object.values(ctx.doc.roofs).filter((r) => r.storey === op.storey && r.id !== op.id).flatMap((r) => r.spaces));
    const covered = Object.values(ctx.doc.spaces)
      .filter((s) => ((s.storey === op.storey && s.intent !== "open-to-sky") || s.span === op.storey) && !taken.has(s.id))
      .map((s) => s.id);
    const spaces = [...new Set<string>(op.spaces ?? covered)].sort();
    if (spaces.length === 0) ctx.fail("roof.space", `roofs/${op.id}`, { why: "no-spaces", storey: op.storey });
    ctx.draft.set("roofs", { id: op.id, storey: op.storey, form: op.form, pitch: op.pitch, overhang: op.overhang, spaces: spaces as never });
}

/** The space standing at a place, once the operations have run. */
function spaceAt(ctx: Ctx, h: { storey: StoreyId; at: { x: number; y: number } }): string {
  if (!ctx.doc.storeys[h.storey]) ctx.fail("ref.missing", `storeys/${h.storey}`);
  const face = ctx.faces(h.storey).faces.find((f) => inFace(f, h.at));
  // A space stands on its own storey by its anchor; a void that stands up through this storey from the one below stands here by its span anchor.
  const space = face
    ? Object.values(ctx.doc.spaces).find((sp) => sp.storey === h.storey && inFace(face, sp.anchor)) ?? Object.values(ctx.doc.spaces).find((sp) => sp.span === h.storey && sp.spanAnchor && inFace(face, sp.spanAnchor))
    : undefined;
  if (!space) ctx.fail("space.handle-missing", `storeys/${h.storey}`, { x: Math.round(h.at.x), y: Math.round(h.at.y) });
  return space.id;
}

/** Version 1.2: the operations that named a space of this transaction, now that the spaces are there. They run in the order they were written. */
export function applyDeferred(ctx: Ctx): void {
  for (const d of ctx.deferred) {
    ctx.op = d.op;
    const o = d.operation;
    if (o.op === "space.set") spaceSet(ctx, { ...o, id: spaceAt(ctx, o.where!) } as SpaceSet);
    else if (o.op === "roof.set") roofSet(ctx, { ...o, spaces: o.spaces!.map((x) => (typeof x === "string" ? x : spaceAt(ctx, x))) });
    else if (o.op === "finish.set" && "spaceAt" in o.on) finishSet(ctx, { ...o, on: { space: spaceAt(ctx, o.on.spaceAt) } } as FinishSet);
    else if (o.op === "finish.clear" && "spaceAt" in o.on) finishClear(ctx, { ...o, on: { space: spaceAt(ctx, o.on.spaceAt) } } as FinishClear);
  }
}

export { roundHalfAway };

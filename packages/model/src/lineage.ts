/**
 * Space identity across changes of the walls. After a transaction has changed a storey's walls, every face of the new
 * walls gets exactly one space, and every space that was there is either continued, split, joined or retired.
 *
 * The rules, in the order they apply (DRAFT; see docs/rebuild/step4-slice.md):
 *
 *  0. A face keeps its space while its corners stand ("same-corners"): moving a corner never changes which room is which.
 *  1. Otherwise old spaces and new faces are related by overlap: an old face continues as a new one when the exact area they share is at least
 *     half of the smaller of the two (exact.ts). Sample points no longer decide anything; they only place an anchor.
 *  2. One old space, several new faces (a split): the piece named by the author keeps the space ("named-piece");
 *     otherwise the largest piece does ("largest-piece"). The others are new spaces cut from it: they inherit its use,
 *     intent and floor finish, not its name, and record `derivedFrom`.
 *  3. Several old spaces, one new face (a join): the author's named survivor ("named-survivor"); otherwise the one the
 *     others were cut from ("ancestor"); otherwise the largest ("largest-space"); ties by id. The others are retired,
 *     `mergedInto` the survivor; their ids are never reused.
 *  4. A face with no old space is new ("new-face"): a space with use `unassigned`. An old space with no face ends, or, when the
 *     place it stood in is now inside a face that keeps its own space, is joined into that space.
 *  5. The anchor of a continued space stays where it is while it is still strictly inside the face (inside its outer ring and
 *     outside its holes); otherwise it is the face's first interior sample.
 *
 * Holes. A face is its outer ring and its holes, but its name is the outer ring's corners alone (rule 0), so a hole appearing
 * or disappearing never changes which room is which: the room keeps its space, and the transaction writes a `reshape` row
 * (rule `same-corners`) saying so. Walls added inside a room that close into a ring give the room a hole and the ring's inside
 * a new space (rule 4); taking the ring away gives the room its floor back and joins the space that stood inside the ring into
 * it (rule 4, `same-corners`). Joining two faces by a wall between their rings changes the outer ring: the old room and the new
 * face are one room by overlap (rule 1), and the row is a `reshape` too.
 *
 * Voids. A space that stands up through the storey above (`span`) also stands in a face there, by `spanAnchor`. That face is
 * claimed first: by the same corners, or, when the void is new or its place was just set, by the face the place is in (unless a room
 * stands there). If the corners are gone the void is not given another face, the check finds two spaces in one face or none, and the
 * transaction is refused, because a void whose upper edge is gone is not a void.
 * A room cut from a void is an ordinary room (intent `covered`).
 */
import type { Ctx } from "./context";
import { inFace, type Face } from "./faces";
import { cmp, overlapArea, q } from "./exact";
import type { P } from "./geometry";
import type { Lineage, Space, SpaceId, StoreyId } from "./schema/shapes";

const inside = (p: P, face: Face): boolean => inFace(face, p);

/**
 * Does an old face continue as a new one, when their corners differ? Yes when the exact area they share is at least half of the smaller of the two.
 * (Exact: see exact.ts. Sample points no longer decide anything; they are only where an anchor goes, rule 5.)
 */
function continues(old: Face, now: Face): boolean {
  const box = (f: Face) => ({ x0: Math.min(...f.outline.map((p) => p.x)), x1: Math.max(...f.outline.map((p) => p.x)), y0: Math.min(...f.outline.map((p) => p.y)), y1: Math.max(...f.outline.map((p) => p.y)) });
  const a = box(old);
  const b = box(now);
  if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) return false;
  const shared = overlapArea([old.outline, ...old.holes.map((h) => h.outline)], [now.outline, ...now.holes.map((h) => h.outline)]);
  // Areas are kept doubled: shared >= smaller / 2  <=>  shared * 4 >= twice the smaller.
  return cmp(q(shared.n * BigInt(4), shared.d), q(Math.min(old.area2, now.area2))) >= 0;
}

type Draft = Omit<Lineage, "id">;

export function reconcile(ctx: Ctx, storey: StoreyId): void {
  const before = ctx.baseFaces(storey).faces;
  const after = ctx.faces(storey).faces;
  const all = ctx.draft.all("spaces").sort((a, b) => (a.id < b.id ? -1 : 1));
  const spaces = all.filter((s) => s.storey === storey);
  const records: Draft[] = [];
  const claimed = new Set<string>();

  // Voids standing up into this storey keep their face here before anything else is decided. A void that is new, or whose place here
  // was just changed, has the face its place is in now (so a ring of guards and the void inside it can be set in one transaction and
  // make no stray space), unless a room already stands in that face: a void never takes a room's face from it, and the check then says
  // the face is shared. One that is unchanged keeps its face by the same corners and by nothing else: if the corners are gone, so is
  // the face, and the check refuses the transaction.
  for (const v of all.filter((s) => s.span === storey && s.spanAnchor)) {
    const was = ctx.base.spaces[v.id];
    const changed = !was || was.span !== v.span || was.spanAnchor?.x !== v.spanAnchor!.x || was.spanAnchor?.y !== v.spanAnchor!.y;
    let target: Face | undefined;
    if (changed) {
      target = after.find((f) => inside(v.spanAnchor!, f));
      // A face that already existed with a room in it is that room's. A face that is new (the inside of a ring of guards drawn in this very
      // transaction) is free, whatever stands where its walls now are: the rooms that were there are placed by the rules below.
      if (target && before.some((f) => f.key === target!.key) && spaces.some((s) => inside(s.anchor, target!))) target = undefined;
    } else {
      const old = before.find((f) => inside(v.spanAnchor!, f));
      target = old && after.find((f) => f.key === old.key);
    }
    if (!target) continue;
    claimed.add(target.key);
    if (!inside(v.spanAnchor!, target)) ctx.draft.set("spaces", { ...v, spanAnchor: (target.samples[0] ?? v.spanAnchor!) as Space["anchor"] });
  }

  // Which old face each space sat on.
  const oldFaceOf = new Map<SpaceId, Face>();
  for (const s of spaces) {
    const f = before.find((face) => inside(s.anchor, face));
    if (f) oldFaceOf.set(s.id, f);
  }
  const areaOf = (s: Space): number => oldFaceOf.get(s.id)?.area2 ?? 0;
  const bySize = (a: Space, b: Space): number => areaOf(b) - areaOf(a) || (a.id < b.id ? -1 : 1);

  // Rule 0: the same corners, the same room.
  const placed = new Map<SpaceId, Face>();
  const spaceOfFace = new Map<string, Space>();
  for (const s of spaces) {
    const old = oldFaceOf.get(s.id);
    const same = old && !claimed.has(old.key) ? after.find((f) => f.key === old.key) : undefined;
    if (!same) continue;
    placed.set(s.id, same);
    claimed.add(same.key);
    let kept = s;
    if (!inside(s.anchor, same)) {
      kept = { ...s, anchor: (same.samples[0] ?? s.anchor) as Space["anchor"] };
      ctx.draft.set("spaces", kept);
    }
    spaceOfFace.set(same.key, kept);
    // Walls inside the room that closed into a ring, or a ring taken away: the room is the room, and says its shape changed.
    if (old!.shape !== same.shape) {
      records.push({ tx: ctx.tx.id, storey, kind: "reshape", from: [s.id], to: [s.id], rule: "same-corners" });
      ctx.note("space.reshaped", `spaces/${s.id}`, { holes: same.holes.length, before: old!.holes.length });
    }
  }

  const freeOld = spaces.filter((s) => !placed.has(s.id));
  const freeNew = after.filter((f) => !claimed.has(f.key));

  // Rule 1: who overlaps whom.
  const from = new Map<string, Space[]>();
  for (const f of freeNew) {
    from.set(
      f.key,
      freeOld.filter((s) => {
        const old = oldFaceOf.get(s.id);
        return old ? continues(old, f) : inside(s.anchor, f);
      }),
    );
  }

  const keeps = ctx.keepPieceAt.get(storey) ?? [];
  const named = (f: Face): boolean => keeps.some((p) => inside(p, f));
  const order = [...freeNew].sort((a, b) => Number(named(b)) - Number(named(a)) || b.area2 - a.area2 || (a.key < b.key ? -1 : 1));

  const winnerOf = new Map<string, { space: Space; rule: Lineage["rule"] }>();
  const children = new Map<SpaceId, SpaceId[]>();
  const takenBy = new Set<SpaceId>();
  const joinedWinners = new Set<SpaceId>();

  for (const face of order) {
    const olds = from.get(face.key)!;
    const free = olds.filter((s) => !takenBy.has(s.id));
    if (olds.length === 0) {
      const child = makeSpace(ctx, storey, face, null);
      placed.set(child.id, face);
      winnerOf.set(face.key, { space: child, rule: "new-face" });
      spaceOfFace.set(face.key, child);
      records.push({ tx: ctx.tx.id, storey, kind: "begin", from: [], to: [child.id], rule: "new-face" });
      continue;
    }
    if (free.length === 0) {
      // Every old space this piece grew from already keeps a bigger piece: this one is cut from the best of them.
      const parent = [...olds].sort(bySize)[0]!;
      const child = makeSpace(ctx, storey, face, parent);
      placed.set(child.id, face);
      winnerOf.set(face.key, { space: child, rule: "largest-piece" });
      spaceOfFace.set(face.key, child);
      children.set(parent.id, [...(children.get(parent.id) ?? []), child.id]);
      ctx.note("space.split", `spaces/${child.id}`, { from: parent.id });
      continue;
    }
    const chosen = free.find((s) => ctx.survivors.has(s.id));
    const ancestor = free.find((s) => olds.every((o) => o.id === s.id || descends(ctx, o, s.id)));
    const winner = chosen ?? (olds.length > 1 ? ancestor : undefined) ?? [...free].sort(bySize)[0]!;
    const rule: Lineage["rule"] = chosen ? "named-survivor" : olds.length > 1 ? (ancestor ? "ancestor" : "largest-space") : named(face) ? "named-piece" : "largest-piece";
    placed.set(winner.id, face);
    takenBy.add(winner.id);
    winnerOf.set(face.key, { space: winner, rule });
    const anchored = inside(winner.anchor, face);
    const kept = anchored ? winner : { ...winner, anchor: (face.samples[0] ?? winner.anchor) as Space["anchor"] };
    ctx.draft.set("spaces", kept);
    spaceOfFace.set(face.key, kept);
    const losers = olds.filter((s) => s.id !== winner.id);
    if (losers.length > 0) {
      joinedWinners.add(winner.id);
      records.push({ tx: ctx.tx.id, storey, kind: "join", from: olds.map((s) => s.id), to: [winner.id], rule });
      ctx.note("space.joined", `spaces/${winner.id}`, { from: losers.map((l) => l.id).join(",") });
    }
  }

  for (const [parent, kids] of children) {
    const rule = winnerOfSpace(winnerOf, parent)?.rule ?? "largest-piece";
    records.push({ tx: ctx.tx.id, storey, kind: "split", from: [parent], to: [parent, ...kids], rule: rule === "named-survivor" ? "largest-piece" : rule });
  }

  // A room that kept only part of what it grew from by overlap, with nothing cut from it and nothing joined to it, has been reshaped.
  for (const [faceKey, w] of winnerOf) {
    if (w.rule === "new-face" || children.has(w.space.id) || joinedWinners.has(w.space.id)) continue;
    const old = oldFaceOf.get(w.space.id);
    if (old && old.key !== faceKey) {
      records.push({ tx: ctx.tx.id, storey, kind: "reshape", from: [w.space.id], to: [w.space.id], rule: w.rule });
      ctx.note("space.reshaped", `spaces/${w.space.id}`, { holes: after.find((f) => f.key === faceKey)?.holes.length ?? 0, before: old.holes.length });
    }
  }

  // Rules 3 and 4: whatever was not placed is retired, into the room that now stands where it stood.
  for (const s of freeOld) {
    if (takenBy.has(s.id)) continue;
    const face = order.find((f) => (from.get(f.key) ?? []).some((c) => c.id === s.id));
    let mergedInto = face ? (winnerOf.get(face.key)?.space.id ?? null) : null;
    if (!mergedInto) {
      // Its own face is gone, but the place it stood in may be inside a face that kept its space (a ring of walls taken away).
      const holder = after.find((f) => inside(s.anchor, f));
      const keeper = holder && spaceOfFace.get(holder.key);
      if (keeper && keeper.id !== s.id) {
        mergedInto = keeper.id;
        records.push({ tx: ctx.tx.id, storey, kind: "join", from: [keeper.id, s.id], to: [keeper.id], rule: "same-corners" });
        ctx.note("space.joined", `spaces/${keeper.id}`, { from: s.id });
      }
    }
    const current = ctx.draft.get("spaces", s.id) ?? s;
    ctx.draft.delete("spaces", s.id);
    ctx.draft.set("retired", { ...current, retiredBy: ctx.tx.id, mergedInto: mergedInto as SpaceId | null });
    ctx.note("space.retired", `spaces/${s.id}`, { mergedInto: mergedInto ?? "" });
    if (!mergedInto) records.push({ tx: ctx.tx.id, storey, kind: "end", from: [s.id], to: [], rule: "face-gone" });
  }

  records.forEach((r, i) => ctx.draft.set("lineage", { ...r, id: `${ctx.tx.id}.${storey}.${i}` }));
}

/**
 * A zone follows its rooms as a roof does: a room that was joined into another is replaced by the one that survived, a room cut in this transaction from one the zone named is in it, and a room
 * that ended is out; a zone with no room left ends.
 */
export function followZones(ctx: Ctx): void {
  const spaces = ctx.doc.spaces;
  const retired = ctx.doc.retired;
  for (const zone of ctx.draft.all("zones").sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const next = new Set<string>();
    for (const id of zone.spaces) {
      if (spaces[id]) next.add(id);
      else {
        const into = retired[id]?.mergedInto;
        if (into && spaces[into]) next.add(into);
      }
    }
    const named = new Set<string>(zone.spaces);
    for (let again = true; again; ) {
      again = false;
      for (const s of Object.values(spaces)) {
        if (ctx.base.spaces[s.id] || !s.derivedFrom || !named.has(s.derivedFrom) || named.has(s.id)) continue;
        named.add(s.id);
        next.add(s.id);
        again = true;
      }
    }
    const sorted = [...next].sort();
    if (sorted.join() === [...zone.spaces].sort().join()) continue;
    if (sorted.length === 0) {
      ctx.draft.delete("zones", zone.id);
      ctx.note("zone.ended", `zones/${zone.id}`, {});
      continue;
    }
    ctx.draft.set("zones", { ...zone, spaces: sorted as never });
    ctx.note("zone.followed", `zones/${zone.id}`, { rooms: sorted.length });
  }
}

function winnerOfSpace(winnerOf: Map<string, { space: Space; rule: Lineage["rule"] }>, id: SpaceId): { rule: Lineage["rule"] } | undefined {
  return [...winnerOf.values()].find((w) => w.space.id === id);
}

function makeSpace(ctx: Ctx, storey: StoreyId, face: Face, parent: Space | null): Space {
  const id = ctx.fresh("space") as SpaceId;
  const space: Space = {
    id,
    storey,
    name: "",
    use: parent?.use ?? "unassigned",
    // A room cut from a void is an ordinary room.
    intent: parent?.intent === "void" ? "covered" : (parent?.intent ?? "covered"),
    floorFinish: parent?.floorFinish ?? null,
    // A room cut from another is finished as it is (v1.5).
    ...(parent?.finishes ? { finishes: structuredClone(parent.finishes) } : {}),
    anchor: (face.samples[0] ?? { x: 0, y: 0 }) as Space["anchor"],
    derivedFrom: parent?.id ?? null,
  };
  ctx.draft.set("spaces", space);
  ctx.note("space.created", `spaces/${id}`, { derivedFrom: parent?.id ?? "" });
  return space;
}

function descends(ctx: Ctx, s: Space, ancestor: SpaceId): boolean {
  for (let cur: Space | undefined = s, guard = 0; cur && guard < 64; guard++) {
    if (cur.derivedFrom === ancestor) return true;
    cur = cur.derivedFrom ? (ctx.draft.get("spaces", cur.derivedFrom) ?? ctx.draft.get("retired", cur.derivedFrom)) : undefined;
  }
  return false;
}

/**
 * A roof names the spaces it covers, and the spaces change: one is joined into another, one is cut from another, one ends. Whatever a roof named follows them, so a
 * roof is never left covering a space that is gone or leaving a room cut out of a covered room bare: a retired space is replaced by the one it was merged into; a
 * room cut from a covered room is covered by the same roof; a space that is open to the sky now, or no longer stands on the roof's storey (a void that ended), is dropped;
 * a roof left with no space ends. (A space that begins on its own is covered by no roof until one names it.)
 */
export function followRoofs(ctx: Ctx): void {
  const spaces = ctx.doc.spaces;
  const retired = ctx.doc.retired;
  for (const roof of ctx.draft.all("roofs").sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const next = new Set<string>();
    for (const id of roof.spaces) {
      const s = spaces[id];
      // A space that no longer stands on the roof's storey or up into it (a void that ended), or that is now open to the sky, is no longer under the roof.
      // Only a space this roof covered before the transaction is dropped for that: a roof that names an open space in the same transaction is refused by the check, not quietly corrected.
      if (s) {
        const qualifies = (s.storey === roof.storey || s.span === roof.storey) && s.intent !== "open-to-sky";
        if (qualifies || !ctx.base.roofs[roof.id]?.spaces.includes(id)) next.add(id);
      } else {
        const into = retired[id]?.mergedInto;
        if (into && spaces[into]) next.add(into);
      }
    }
    // Rooms cut, in this transaction, from a space the roof named (or from one of its cut-off pieces).
    const named = new Set<string>(roof.spaces);
    for (let again = true; again; ) {
      again = false;
      for (const s of Object.values(spaces)) {
        if (ctx.base.spaces[s.id] || !s.derivedFrom || !named.has(s.derivedFrom) || named.has(s.id)) continue;
        if (s.storey !== roof.storey && s.span !== roof.storey) continue;
        named.add(s.id);
        next.add(s.id);
        again = true;
      }
    }
    const sorted = [...next].sort();
    if (sorted.join() === [...roof.spaces].sort().join()) continue;
    if (sorted.length === 0) {
      ctx.draft.delete("roofs", roof.id);
      ctx.note("roof.ended", `roofs/${roof.id}`, {});
      continue;
    }
    const was = new Set(roof.spaces);
    ctx.draft.set("roofs", { ...roof, spaces: sorted as never });
    ctx.note("roof.followed", `roofs/${roof.id}`, { added: sorted.filter((x) => !was.has(x)).length, dropped: roof.spaces.filter((x) => !next.has(x)).length });
  }
}

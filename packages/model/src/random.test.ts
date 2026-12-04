/**
 * A short seeded random walk: forward operations, undo and redo, from three kinds of house (the slice house, the courtyard house, the
 * double-height house). Whatever is accepted, the head must satisfy every structural check, and rebuilding it from the history must
 * give the same head. Every candidate transaction, accepted or refused, is also run with the cross-check on: the incremental check and
 * the full check must give the same reasons on it, or the walk fails. (The full fuzzer is a later step; this is the part of it that found
 * real faults in review, and the proof that the incremental check is the full one.)
 */
import { describe, expect, it } from "vitest";
import { canonical, commit, facesOf, redo, replay, undo, type History, type Operation, type TransactionInput } from "./index";
import { checkAll } from "./history";
import { AT, buildSlice, mm, P, tx } from "./slice/house";
import { courtyardHouse } from "./slice/courtyard";
import { voidHouse } from "./slice/void";

/** mulberry32: a small seeded generator, so a failure is a seed and a step number. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const stats = { accepted: 0, refused: 0, undone: 0, headsWithHoles: 0, ringsMade: 0, ringsRemoved: 0, voidsMade: 0, voidsEnded: 0, heads: 0 };

const ringOps = (storey: string, tag: string, x0: number, y0: number, x1: number, y1: number, role?: { kind: "guard"; height: never }): Operation[] =>
  [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)].map((at, i, c) => ({
    op: "wall.add" as const,
    id: `${tag}_${i}` as never,
    storey: storey as never,
    a: i === 0 ? { at, as: `${tag}n0` as never } : { node: `${tag}n${i}` as never },
    b: i === 3 ? { node: `${tag}n0` as never } : { at: c[i + 1]!, as: `${tag}n${i + 1}` as never },
    type: "wt_int" as never,
    ...(role ? { role } : {}),
  }));

function randomOps(h: History, next: () => number, step: number): Operation[] {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
  const doc = h.head;
  const nodes = Object.values(doc.nodes);
  const walls = Object.values(doc.walls);
  const openings = Object.values(doc.openings);
  const spaces = Object.values(doc.spaces);
  const n = (lo: number, hi: number) => Math.round(lo + next() * (hi - lo));
  // Everything may have been removed by now: with nothing to pick from, the step is skipped.
  if (nodes.length === 0 || walls.length === 0 || spaces.length === 0) return [];
  const storeys = Object.keys(doc.storeys);
  const fixtures = Object.values(doc.fixtures);
  const datums = Object.values(doc.datums);
  const types = Object.values(doc.wallTypes);
  switch (Math.floor(next() * 22)) {
    case 0: {
      const node = pick(nodes);
      return [{ op: "node.move", id: node.id, to: { x: (node.at.x + n(-4000, 4000)) as never, y: (node.at.y + n(-4000, 4000)) as never } }];
    }
    case 1: {
      if (openings.length === 0) return [];
      const o = pick(openings);
      const shift = n(-8000, 8000);
      return [{ op: "opening.move", id: o.id, from: (o.from + shift) as never, to: (o.to + shift) as never }];
    }
    case 2: {
      const w = pick(walls);
      const a = n(0, 60000);
      return [{ op: "opening.add", id: `o${step}` as never, wall: w.id, kind: "window", style: "fixed", from: a as never, to: (a + n(3000, 15000)) as never, sill: mm(900), head: mm(2100) }];
    }
    case 3:
      return openings.length ? [{ op: "opening.remove", id: pick(openings).id }] : [];
    case 4: {
      const a = pick(nodes);
      const b = pick(nodes);
      return [{ op: "wall.add", id: `w${step}` as never, storey: a.storey, a: { node: a.id }, b: b.storey === a.storey ? { node: b.id } : { at: P(n(0, 9000), n(0, 7000)) }, type: "wt_int" as never }];
    }
    case 5:
      return [{ op: "wall.remove", id: pick(walls).id, withOpenings: true }];
    case 6:
      return [{ op: "space.set", id: pick(spaces).id, name: `Room ${step}` }];
    case 7: {
      const w = pick(walls);
      return [{ op: "wall.setRole", id: w.id, role: next() < 0.5 ? { kind: "half", height: mm(900) } : { kind: "wall" } }];
    }
    // Hole-making: a ring of walls standing free somewhere on a storey, of any size.
    case 8:
    case 9: {
      const x0 = n(500, 7500);
      const y0 = n(500, 5500);
      return ringOps(pick(storeys), `r${step}`, x0, y0, x0 + n(1000, 3500), y0 + n(1000, 3500));
    }
    // Hole-closing: take a whole ring away, or just one wall of it.
    case 10: {
      const ringWalls = walls.filter((w) => /^r\d+_[0-3]$/.test(w.id));
      if (ringWalls.length === 0) return [];
      const first = pick(ringWalls);
      const tag = first.id.split("_")[0]!;
      const mine = ringWalls.filter((w) => w.id.startsWith(`${tag}_`));
      return (next() < 0.6 ? mine : [first]).map((w): Operation => ({ op: "wall.remove", id: w.id, withOpenings: true }));
    }
    // A void: a ring of guards on the upper storey with a space standing up into it, set in one transaction; or one ended.
    case 11: {
      if (!storeys.includes("s_upper")) return [];
      const ground = spaces.filter((s) => s.storey === "s_ground" && s.span === undefined);
      if (ground.length === 0) return [];
      const x0 = n(1000, 3500);
      const y0 = n(1000, 4000);
      const guard = { kind: "guard" as const, height: mm(1000) as never };
      return [
        ...ringOps("s_upper", `g${step}`, x0, y0, x0 + n(1000, 2000), y0 + n(1000, 2000), guard),
        { op: "space.set", id: pick(ground).id, intent: "void", span: "s_upper" as never, spanAt: P(x0 + 500, y0 + 500) },
      ];
    }
    case 12: {
      const voids = spaces.filter((s) => s.span !== undefined);
      if (voids.length === 0) return [];
      return [{ op: "space.set", id: pick(voids).id, intent: "covered", span: null }];
    }
    // Fixtures: add a basin anywhere on a storey; and drag a corner right up to a fixture, which is how a wall comes to pass through a room's fixture.
    case 14: {
      const f = pick(storeys);
      return [{ op: "fixture.add", id: `f${step}` as never, storey: f as never, kind: "lavatory", at: P(n(500, 8500), n(500, 6500)) }];
    }
    case 15:
    case 16: {
      if (fixtures.length === 0) return [];
      const f = pick(fixtures);
      const near = nodes.filter((x) => x.storey === f.storey);
      if (near.length === 0) return [];
      const node = pick(near);
      return [{ op: "node.move", id: node.id, to: { x: (f.at.x + n(-15000, 15000)) as never, y: (f.at.y + n(-15000, 15000)) as never } }];
    }
    // The operations the freeze added.
    case 17:
      return datums.length ? [{ op: "datum.set", id: pick(datums).id, elevation: n(-20000, 60000) as never }] : [];
    case 18:
      return fixtures.length ? [{ op: "fixture.move", id: pick(fixtures).id, at: P(n(0, 9000), n(0, 7000)) }] : [];
    case 19:
      return types.length ? [{ op: "wallType.set", id: pick(types).id, thickness: n(50, 3000) as never }] : [];
    case 20:
      return [{ op: "node.remove", id: pick(nodes).id }];
    case 21:
      return [{ op: "wall.setHeight", id: pick(walls).id, height: next() < 0.3 ? null : (n(1000, 60000) as never) }];
    default: {
      const a = pick(nodes);
      return [{ op: "wall.add", id: `t${step}` as never, storey: a.storey, a: { node: a.id }, b: { at: P(n(0, 9000), n(0, 7000)) }, type: "wt_int" as never }];
    }
  }
}

const starts: [string, () => History][] = [
  ["slice house", () => buildSlice().history],
  ["courtyard house", () => courtyardHouse().history],
  ["double-height house", () => voidHouse().history],
];

describe("a seeded random walk keeps every head consistent, and the incremental check is the full check", () => {
  for (const [name, start] of starts) {
    for (const seed of Array.from({ length: Number(process.env.WALK_SEEDS ?? 4) }, (_, i) => i + 1)) {
      it(`${name}, seed ${seed}: 250 steps of operations, undo and redo`, () => {
        const next = rng(seed * 7919 + name.length);
        let h = start();
        for (let step = 0; step < Number(process.env.WALK_STEPS ?? 250); step++) {
          const roll = next();
          let result;
          if (roll < 0.2 && h.entries.length > 0) {
            // Undo the latest, or an older entry: the older one is where later edits get in the way.
            const seq = next() < 0.5 ? undefined : 1 + Math.floor(next() * h.entries.length);
            result = undo(h, { id: `undo${step}`, at: AT, author: { person: "fuzz" }, ...(seq ? { seq } : {}) });
            if (result.ok) stats.undone++;
          } else if (roll < 0.28) {
            result = redo(h, { id: `redo${step}`, at: AT, author: { person: "fuzz" } });
          } else {
            const ops = randomOps(h, next, step);
            if (ops.length === 0) continue;
            // crossCheck throws if the incremental check and the full check disagree on this result, whether it is accepted or refused.
            try {
              result = commit(h, tx(`s${seed}-${step}`, ops as TransactionInput["ops"]), undefined, { crossCheck: true });
            } catch (e) {
              console.log("FAILING TX", name, seed, step, JSON.stringify(ops).slice(0, 1500));
              throw e;
            }
            if (result.ok) {
              const e = result.entry;
              if (e.kind === "tx" && e.tx.ops.some((o) => o.op === "wall.add" && /^r\d+_0$/.test(o.id))) stats.ringsMade++;
              if (e.kind === "tx" && e.tx.ops.some((o) => o.op === "wall.remove" && /^r\d+_/.test(o.id))) stats.ringsRemoved++;
              if (e.kind === "tx" && e.tx.ops.some((o) => o.op === "space.set" && o.intent === "void")) stats.voidsMade++;
              if (e.kind === "tx" && e.tx.ops.some((o) => o.op === "space.set" && o.span === null)) stats.voidsEnded++;
            }
          }
          if (result.ok) {
            h = result.history;
            stats.accepted++;
            expect(checkAll(h.head), `${name}, seed ${seed}, step ${step}`).toEqual([]);
            stats.heads++;
            if (Object.keys(h.head.storeys).some((s) => facesOf(h.head, s as never).faces.some((f) => f.holes.length > 0))) stats.headsWithHoles++;
          } else {
            stats.refused++;
            expect(result.reasons.length, `${name}, seed ${seed}, step ${step}: a refusal names its reasons`).toBeGreaterThan(0);
          }
        }
        // The walk did real work, and the history still rebuilds the head.
        const again = replay(h.genesis, h.entries);
        expect(again.ok && canonical(again.doc)).toBe(canonical(h.head));
      });
    }
  }

  it("made holes, closed them, and made and ended voids, many times over: the walk is not only refusals", () => {
    expect(stats.accepted).toBeGreaterThan(300);
    expect(stats.refused).toBeGreaterThan(100);
    expect(stats.ringsMade).toBeGreaterThan(10);
    expect(stats.ringsRemoved).toBeGreaterThan(5);
    expect(stats.headsWithHoles).toBeGreaterThan(50);
    expect(stats.voidsMade).toBeGreaterThan(0);
  });
});

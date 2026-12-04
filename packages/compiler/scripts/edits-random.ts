/**
 * Random edits of a house, as transactions on the model's public operations: what the incremental compile is tried against, and what the incremental bench replays. A walk
 * keeps what the model accepts (a refused edit is skipped, as the model's own fuzzer does) and now and then undoes or redoes, so the patches of undo are covered too.
 */
import { CATALOGUE, commit, redo, undo, type Doc, type History, type Patch, type TransactionInput } from "@hearth/model";

const AT = "2026-11-12T10:00:00.000Z";

/** A small seeded generator (mulberry32): the same seed, the same walk. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const int = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const mm = (n: number) => Math.round(n * 10);
const sorted = <T extends { id: string }>(o: Record<string, T>): T[] => Object.values(o).sort((a, b) => (a.id < b.id ? -1 : 1));

/** One random transaction (1 to 3 operations) for the document, or null if the draw found nothing to do. */
/** `objects`: also draw furniture and plumbing fixtures (six more kinds of edit, after the others, so that a walk without them is the walk it always was). */
export function randomTransaction(doc: Doc, r: () => number, id: string, objects = false): TransactionInput | null {
  const ops: unknown[] = [];
  const n = int(r, 1, 3);
  const walls = sorted(doc.walls);
  const nodes = sorted(doc.nodes);
  const openings = sorted(doc.openings);
  for (let k = 0; k < n; k++) {
    const kind = int(r, 0, objects ? 27 : 21);
    const wall = walls.length ? pick(r, walls) : undefined;
    switch (kind) {
      case 0:
      case 1:
      case 2: {
        const node = nodes.length ? pick(r, nodes) : undefined;
        if (node) ops.push({ op: "node.move", id: node.id, to: { x: node.at.x + mm(int(r, -4, 4) * 50), y: node.at.y + mm(int(r, -4, 4) * 50) } });
        break;
      }
      case 3:
        if (wall && Object.keys(doc.wallTypes).length > 1) ops.push({ op: "wall.setType", id: wall.id, type: pick(r, sorted(doc.wallTypes)).id });
        break;
      case 4: {
        const t = sorted(doc.wallTypes);
        if (t.length) ops.push({ op: "wallType.set", id: pick(r, t).id, thickness: mm(pick(r, [100, 120, 150, 200, 250])) });
        break;
      }
      case 5:
        if (wall) ops.push({ op: "wall.setHeight", id: wall.id, height: r() < 0.3 ? null : mm(int(r, 24, 34) * 100) });
        break;
      case 6:
        if (wall) ops.push({ op: "wall.setRole", id: wall.id, role: pick(r, [{ kind: "wall" }, { kind: "half", height: mm(1000) }, { kind: "counter", height: mm(900) }, { kind: "soft" }, { kind: "guard", height: mm(1000) }]) });
        break;
      case 7:
      case 8:
        if (wall) {
          const a = doc.nodes[wall.a]!.at;
          const b = doc.nodes[wall.b]!.at;
          const len = Math.hypot(a.x - b.x, a.y - b.y);
          const from = int(r, 3, Math.max(4, Math.floor(len / 10) - 12)) * 10;
          const door = r() < 0.5;
          ops.push({ op: "opening.add", id: `${id}.o${k}`, wall: wall.id, kind: door ? "door" : "window", style: door ? "single" : "casement", from, to: from + mm(door ? 900 : 1200), sill: door ? 0 : mm(900), head: mm(2100), swing: r() < 0.5 ? "left" : "right" });
        }
        break;
      case 9:
        if (openings.length) {
          const o = pick(r, openings);
          const shift = mm(int(r, -4, 4) * 100);
          ops.push({ op: "opening.move", id: o.id, from: o.from + shift, to: o.to + shift });
        }
        break;
      case 10:
        if (openings.length) ops.push({ op: "opening.remove", id: pick(r, openings).id });
        break;
      case 11:
        if (wall) ops.push({ op: "wall.remove", id: wall.id, withOpenings: true });
        break;
      case 12: {
        // a new wall from a corner, straight along an axis
        const node = nodes.length ? pick(r, nodes) : undefined;
        const type = Object.keys(doc.wallTypes)[0];
        if (node && type) {
          const d = mm(int(r, 8, 40) * 100);
          const horizontal = r() < 0.5;
          const sign = r() < 0.5 ? -1 : 1;
          ops.push({ op: "wall.add", id: `${id}.w${k}`, storey: node.storey, a: { node: node.id }, b: { at: { x: node.at.x + (horizontal ? sign * d : 0), y: node.at.y + (horizontal ? 0 : sign * d) } }, type });
        }
        break;
      }
      case 13: {
        const d = pick(r, sorted(doc.datums));
        if (d) ops.push({ op: "datum.set", id: d.id, elevation: d.elevation + mm(int(r, -2, 2) * 100) });
        break;
      }
      case 14: {
        const roofs = sorted(doc.roofs);
        if (roofs.length) {
          const roof = pick(r, roofs);
          ops.push({ op: "roof.set", id: roof.id, storey: roof.storey, form: pick(r, ["gable", "hip", "shed", "flat"] as const), pitch: pick(r, [0, 300, 500, 700]), overhang: mm(pick(r, [0, 300, 450, 600])), spaces: roof.spaces });
        }
        break;
      }
      case 16: {
        // a post beside a corner
        const node = nodes.length ? pick(r, nodes) : undefined;
        if (node) ops.push({ op: "post.add", id: `${id}.p${k}`, storey: node.storey, at: { x: node.at.x + mm(int(r, 5, 30) * 100), y: node.at.y + mm(int(r, 5, 30) * 100) }, size: mm(pick(r, [89, 140, 190])), material: pick(r, ["timber", "steel"] as const) });
        break;
      }
      case 17:
      case 18: {
        const posts = sorted(doc.posts);
        if (posts.length) {
          const p = pick(r, posts);
          if (kind === 17) ops.push(r() < 0.5 ? { op: "post.set", id: p.id, at: { x: p.at.x + mm(int(r, -4, 4) * 100), y: p.at.y + mm(int(r, -4, 4) * 100) } } : { op: "post.set", id: p.id, size: mm(pick(r, [89, 140, 190, 240])) });
          else ops.push({ op: "post.remove", id: p.id });
        }
        break;
      }
      case 19: {
        // a beam between two corners of a storey, resting on a full wall at each
        const a = nodes.length ? pick(r, nodes) : undefined;
        const same = a ? nodes.filter((n) => n.storey === a.storey && n.id !== a.id) : [];
        const b = same.length ? pick(r, same) : undefined;
        const wallAt = (n: string) => walls.find((w) => (w.a === n || w.b === n) && w.role.kind === "wall");
        const wa = a && wallAt(a.id);
        const wb = b && wallAt(b.id);
        if (a && b && wa && wb) ops.push({ op: "beam.add", id: `${id}.b${k}`, storey: a.storey, a: a.at, b: b.at, width: mm(pick(r, [89, 140])), depth: mm(pick(r, [200, 300])), material: pick(r, ["timber", "steel", "lvl"] as const), supports: [{ wall: wa.id }, { wall: wb.id }] });
        break;
      }
      case 20:
      case 21: {
        const beams = sorted(doc.beams);
        if (beams.length) {
          const b = pick(r, beams);
          if (kind === 20) ops.push({ op: "beam.set", id: b.id, depth: mm(pick(r, [200, 250, 300, 360])) });
          else ops.push({ op: "beam.remove", id: b.id });
        }
        break;
      }
      case 22: {
        // a fixture near a corner
        const node = nodes.length ? pick(r, nodes) : undefined;
        if (node) ops.push({ op: "fixture.add", id: `${id}.x${k}`, storey: node.storey, kind: pick(r, Object.keys(CATALOGUE).sort()), at: { x: node.at.x + mm(int(r, 5, 30) * 100), y: node.at.y + mm(int(r, 5, 30) * 100) }, rotation: pick(r, [0, 90, 180, 270]) });
        break;
      }
      case 23: {
        const fixtures = sorted(doc.fixtures);
        if (fixtures.length) {
          const f = pick(r, fixtures);
          ops.push(r() < 0.7 ? { op: "fixture.move", id: f.id, at: { x: f.at.x + mm(int(r, -4, 4) * 100), y: f.at.y + mm(int(r, -4, 4) * 100) } } : { op: "fixture.remove", id: f.id });
        }
        break;
      }
      case 24:
      case 25: {
        // a piece of furniture near a corner
        const node = nodes.length ? pick(r, nodes) : undefined;
        if (node) ops.push({ op: "furnishing.add", id: `${id}.f${k}`, storey: node.storey, kind: pick(r, ["sofa-3", "bed-queen", "dining-table-4", "wall-cabinet", "rug", "wardrobe"] as const), at: { x: node.at.x + mm(int(r, 8, 30) * 100), y: node.at.y + mm(int(r, 8, 30) * 100) }, rotation: pick(r, [0, 90, 180, 270]), width: mm(pick(r, [900, 1600, 2000])), depth: mm(pick(r, [450, 900, 1500])), height: mm(pick(r, [500, 800])), elevation: pick(r, [0, 0, mm(1400)]) });
        break;
      }
      case 26:
      case 27: {
        const furn = sorted(doc.furnishings);
        if (furn.length) {
          const f = pick(r, furn);
          if (kind === 26) ops.push(r() < 0.5 ? { op: "furnishing.set", id: f.id, at: { x: f.at.x + mm(int(r, -4, 4) * 100), y: f.at.y + mm(int(r, -4, 4) * 100) } } : { op: "furnishing.set", id: f.id, rotation: pick(r, [0, 45, 90, 180, 270].filter((d) => d !== f.rotation)) });
          else ops.push({ op: "furnishing.remove", id: f.id });
        }
        break;
      }
      default: {
        const spaces = sorted(doc.spaces);
        if (spaces.length) {
          const s = pick(r, spaces);
          ops.push({ op: "space.set", id: s.id, name: `${s.name || "Room"}.`.slice(0, 40), intent: s.intent === "void" ? undefined : pick(r, ["covered", "covered", "open-to-sky"] as const) });
        }
      }
    }
  }
  if (ops.length === 0) return null;
  // `undefined` fields are not part of an operation
  return { id, at: AT, author: { person: "walk" }, ops: JSON.parse(JSON.stringify(ops)) as TransactionInput["ops"] };
}

export interface Step {
  history: History;
  /** The patch of the entry that was added. */
  patch: Patch;
  /** `tx`, `undo` or `redo`. */
  how: string;
}

/** A random walk: the steps the model accepted, from a history. `steps` draws are made; refused ones are skipped. */
export function* walk(start: History, seed: number, steps: number, objects = false): Generator<Step> {
  const r = rng(seed);
  let h = start;
  for (let i = 0; i < steps; i++) {
    const roll = r();
    if (roll < 0.08 && h.entries.length > 0) {
      const u = roll < 0.05 ? undo(h, { id: `u${seed}.${i}`, at: AT, author: { person: "walk" } }) : redo(h, { id: `r${seed}.${i}`, at: AT, author: { person: "walk" } });
      if (u.ok) {
        h = u.history;
        yield { history: h, patch: u.entry.patch, how: roll < 0.05 ? "undo" : "redo" };
      }
      continue;
    }
    const tx = randomTransaction(h.head, r, `w${seed}x${i}`, objects);
    if (!tx) continue;
    const c = commit(h, tx);
    if (!c.ok) continue;
    h = c.history;
    yield { history: h, patch: c.entry.patch, how: "tx" };
  }
}

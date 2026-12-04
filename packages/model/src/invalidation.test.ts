/**
 * The map of what an edit makes stale (`invalidated`) is complete: for every edit, every product whose canonical form is different between two full compiles of the
 * house is among the keys the map announces for that edit's patch. An incremental compile stands on exactly this claim, so it is proved here against the compiler
 * itself (the one place the model reaches into the compiler: a test, and a dev dependency).
 *
 * Three bodies of edits: random walks from the fuzzer's own generators over the three fixture houses, every accepted edit, undo and redo of them (here); the compiler's
 * thirteen real edits on the slice houses (`tools/bench/invalidation-edits.test.ts`, which may reach into the compiler's fixtures by path); and the saved bench traces
 * (`tools/bench/invalidation-replay.test.ts`).
 *
 * Posts and beams (v1.4) are not compiled yet. Their products are held to the dependence `memberInputs` states (what a compiler reads to make each: its own fields, its storey's heights, and what it rests
 * on as that stands): every member whose inputs differ has its `post/<id>` or `beam/<id>` key announced, on the same walks, which start from houses that already have a beam and a post.
 *
 * Non-local products are announced by the compiler (pipe networks, structural analysis and physical members). These are checked against its map separately.
 *
 * One rule of reading: the compiler keeps the names and uses of a storey's rooms in its `faces/<storey>` product, and the model announces them as `labels/<storey>`,
 * so a changed `faces/<storey>` is covered by either key.
 */
import { describe, expect, it } from "vitest";
import { changedKeys, compile, dirtyKeys } from "@hearth/compiler";
import { changedMembers, commit, docAt, invalidated, memberInputs, type Doc, type History } from "./index";
import { newStats, walk, type Failure } from "./fuzz";
import { buildSlice } from "./slice/house";
import { must, studio } from "./slice/lab";
import { courtyardHouse } from "./slice/courtyard";
import { voidHouse } from "./slice/void";
import { mm, P, tx } from "./slice/house";

/** Walks per starting house; a long run is `INVALIDATION_WALKS=200 pnpm --filter @hearth/model exec vitest run src/invalidation.test.ts`. */
const WALKS = Number(process.env.INVALIDATION_WALKS ?? 4);

const compilerProducts = new Set(["plumbing/building", "structure/building", "members/building", "electrical/building",
  "placements/building", "hvac/building", "routes/building", "finishes/building"]);

type Resolved = ReturnType<typeof compile>;

/** The products that changed between two documents and are not announced for the patch between them. */
export function missed(changed: ReadonlySet<string>, announced: ReadonlySet<string>): string[] {
  return [...changed].filter((k) => {
    if (announced.has(k)) return false;
    const storey = k.startsWith("faces/") ? k.slice("faces/".length) : undefined;
    return !(storey && announced.has(`labels/${storey}`));
  });
}

const compiled = new WeakMap<Doc, Resolved | null>();
/** A full compile, once per document; null for a document the compiler does not take (counted, not hidden). */
function full(doc: Doc): Resolved | null {
  if (compiled.has(doc)) return compiled.get(doc)!;
  let r: Resolved | null = null;
  try {
    r = compile(doc);
  } catch {
    r = null;
  }
  compiled.set(doc, r);
  return r;
}

/** The slice house with a beam across its living room, resting on two walls and a post, and a second beam across the first. */
function framedSlice(): History {
  const r = commit(buildSlice().history, tx("frame", [
    { op: "post.add", id: "p_living" as never, storey: "s_ground" as never, at: P(3000, 3500), size: mm(140), material: "timber" },
    { op: "beam.add", id: "b_living" as never, storey: "s_ground" as never, a: P(0, 3500), b: P(6000, 3500), width: mm(89), depth: mm(300), material: "lvl", supports: [{ wall: "g_ext_3" as never }, { wall: "g_mid" as never }, { post: "p_living" as never }] },
    { op: "beam.add", id: "b_cross" as never, storey: "s_ground" as never, a: P(3000, 3500), b: P(3000, 0), width: mm(89), depth: mm(300), material: "lvl", supports: [{ beam: "b_living" as never }, { wall: "g_ext_0" as never }] },
  ]));
  if (!r.ok) throw new Error(JSON.stringify(r.reasons));
  return r.history;
}

describe("the keys the model announces cover everything an edit changes", () => {
  it("on random walks over the three fixture houses, through every accepted edit, undo and redo", () => {
    const starts = [
      { name: "slice", history: buildSlice().history },
      { name: "slice-framed", history: framedSlice() },
      { name: "courtyard", history: courtyardHouse().history },
      { name: "double-height", history: voidHouse().history },
    ];
    let members = 0;
    let fixtureKeys = 0;
    let steps = 0;
    let withChange = 0;
    let products = 0;
    let uncompiled = 0;
    const misses: string[] = [];
    const failures: Failure[] = [];
    for (const [i, start] of starts.entries()) {
      for (let w = 0; w < WALKS; w++) {
        walk(start, 7000 + i * 31 + w, 80, newStats(), failures, () => false, (before: History, after: History) => {
          for (let seq = before.entries.length + 1; seq <= after.entries.length; seq++) {
            const prev = docAt(after, seq - 1);
            const next = docAt(after, seq);
            const a = full(prev);
            const b = full(next);
            steps++;
            if (!a || !b) {
              uncompiled++;
              continue;
            }
            const changed = changedKeys(a, b);
            if (changed.size > 0) withChange++;
            products += changed.size;
            const announced = invalidated(next, prev, after.entries[seq - 1]!.patch);
            const moved = changedMembers(prev, next);
            members += moved.size;
            fixtureKeys += [...moved].filter((k) => k.startsWith("fixture/")).length;
            const unannounced = [...moved].filter((k) => !announced.has(k));
            if (unannounced.length > 0) misses.push(`${start.name}/${7000 + i * 31 + w} entry ${seq} (${after.entries[seq - 1]!.kind}): members ${unannounced.join(", ")}`);
            // The model owns geometry keys; the compiler announces its non-local solves.
            const compilerDirty = dirtyKeys(next, prev, after.entries[seq - 1]!.patch);
            for (const key of compilerProducts) if (changed.has(key) && !compilerDirty.has(key)) misses.push(`${start.name} entry ${seq}: ${key}`);
            const lost = missed(new Set([...changed].filter((k) => !compilerProducts.has(k))), announced);
            if (lost.length > 0) misses.push(`${start.name}/${7000 + i * 31 + w} entry ${seq} (${after.entries[seq - 1]!.kind}): ${lost.join(", ")}`);
          }
        });
      }
    }
    expect(failures.map((f) => `${f.kind}: ${f.message}`)).toEqual([]);
    expect(misses).toEqual([]);
    // the proof looked at something: enough steps, most of them changing products, few documents the compiler could not take
    expect(steps).toBeGreaterThan(200);
    expect(withChange).toBeGreaterThan(100);
    expect(uncompiled).toBeLessThan(steps / 10);
    expect(members).toBeGreaterThan(20);
    // the fixture keys were exercised: fixtures added, moved, retyped, removed, and rooms cut or walls moved round them
    expect(fixtureKeys).toBeGreaterThan(10);
    console.log(`invalidation proof: ${steps} history steps, ${withChange} changed at least one product (${products} changed products in all), ${members} changed member products, ${uncompiled} not compiled; 0 missed`);
  }, 3_600_000);
});

describe("fixture/<id>: a plumbing fixture is a product, announced when it or its space changes", () => {
  const base = buildSlice().history;
  const fx = Object.values(base.head.fixtures)[0]!;
  const announcedBy = (h: History, input: ReturnType<typeof tx>): { keys: Set<string>; next: History } => {
    const r = commit(h, input);
    if (!r.ok) throw new Error(JSON.stringify(r.reasons));
    return { keys: invalidated(r.history.head, h.head, r.entry.patch), next: r.history };
  };
  const moved = (a: History, b: History): string[] => [...changedMembers(a.head, b.head)].filter((k) => k.startsWith("fixture/"));

  it("has an input for every fixture, and none for a house without any", () => {
    expect([...memberInputs(base.head).keys()].filter((k) => k.startsWith("fixture/")).sort()).toEqual(Object.keys(base.head.fixtures).map((id) => `fixture/${id}`).sort());
    expect([...memberInputs(studio(4000, 3000).head).keys()].some((k) => k.startsWith("fixture/"))).toBe(false);
  });

  it("is announced when a fixture is added, moved, turned, retyped and removed", () => {
    const at = { x: fx.at.x, y: fx.at.y };
    let h = base;
    const step = (input: ReturnType<typeof tx>, id: string): void => {
      const { keys, next } = announcedBy(h, input);
      expect(keys.has(`fixture/${id}`), JSON.stringify(input.ops[0])).toBe(true);
      for (const k of moved(h, next)) expect(keys.has(k), k).toBe(true);
      h = next;
    };
    step(tx("add", [{ op: "fixture.add", id: "extra" as never, storey: fx.storey as never, kind: "lavatory", at: { x: (at.x + mm(400)) as never, y: (at.y + mm(400)) as never } }]), "extra");
    step(tx("mv", [{ op: "fixture.move", id: "extra" as never, at: { x: (at.x + mm(500)) as never, y: (at.y + mm(450)) as never } }]), "extra");
    step(tx("turn", [{ op: "fixture.move", id: "extra" as never, at: { x: (at.x + mm(500)) as never, y: (at.y + mm(450)) as never }, rotation: 90 }]), "extra");
    step(tx("rm", [{ op: "fixture.remove", id: "extra" as never }]), "extra");
  });

  it("is announced for every fixture of a storey when its space changes through lineage (a cut, a join) and when a wall moves", () => {
    const studioH = must(studio(6000, 4000), tx("f", [{ op: "fixture.add", id: "bas" as never, storey: "s0" as never, kind: "lavatory", at: P(1500, 2000) }, { op: "fixture.add", id: "wc" as never, storey: "s0" as never, kind: "toilet", at: P(4500, 2000) }]));
    const cut = announcedBy(studioH, tx("cut", [{ op: "wall.add", id: "cutw" as never, storey: "s0" as never, a: { at: P(3000, 0) }, b: { at: P(3000, 4000) }, type: "wt" as never }]));
    for (const id of ["bas", "wc"]) expect(cut.keys.has(`fixture/${id}`), `cut ${id}`).toBe(true);
    // the room one of them stands in is now another room: its input says so
    expect(moved(studioH, cut.next).length).toBeGreaterThan(0);
    for (const k of moved(studioH, cut.next)) expect(cut.keys.has(k), k).toBe(true);
    const joined = announcedBy(cut.next, tx("join", [{ op: "wall.remove", id: "cutw" as never }]));
    for (const id of ["bas", "wc"]) expect(joined.keys.has(`fixture/${id}`), `join ${id}`).toBe(true);
    // a wall moved (the room is smaller, the fixture still stands in it): announced
    const nodeId = Object.values(studioH.head.nodes).find((n) => n.at.x === mm(6000) && n.at.y === mm(0))!.id;
    const wallMove = announcedBy(studioH, tx("mvw", [{ op: "node.move", id: nodeId, to: P(5000, 0) }, { op: "node.move", id: Object.values(studioH.head.nodes).find((n) => n.at.x === mm(6000) && n.at.y === mm(4000))!.id, to: P(5000, 4000) }]));
    expect(wallMove.keys.has("fixture/wc")).toBe(true);
  });
});


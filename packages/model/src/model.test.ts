import { describe, expect, it } from "vitest";
import { applyTransaction, canonical, commit, digest, facesOf, type TransactionInput } from "./index";
import { IDENTITY, MAX_COORD, VALIDITY } from "./tolerances";
import { buildSlice } from "./slice/house";
import { must, studio } from "./slice/lab";
import { P, mm, tx } from "./slice/house";

const code = (r: ReturnType<typeof applyTransaction>) => (r.ok ? null : r.reasons.map((x) => x.code));

describe("the slice house", () => {
  const { history, spaces } = buildSlice();
  const doc = history.head;

  it("is built the same way twice: ids and time are inputs, so the documents are identical", () => {
    const again = buildSlice();
    expect(canonical(again.history.head)).toBe(canonical(doc));
    expect(digest(again.history.head)).toBe(digest(doc));
    expect(again.history.entries.map((e) => e.digest)).toEqual(history.entries.map((e) => e.digest));
  });

  it("has one space for every face its walls enclose, and one face for every space", () => {
    for (const storey of Object.keys(doc.storeys)) {
      const faces = facesOf(doc, storey as never).faces;
      const here = Object.values(doc.spaces).filter((s) => s.storey === storey);
      expect(faces.length).toBe(3);
      expect(here.length).toBe(3);
    }
    expect(Object.keys(doc.spaces).sort()).toEqual(["t02.space.1", "t02.space.2", "t02.space.3", "t03.space.1", "t03.space.2", "t03.space.3"]);
    expect(Object.values(spaces).every((id) => doc.spaces[id])).toBe(true);
  });

  it("stores every length as a whole number of tenths of a millimetre inside the coordinate range", () => {
    const bad: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (typeof v === "number" && (!Number.isInteger(v) || Math.abs(v) > MAX_COORD)) bad.push(`${path}=${v}`);
      else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    walk(doc, "doc");
    expect(bad).toEqual([]);
  });

  it("drew the dividing wall whole and let the hall wall that ends on it split it, and said so", () => {
    const entry = history.entries.find((e) => e.kind === "tx" && e.tx.id === "t02")!;
    expect(entry.kind === "tx" && entry.effects.some((x) => x.code === "wall.split" && x.at === "walls/g_mid")).toBe(true);
    expect(entry.kind === "tx" && entry.effects.some((x) => x.code === "wall.split" && x.at === "walls/g_ext_0")).toBe(true);
  });

  it("keeps the ids of the rooms the first walls made", () => {
    expect(doc.spaces[spaces.living]!.name).toBe("Living room");
    expect(doc.spaces[spaces.bathroom]!.use).toBe("bathroom");
  });
});

describe("a transaction is accepted whole or rejected whole, with reasons", () => {
  const { history, spaces } = buildSlice();
  const doc = history.head;
  const reject = (input: TransactionInput, ...expected: string[]) => {
    const r = applyTransaction(doc, input);
    expect(code(r), JSON.stringify(input.ops)).toEqual(expect.arrayContaining(expected));
    // The document the caller holds is untouched: a rejection changes nothing, anywhere.
    expect(canonical(doc)).toBe(canonical(history.head));
    const c = commit(history, input);
    expect(c.ok).toBe(false);
    return r;
  };

  it("refuses a wall that is too short", () => {
    reject(tx("x1", [{ op: "wall.add", id: "w_short" as never, storey: "s_upper" as never, a: { at: P(1000, 1000), as: "ya" as never }, b: { at: P(1050, 1000), as: "yb" as never }, type: "wt_int" as never }]), "wall.too-short");
  });

  it("refuses a wall that crosses another, naming it", () => {
    const r = reject(
      tx("x2", [{ op: "wall.add", id: "w_x" as never, storey: "s_upper" as never, a: { at: P(1000, 1000), as: "xa" as never }, b: { at: P(8000, 3000), as: "xb" as never }, type: "wt_int" as never }]),
      "wall.crosses",
    );
    expect(r.ok === false && r.reasons.every((x) => x.at !== null)).toBe(true);
  });

  it("refuses a duplicate wall and a wall of no length", () => {
    reject(tx("x3", [{ op: "wall.add", id: "w_dup" as never, storey: "s_upper" as never, a: { node: "u_nw" as never }, b: { node: "u_mid0" as never }, type: "wt_int" as never }]), "wall.duplicate");
    reject(tx("x4", [{ op: "wall.add", id: "w_zero" as never, storey: "s_upper" as never, a: { node: "u_nw" as never }, b: { node: "u_nw" as never }, type: "wt_int" as never }]), "wall.degenerate");
  });

  it("refuses a missing reference, a missing wall type and a wrong storey", () => {
    reject(tx("x5", [{ op: "opening.add", id: "o_x" as never, wall: "no_such" as never, kind: "window", style: "fixed", from: mm(100), to: mm(900), sill: mm(900), head: mm(2100) }]), "ref.missing");
    reject(tx("x6", [{ op: "wall.add", id: "w_t" as never, storey: "s_upper" as never, a: { at: P(100, 100), as: "q1" as never }, b: { at: P(900, 100), as: "q2" as never }, type: "wt_nope" as never }]), "ref.missing");
    reject(tx("x7", [{ op: "wall.add", id: "w_s" as never, storey: "s_upper" as never, a: { node: "g_nw" as never }, b: { node: "u_ne" as never }, type: "wt_int" as never }]), "ref.wrong-storey");
  });

  it("refuses an opening that does not fit its wall, is too narrow, or overlaps another", () => {
    const base = { op: "opening.add" as const, kind: "window" as const, style: "fixed" as const, sill: mm(900), head: mm(2100) };
    reject(tx("x8", [{ ...base, id: "o_a" as never, wall: "u_ext_0" as never, from: mm(8500), to: mm(9500) }]), "opening.outside-wall");
    reject(tx("x9", [{ ...base, id: "o_b" as never, wall: "u_ext_0" as never, from: mm(100), to: mm(200) }]), "opening.too-narrow");
    reject(tx("x10", [{ ...base, id: "o_c" as never, wall: "u_ext_0" as never, from: mm(2000), to: mm(3000) }]), "opening.overlap");
    reject(tx("x11", [{ ...base, id: "o_d" as never, wall: "u_ext_0" as never, from: mm(100), to: mm(900), head: mm(3000) }]), "opening.height");
  });

  it("refuses to remove a wall that has openings unless told to take them too; and tells you when there is nothing to remove", () => {
    reject(tx("x12", [{ op: "wall.remove", id: "u_ext_0" as never }]), "wall.has-openings");
    reject(tx("x13", [{ op: "wall.remove", id: "w_never_was" as never }]), "ref.missing");
  });

  it("refuses numbers that are not on the grid or outside the range, as malformed, with a place", () => {
    const r = applyTransaction(doc, { id: "x14", at: "2026-11-12T09:00:00.000Z", author: { person: "o" }, ops: [{ op: "datum.add", id: "d_z", name: "z", elevation: 1.5 }] });
    expect(code(r)).toEqual(["tx.malformed"]);
    const far = applyTransaction(doc, { id: "x15", at: "2026-11-12T09:00:00.000Z", author: { person: "o" }, ops: [{ op: "datum.add", id: "d_y", name: "y", elevation: MAX_COORD + 1 }] });
    expect(code(far)).toEqual(["tx.malformed"]);
    expect(applyTransaction(doc, { id: "x16", at: "yesterday", author: { person: "o" }, ops: [] } as never).ok).toBe(false);
  });

  it("refuses a field it does not know, instead of dropping it: a typo is not a quiet no-op", () => {
    const r = applyTransaction(doc, tx("typo", [{ op: "space.set", id: spaces.bedroom as never, nmae: "Den" } as never]));
    expect(code(r)).toEqual(["tx.malformed"]);
    expect(r.ok === false && r.reasons[0]!.params.path).toBe("ops.0");
  });

  it("is atomic: a good operation followed by a bad one changes nothing", () => {
    const before = history.entries.length;
    const r = commit(history, tx("x17", [
      { op: "space.set", id: spaces.bedroom as never, name: "Renamed", use: "bedroom", intent: "covered" },
      { op: "wall.remove", id: "nobody" as never },
    ]));
    expect(r.ok).toBe(false);
    expect(history.entries.length).toBe(before);
    expect(history.head.spaces[spaces.bedroom]!.name).toBe("Bedroom");
  });

  it("runs the structural checks on the result, not only on each step", () => {
    // Lowering a wall to a half wall is a fine operation; the window set in it is not fine afterwards.
    const lab = studio();
    const withWindow = must(lab, tx("w1", [{ op: "opening.add", id: "win" as never, wall: "cw0" as never, kind: "window", style: "fixed", from: mm(800), to: mm(1800), sill: mm(900), head: mm(2100) }]));
    const r = applyTransaction(withWindow.head, tx("w2", [{ op: "wall.setRole", id: "cw0" as never, role: { kind: "half", height: mm(900) } }]));
    expect(code(r)).toEqual(expect.arrayContaining(["opening.host-role"]));
  });

  it("refuses a change that would dissolve a room a stair stands in, and names the stair", () => {
    // The north wall of the stairwell on the upper storey: the part of the north wall from the dividing wall to the north-east corner.
    const north = Object.values(doc.walls).find((w) => w.storey === "s_upper" && [w.a, w.b].includes("u_ne" as never) && [w.a, w.b].includes("u_mid0" as never))!;
    const r = applyTransaction(doc, tx("x18b", [{ op: "wall.setRole", id: north.id, role: { kind: "half", height: mm(900) } }]));
    expect(code(r)).toContain("ref.retired");
    expect(r.ok === false && r.reasons.some((x) => x.at === "stairs/stair_main")).toBe(true);
  });

  it("stops a fixture from standing outside every space, and a stair from joining spaces that do not line up", () => {
    reject(tx("x19", [{ op: "fixture.add", id: "fx_out" as never, storey: "s_upper" as never, kind: "toilet", at: P(20000, 20000) }]), "fixture.outside-space");
    reject(tx("x20", [{ op: "stair.add", id: "st2" as never, lower: "d_ground" as never, upper: "d_upper" as never, lowerSpace: spaces.living as never, upperSpace: spaces.bedroom as never }]), "stair.space-use");
  });

  it("names what it makes from the transaction's own id, so replaying elsewhere gives the same names", () => {
    const h = studio();
    const cut = tx("cut", [{ op: "wall.add", id: "mid" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never }]);
    const r = applyTransaction(h.head, cut);
    expect(r.ok && Object.keys(r.doc.spaces).sort()).toEqual(["cut.space.1", "sp_x"].filter((x) => x !== "sp_x").concat(Object.keys(h.head.spaces)).sort());
    expect(r.ok && Object.keys(r.doc.nodes).filter((n) => n.startsWith("cut."))).toEqual(["cut.node.1", "cut.node.2"]);
    expect(canonical((r as { doc: unknown }).doc)).toBe(canonical((applyTransaction(h.head, cut) as { doc: unknown }).doc));
  });

  it("refuses a transaction whose derived name is already taken, rather than overwriting", () => {
    const h = studio();
    // A corner someone named by hand with the name another transaction would derive for its first unnamed corner.
    const named = must(h, tx("first", [{ op: "wall.add", id: "stub" as never, storey: "s0" as never, a: { node: "c0" as never }, b: { at: P(1500, 1500), as: "other.node.1" as never }, type: "wt" as never }]));
    const again = commit(named, tx("other", [{ op: "wall.add", id: "mid" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never }]));
    expect(again.ok === false && again.reasons.map((r) => r.code)).toEqual(["tx.id-in-use"]);
  });
});

describe("numeric policy", () => {
  it("keeps the three kinds of tolerance apart and ordered", () => {
    expect(IDENTITY.samePoint).toBeLessThan(VALIDITY.minWallLength);
    expect(IDENTITY.collinearHeal).toBeGreaterThanOrEqual(IDENTITY.onWall);
    expect(VALIDITY.minOpeningWidth).toBeGreaterThan(IDENTITY.samePoint);
  });

  it("snaps a corner given within the identity slack to the corner that exists, and says so", () => {
    const h = studio();
    const r = applyTransaction(h.head, tx("s1", [{ op: "wall.add", id: "diag" as never, storey: "s0" as never, a: { node: "c0" as never }, b: { at: { x: mm(4000) + 4, y: mm(3000) - 3 } as never }, type: "wt" as never }]));
    // c2 is at (4000, 3000): the far end is within 0.5 mm of it, so it IS that corner.
    expect(r.ok).toBe(true);
    expect(r.ok && r.effects.map((e) => e.code)).toContain("node.snapped");
    expect(r.ok && r.doc.walls["diag"]!.b).toBe("c2");
  });

  it("does not snap a corner given just outside the slack: it is a corner of its own, and too close to be allowed", () => {
    const h = studio();
    const r = applyTransaction(h.head, tx("s2", [{ op: "wall.add", id: "diag" as never, storey: "s0" as never, a: { node: "c0" as never }, b: { at: { x: mm(4000) + 20, y: mm(3000) } as never, as: "near" as never }, type: "wt" as never }]));
    expect(code(r)).toContain("wall.crosses");
  });
});

describe("one definition of every shape", () => {
  it("gives the AI a description generated from the same shapes, with every operation in it", async () => {
    const { operationJsonSchema, documentJsonSchema } = await import("./schema/json-schema");
    const { HANDLERS } = await import("./ops");
    const schema = operationJsonSchema() as { oneOf?: { properties: { op: { const: string } } }[]; anyOf?: { properties: { op: { const: string } } }[] };
    const names = (schema.oneOf ?? schema.anyOf ?? []).map((o) => o.properties.op.const).sort();
    expect(names.length).toBeGreaterThanOrEqual(20);
    expect(names).toEqual(Object.keys(HANDLERS).sort());
    expect(Object.keys((documentJsonSchema() as { properties: object }).properties)).toContain("walls");
  });
});

/**
 * Contract v1.9, additive (file version 11): an opening can say what holds up the wall over it (material, depth, bearing). Nothing about whether it is enough is stored: the rules judge that from the
 * opening's width. A house without one reads and saves as before.
 */
import { describe, expect, it } from "vitest";
import { Operation, VERSION, canonical, checkEverything, commit, load, operationJsonSchema, save, undo, type History } from "./index";
import { toEngine, STAMP } from "./adapter";
import { must, studio } from "./slice/lab";
import { mm, tx } from "./slice/house";

const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));
const wallOf = (h: History): string => Object.keys(h.head.walls).sort()[0]!;
const lintel = (depth = 190, bearing = 150, material = "timber") => ({ material: material as never, depth: mm(depth) as never, bearing: mm(bearing) as never });
function house(extra: Record<string, unknown> = {}): History {
  const h = studio(6000, 4000);
  const wall = wallOf(h);
  return must(h, tx("door", [{ op: "opening.add", id: "o1" as never, wall: wall as never, kind: "door", style: "single", from: mm(1000), to: mm(2800), sill: mm(0), head: mm(2100), ...extra } as never]));
}

describe("v1.9: the header over an opening", () => {
  it("keeps the operation in the file schema, and an opening without a header saves as it always did", () => {
    expect(VERSION).toBeGreaterThanOrEqual(11);
    expect(operationJsonSchema()).toBeDefined();
    expect(Operation.safeParse({ op: "opening.setLintel", id: "o1", lintel: null }).success).toBe(true);
    expect(Operation.safeParse({ op: "opening.setLintel", id: "o1", lintel: { material: "timber", depth: 1900, bearing: 1500 } }).success).toBe(true);
    expect(Operation.safeParse({ op: "opening.setLintel", id: "o1", lintel: { material: "straw", depth: 1900, bearing: 1500 } }).success).toBe(false);
    const h = house();
    expect(h.head.openings["o1"]!.lintel).toBeUndefined();
    expect(JSON.stringify(h.head.openings["o1"])).not.toContain("lintel");
    const back = load(save(h), { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
  });

  it("an opening is made with a header, a header is set, changed and taken away; each is one entry that undo takes back, and a save loads it", () => {
    let h = house({ lintel: lintel(190, 150) });
    expect(h.head.openings["o1"]!.lintel).toEqual(lintel(190, 150));
    h = must(h, tx("deeper", [{ op: "opening.setLintel", id: "o1" as never, lintel: lintel(240, 200, "steel") }]));
    expect(h.head.openings["o1"]!.lintel).toEqual(lintel(240, 200, "steel"));
    const undone = undo(h, { id: "u1", at: "2026-01-01T00:00:00.000Z", author: { person: "x" } });
    expect(undone.ok && undone.history.head.openings["o1"]!.lintel).toEqual(lintel(190, 150));
    h = must(h, tx("none", [{ op: "opening.setLintel", id: "o1" as never, lintel: null }]));
    expect(h.head.openings["o1"]!.lintel).toBeUndefined();
    h = must(h, tx("again", [{ op: "opening.setLintel", id: "o1" as never, lintel: lintel() }]));
    const back = load(save(h), { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
    expect(checkEverything(h.head)).toEqual([]);
  });

  it("is refused with a reason when the opening is not there, when nothing changes, and when a size is not one a header can have", () => {
    const h = house({ lintel: lintel() });
    expect(codes(commit(h, tx("ghost", [{ op: "opening.setLintel", id: "nope" as never, lintel: lintel() }])))).toEqual(["ref.missing"]);
    expect(codes(commit(h, tx("same", [{ op: "opening.setLintel", id: "o1" as never, lintel: lintel() }])))).toEqual(["opening.unchanged"]);
    expect(codes(commit(h, tx("taken-away", [{ op: "opening.setLintel", id: "o1" as never, lintel: null }])))).toEqual([]);
    const bare = house();
    expect(codes(commit(bare, tx("nothing", [{ op: "opening.setLintel", id: "o1" as never, lintel: null }])))).toEqual(["opening.unchanged"]);
    expect(codes(commit(h, tx("deep", [{ op: "opening.setLintel", id: "o1" as never, lintel: lintel(2500, 150) }])))).toContain("opening.lintel-size");
    expect(codes(commit(h, tx("neg", [{ op: "opening.setLintel", id: "o1" as never, lintel: { material: "timber" as never, depth: mm(190) as never, bearing: mm(-5) as never } }])))).toContain("opening.lintel-size");
  });

  it("is in today's shape on the door or the window, in the units that shape holds", () => {
    const h = house({ lintel: lintel(190, 150, "lvl") });
    const el = toEngine(h.head, { stamp: STAMP }).elements["o1"] as unknown as { lintel?: { material: string; depthMm: number; bearingMm: number } };
    expect(el.lintel).toEqual({ material: "lvl", depthMm: 190, bearingMm: 150 });
    const none = toEngine(house().head, { stamp: STAMP }).elements["o1"] as unknown as { lintel?: unknown };
    expect(none.lintel).toBeUndefined();
  });

  it("a version 9 file loads as it is: no opening has a header", () => {
    const text = save(house());
    const v9 = JSON.parse(text);
    v9.version = 9;
    const back = load(JSON.stringify(v9), { verify: "full" });
    expect(back.ok).toBe(true);
    expect(back.ok && back.history.head.openings["o1"]!.lintel).toBeUndefined();
    expect(JSON.parse(save((back as { history: History }).history)).version).toBe(VERSION);
  });
});

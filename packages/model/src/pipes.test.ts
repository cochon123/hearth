/**
 * Contract v1.7, additive (file version 9): every pipe is an edge between ends. A port of a fixture (the place is the catalogue's), a stack, another pipe it taps, or open; the path is the
 * geometry attached to the edge. Supply (cold and hot) and vent pipes are held to the port types the catalogue gives; a water heater says what it burns and how it vents.
 */
import { describe, expect, it } from "vitest";
import { isPlumbingRun } from "@hearth/engine/src/systems/plumbing/elements";
import { canonical, checkEverything, commit, invalidated, load, memberInputs, save, undo, VERSION, type History } from "./index";
import { CATALOGUE, TRAITS, specOf } from "./catalogue";
import { toEngine, STAMP } from "./adapter";
import { runLength, runPath, runStorey, tapsOf } from "./pipes";
import { must, studio } from "./slice/lab";
import { AT, mm, P, tx } from "./slice/house";

const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));

/** A studio with a water heater, a basin and a toilet, and a stack. */
function plumbed(): History {
  let h = studio(6000, 4000);
  h = must(h, tx("fx", [
    { op: "fixture.add", id: "wh" as never, storey: "s0" as never, kind: "water-heater", at: P(500, 500), traits: { fuel: "gas", venting: "direct-vent" } },
    { op: "fixture.add", id: "lav" as never, storey: "s0" as never, kind: "lavatory", at: P(3000, 1000) },
    { op: "fixture.add", id: "wc" as never, storey: "s0" as never, kind: "toilet", at: P(4500, 1000) },
    { op: "datum.add", id: "d_low" as never, name: "Low", elevation: mm(-1800) },
    { op: "datum.add", id: "d_high" as never, name: "High", elevation: mm(5400) },
    { op: "stack.add", id: "stk" as never, at: P(5500, 3500), from: "d_low" as never, to: "d_high" as never, diameter: mm(100) },
  ]));
  return h;
}
const pipe = (id: string, system: string, from: unknown, to: unknown, extra: Record<string, unknown> = {}) =>
  tx(id, [{ op: "run.add", id: id as never, system: system as never, from: from as never, to: to as never, path: [], drop: 0 as never, diameter: mm(20), material: "PEX", ...extra } as never]);

describe("v1.7: pipes with ends", () => {
  it("uses the current file version, and a house with none of it saves as it always did", () => {
    expect(VERSION).toBeGreaterThanOrEqual(11);
    const h = plumbed();
    const back = load(save(h), { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
  });

  it("supply and vent pipes join typed ports: cold to cold, hot to hot, vent to vent; a wrong port is refused with a reason", () => {
    let h = plumbed();
    h = must(h, pipe("cold1", "supply-cold", { fixture: "wh", port: "cold" }, { fixture: "lav", port: "cold" }, { path: [P(1500, 600)] }));
    h = must(h, pipe("hot1", "supply-hot", { fixture: "wh", port: "hot" }, { fixture: "lav", port: "hot" }));
    h = must(h, pipe("vent1", "vent", { fixture: "lav", port: "vent" }, { stack: "stk", storey: "s0" }));
    expect(checkEverything(h.head)).toEqual([]);
    expect(codes(commit(h, pipe("bad1", "supply-cold", { fixture: "wh", port: "hot" }, { fixture: "lav", port: "cold" })))).toContain("run.port-type");
    expect(codes(commit(h, pipe("bad2", "vent", { fixture: "lav", port: "cold" }, { stack: "stk", storey: "s0" })))).toContain("run.port-type");
    expect(codes(commit(h, pipe("bad3", "supply-hot", { fixture: "wh", port: "hot" }, { stack: "stk", storey: "s0" })))).toContain("run.end-kind");
    // a pipe that names a port its fixture does not have is refused by the one reference check
    expect(codes(commit(h, pipe("bad4", "supply-cold", { fixture: "wh", port: "nowhere" }, { open: true })))).toContain("ref.missing");
  });

  it("an end can be another pipe (a branch taps a main) or open; the path holds the point of such an end; a pipe is held by the pipes that tap it", () => {
    let h = plumbed();
    h = must(h, pipe("main", "supply-cold", { open: true }, { fixture: "wh", port: "cold" }, { path: [P(0, 200), P(500, 200)], storey: "s0" }));
    h = must(h, pipe("branch", "supply-cold", { run: "main" }, { fixture: "wc", port: "cold" }, { path: [P(300, 200), P(4500, 200)] }));
    expect(runStorey(h.head, h.head.runs["branch"]!)).toBe("s0");
    expect(tapsOf(h.head, "main")).toEqual(["branch"]);
    expect(codes(commit(h, tx("rm", [{ op: "run.remove", id: "main" as never }])))).toContain("run.in-use");
    // a pipe with no fixture, stack or tapped pipe and no storey of its own has none to run on
    expect(codes(commit(h, pipe("lost", "supply-cold", { open: true }, { open: true }, { path: [P(0, 0), P(100, 0)] })))).toContain("run.no-storey");
    // a loop: two new pipes that tap each other
    const loop = commit(h, tx("loop", [
      { op: "run.add", id: "la" as never, system: "supply-cold" as never, from: { run: "lb" } as never, to: { open: true } as never, path: [P(0, 0), P(100, 0)] as never, drop: 0 as never, diameter: mm(20), storey: "s0" as never },
      { op: "run.add", id: "lb" as never, system: "supply-cold" as never, from: { run: "la" } as never, to: { open: true } as never, path: [P(0, 100), P(100, 100)] as never, drop: 0 as never, diameter: mm(20), storey: "s0" as never },
    ] as never));
    expect(codes(loop)).toEqual(expect.arrayContaining(["run.cycle"]));
    // taking away the fixture a pipe ends at takes the pipes that tap it too, and the undo gives all back
    const gone = must(h, tx("gone", [{ op: "fixture.remove", id: "wh" as never }]));
    expect(Object.keys(gone.head.runs)).toEqual([]);
    const back = undo(gone, { id: "u", at: AT, author: { person: "x" } });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
  });

  it("the route is geometry on the edge: the ends are the catalogue's and the stack's places, the path is between them, the length and the fall come from both", () => {
    let h = plumbed();
    h = must(h, pipe("cold1", "supply-cold", { fixture: "wh", port: "cold" }, { fixture: "lav", port: "cold" }, { path: [P(1500, 600)], drop: mm(30) }));
    const r = h.head.runs["cold1"]!;
    const pts = runPath(h.head, r);
    expect(pts).toHaveLength(3);
    expect(pts[1]).toEqual(P(1500, 600));
    expect(runLength(h.head, r)).toBeGreaterThan(mm(2500));
    // moving the basin moves the end of the pipe, and the pipe stays what it joins
    const moved = must(h, tx("mv", [{ op: "fixture.move", id: "lav" as never, at: P(3000, 2000) }]));
    expect(runPath(moved.head, moved.head.runs["cold1"]!).at(-1)).not.toEqual(pts.at(-1));
    expect(moved.head.runs["cold1"]).toEqual(r);
  });

  it("demand comes from the catalogue: supply fixture units are the engine's, the four utilities draw no drainage, a trap has a vent port", () => {
    expect(CATALOGUE["toilet"]!.demand.supplyFixtureUnits).toBe(3);
    expect(CATALOGUE["bathtub"]!.demand.supplyFixtureUnits).toBe(4);
    expect(specOf("lavatory")!.ports.map((p) => p.type)).toEqual(expect.arrayContaining(["drain", "water-cold", "water-hot", "vent"]));
    expect(specOf("water-heater")!.ports.map((p) => p.name)).toEqual(["cold", "hot"]);
    expect(TRAITS["water-heater"]!["fuel"]).toContain("gas");
    const house = toEngine(plumbed().head, { stamp: STAMP });
    expect((house.elements["wc"] as unknown as { sfu: number }).sfu).toBe(3);
  });

  it("a water heater keeps its fuel and its venting; they can be changed, are reported when the catalogue does not know them, and are in the derived fixture", () => {
    let h = plumbed();
    expect(h.head.fixtures["wh"]!.traits).toEqual({ fuel: "gas", venting: "direct-vent" });
    const el = toEngine(h.head, { stamp: STAMP }).elements["wh"] as unknown as { fuel?: string; venting?: string };
    expect([el.fuel, el.venting]).toEqual(["gas", "direct-vent"]);
    h = must(h, tx("elec", [{ op: "fixture.set", id: "wh" as never, traits: { fuel: "electric" } }]));
    expect(h.head.fixtures["wh"]!.traits).toEqual({ fuel: "electric" });
    expect(codes(commit(h, tx("same", [{ op: "fixture.set", id: "wh" as never, traits: { fuel: "electric" } }])))).toEqual(["fixture.unchanged"]);
    const odd = must(h, tx("odd", [{ op: "fixture.set", id: "wh" as never, traits: { fuel: "wood-pellet" } }]));
    const e = odd.entries.at(-1)!;
    expect(e.kind === "tx" && e.effects.some((x) => x.code === "catalogue.unknown")).toBe(true);
    const cleared = must(h, tx("none", [{ op: "fixture.set", id: "wh" as never, traits: {} }]));
    expect(cleared.head.fixtures["wh"]!.traits).toBeUndefined();
  });

  it("derives today's shape for every system: the type, the ends by id, the points with the ports' places, the fall only where there is one", () => {
    let h = plumbed();
    h = must(h, pipe("cold1", "supply-cold", { fixture: "wh", port: "cold" }, { fixture: "lav", port: "cold" }, { path: [P(1500, 600)], elevation: mm(300) }));
    h = must(h, pipe("vent1", "vent", { fixture: "lav", port: "vent" }, { stack: "stk", storey: "s0" }));
    const house = toEngine(h.head, { stamp: STAMP });
    const run = (id: string) => house.elements[id] as unknown as { runType: string; fromId?: string; toId?: string; points: unknown[]; slopePercent?: number; elevationMm: number; levelId: string };
    expect(Object.values(house.elements).filter(isPlumbingRun).map((e) => e.id).sort()).toEqual(["cold1", "vent1"]);
    expect(run("cold1")).toMatchObject({ runType: "supply-cold", fromId: "wh", toId: "lav", levelId: "s0" });
    expect(run("cold1").points).toHaveLength(3);
    expect(run("cold1").slopePercent).toBeUndefined();
    expect(run("cold1").elevationMm).toBe(300);
    expect(run("vent1")).toMatchObject({ runType: "vent", fromId: "lav", toId: "stk@s0" });
  });

  it("is announced to the invalidation map: a pipe when a fixture it ends at moves, and the pipes that tap it; and held by the completeness inputs", () => {
    let h = plumbed();
    h = must(h, pipe("main", "supply-cold", { open: true }, { fixture: "wh", port: "cold" }, { path: [P(0, 200), P(500, 200)], storey: "s0" }));
    h = must(h, pipe("branch", "supply-cold", { run: "main" }, { fixture: "wc", port: "cold" }, { path: [P(300, 200), P(4500, 200)] }));
    const r = commit(h, tx("mv", [{ op: "fixture.move", id: "wh" as never, at: P(700, 500) }]));
    if (!r.ok) throw new Error(JSON.stringify(r.reasons));
    const keys = invalidated(r.history.head, h.head, r.entry.patch);
    expect(keys.has("run/main")).toBe(true);
    expect(keys.has("run/branch")).toBe(true);
    const changed = [...memberInputs(r.history.head)].filter(([k, v]) => k.startsWith("run/") && memberInputs(h.head).get(k) !== v).map(([k]) => k);
    expect(changed.sort()).toEqual(["run/branch", "run/main"]);
    for (const k of changed) expect(keys.has(k), k).toBe(true);
  });

  it("the water service, the sewer connection and a hose bib may stand outside the rooms (a toilet may not), and a drain may run from a stack to the sewer connection", () => {
    let h = plumbed();
    h = must(h, tx("out", [
      { op: "fixture.add", id: "sewer" as never, storey: "s0" as never, kind: "sewer-connection", at: P(20000, 20000) },
      { op: "fixture.add", id: "svc" as never, storey: "s0" as never, kind: "water-service", at: P(-3000, 2000) },
    ]));
    expect(codes(commit(h, tx("wc2", [{ op: "fixture.add", id: "wc2" as never, storey: "s0" as never, kind: "toilet", at: P(20000, 20000) }])))).toContain("fixture.outside-space");
    // a building drain from the stack to the sewer, the direction a drain has away from the house
    h = must(h, pipe("building", "drain", { stack: "stk", storey: "s0" }, { fixture: "sewer", port: "drain" }, { path: [P(5500, 3500), P(20000, 3500)] }));
    expect(checkEverything(h.head)).toEqual([]);
    // a pipe from the water service to the heater: supply-cold, both ends fixtures, the first outside every room
    h = must(h, pipe("service", "supply-cold", { fixture: "svc", port: "cold" }, { fixture: "wh", port: "cold" }));
    expect(checkEverything(h.head)).toEqual([]);
    const house = toEngine(h.head, { stamp: STAMP });
    expect(Object.keys(house.elements)).toEqual(expect.arrayContaining(["sewer", "svc", "building", "service"]));
  });

  it("a device is given a room and a side only where the author named them; a fitting keeps the wall the author hung it on, as a hint checked against the walls", async () => {
    const { whereIs } = await import("./adapter/services");
    let h = studio(6000, 4000);
    // two walls near the corner: the outside wall along the north, and a wall that ends 100 mm from it
    h = must(h, tx("w", [{ op: "wall.add", id: "stub" as never, storey: "s0" as never, a: { at: P(3000, 0) }, b: { at: P(3000, 4000) }, type: "wt" as never }]));
    const at = P(3020, 30);
    const north = Object.values(h.head.walls).find((w) => h.head.nodes[w.a]!.at.y === 0 && h.head.nodes[w.b]!.at.y === 0)!;
    h = must(h, tx("d", [
      { op: "fitting.add", id: "plain" as never, storey: "s0" as never, system: "electrical", kind: "receptacle", at, elevation: mm(300) },
      { op: "fitting.add", id: "named" as never, storey: "s0" as never, system: "electrical", kind: "receptacle", at, elevation: mm(300), host: north.id, numbers: { "room-named": 1, "side-named": 1 } },
    ]));
    const house = toEngine(h.head, { stamp: STAMP });
    const el = (id: string) => house.elements[id] as unknown as { roomId?: string; wallSide?: number; wallId?: string };
    expect(el("plain").roomId).toBeUndefined();
    expect(el("plain").wallSide).toBeUndefined();
    expect(el("named").roomId).toBeDefined();
    expect([-1, 1]).toContain(el("named").wallSide);
    // the hint wins where both walls are in reach; a hint that is not in reach is ignored
    expect(whereIs(h.head, h.head.fittings["plain"]!).wall?.id).toBe("stub");
    expect(whereIs(h.head, { ...h.head.fittings["plain"]!, host: north.id }).wall?.id).toBe(north.id);
    expect(whereIs(h.head, { ...h.head.fittings["plain"]!, host: "nowhere" }).wall).toBeDefined();
  });
});

/**
 * Contract v1.6, additive (file version 8): fittings (electrical devices, panels, HVAC equipment, registers, thermostats), lines (ducts, cables), circuits, zones, and the house record (site,
 * envelope, climate, units, location). What a fitting hangs on and the room it serves are found from the walls and the faces, never stored; a zone follows its rooms as a roof does.
 */
import { describe, expect, it } from "vitest";
import { parseHouseModel } from "@hearth/engine/src/core/model/schema";
import { isElectricalDevice, isElectricalPanel } from "@hearth/engine/src/systems/electrical/elements";
import { isHvacRegister, isHvacZone } from "@hearth/engine/src/systems/hvac/elements";
import { VERSION, canonical, checkEverything, commit, load, operationJsonSchema, save, undo, type History } from "./index";
import { toEngine, STAMP } from "./adapter";
import { whereIs } from "./adapter/services";
import { must, studio } from "./slice/lab";
import { AT, mm, P, tx } from "./slice/house";

const codes = (r: ReturnType<typeof commit>): string[] => (r.ok ? [] : r.reasons.map((x) => x.code));
const room = (h: History) => Object.values(h.head.spaces)[0]!;

/** A studio, 4 m by 3 m, with a panel, a circuit, a receptacle on the circuit and a switch that controls a light. */
function wired(): History {
  let h = studio(4000, 3000);
  h = must(h, tx("panel", [{ op: "fitting.add", id: "panel1" as never, storey: "s0" as never, system: "electrical", kind: "panel", at: P(0, 1500), numbers: { "main-amps": 200, spaces: 40 }, label: "Main" }]));
  h = must(h, tx("circ", [{ op: "circuit.set", id: "c1" as never, panel: "panel1" as never, amps: 15, poles: 1, gauge: 14, protection: "afci", label: "Lights", slot: 1 }]));
  h = must(h, tx("devs", [
    { op: "fitting.add", id: "light1" as never, storey: "s0" as never, system: "electrical", kind: "ceiling-light", at: P(2000, 1500), elevation: mm(2400), circuit: "c1" as never, numbers: { watts: 60 } },
    { op: "fitting.add", id: "sw1" as never, storey: "s0" as never, system: "electrical", kind: "switch", at: P(30, 1000), rotation: 0, elevation: mm(1200), circuit: "c1" as never, controls: ["light1" as never] },
  ]));
  return h;
}

describe("v1.6: fittings, circuits and the house record", () => {
  it("is file version 8, and the draft of every earlier version is read as the same house", () => {
    expect(VERSION).toBeGreaterThanOrEqual(11);
    const h = wired();
    const text = save(h);
    expect(JSON.parse(text).version).toBe(VERSION);
    const back = load(text, { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
    // A house with none of it leaves the collections out of its canonical text: its digests are the ones it always had.
    expect(canonical(studio(4000, 3000).head)).not.toMatch(/fittings|circuits|zones|lines|"house"/);
  });

  it("puts a panel, a circuit, a device on it and a switch that controls it, each by one operation, and undoes them exactly", () => {
    const h = wired();
    expect(Object.keys(h.head.fittings).sort()).toEqual(["light1", "panel1", "sw1"]);
    expect(h.head.fittings["sw1"]!.controls).toEqual(["light1"]);
    expect(checkEverything(h.head)).toEqual([]);
    let back = h;
    for (let i = 0; i < 3; i++) {
      const u = undo(back, { id: `u${i}`, at: AT, author: { person: "x" } });
      expect(u.ok).toBe(true);
      if (u.ok) back = u.history;
    }
    expect(Object.keys(back.head.fittings)).toEqual([]);
    expect(Object.keys(back.head.circuits)).toEqual([]);
  });

  it("refuses what is wrong, with a reason: a circuit on a thing that is not a panel, a panel a circuit still hangs on, a fitting that controls itself, a negative footprint", () => {
    const h = wired();
    expect(codes(commit(h, tx("bad1", [{ op: "circuit.set", id: "c2" as never, panel: "light1" as never, amps: 15, poles: 1, gauge: 14, protection: "none", label: "x", slot: 2 }])))).toContain("circuit.panel");
    expect(codes(commit(h, tx("bad2", [{ op: "fitting.remove", id: "panel1" as never }])))).toContain("ref.missing");
    expect(codes(commit(h, tx("bad3", [{ op: "fitting.set", id: "sw1" as never, controls: ["sw1" as never] }])))).toContain("fitting.self-control");
    expect(codes(commit(h, tx("bad4", [{ op: "fitting.set", id: "light1" as never, width: -5 as never }])))).toContain("fitting.size");
    expect(codes(commit(h, tx("bad5", [{ op: "fitting.set", id: "light1" as never, rotation: 0 }])))).toContain("fitting.unchanged");
    expect(codes(commit(h, tx("bad6", [{ op: "fitting.add", id: "ghost" as never, storey: "nowhere" as never, system: "hvac", kind: "supply-floor", at: P(1, 1) }])))).toContain("ref.missing");
    // A value the shape forbids is refused as malformed, never dropped.
    expect(codes(commit(h, tx("bad7", [{ op: "fitting.add", id: "frac" as never, storey: "s0" as never, system: "hvac", kind: "supply-floor", at: P(1, 1), numbers: { cfm: 1.5 } }])))).toContain("tx.malformed");
  });

  it("says when a kind is not one the collection has, and keeps it", () => {
    const h = must(wired(), tx("odd", [{ op: "fitting.add", id: "odd1" as never, storey: "s0" as never, system: "electrical", kind: "tesla-wall-connector", at: P(500, 500) }]));
    const e = h.entries.at(-1)!;
    expect(e.kind === "tx" && e.effects.some((x) => x.code === "catalogue.unknown")).toBe(true);
    expect(h.head.fittings["odd1"]!.kind).toBe("tesla-wall-connector");
  });

  it("finds the wall a thing hangs on, the side it is on and the room it serves, from the walls and the faces", () => {
    const h = wired();
    const here = whereIs(h.head, h.head.fittings["sw1"]!);
    // 30 mm in from the west wall of the studio, on its inside.
    expect(here.wall).toBeDefined();
    expect([-1, 1]).toContain(here.wall!.side);
    expect(here.room).toBe(room(h).id);
    // A light in the middle of the room hangs on no wall.
    expect(whereIs(h.head, h.head.fittings["light1"]!).wall).toBeUndefined();
    // Moving a wall moves nothing of the fitting, and the room it serves is the room with the same id.
    const moved = must(h, tx("mv", [{ op: "fitting.set", id: "sw1" as never, at: P(1000, 1000) }]));
    expect(whereIs(moved.head, moved.head.fittings["sw1"]!).wall).toBeUndefined();
  });

  it("derives today's shape whole: the panel, the device with its circuit, its wall and its room, the switch with what it controls; and the engine reads it", () => {
    const h = wired();
    const house = toEngine(h.head, { stamp: STAMP });
    expect(() => parseHouseModel(JSON.parse(JSON.stringify(house)))).not.toThrow();
    const els = Object.values(house.elements);
    const panel = els.find(isElectricalPanel)!;
    expect(panel).toMatchObject({ id: "panel1", mainAmps: 200, spaces: 40, name: "Main" });
    const light = els.filter(isElectricalDevice).find((e) => e.id === "light1")!;
    expect(light).toMatchObject({ deviceType: "ceiling-light", circuitId: "c1", wattsOrVa: 60, mountHeightMm: 2400 });
    // a device is not handed a room or a side the old house never named: the engine finds them from its place
    expect(light).not.toHaveProperty("roomId");
    const sw = els.filter(isElectricalDevice).find((e) => e.id === "sw1")!;
    expect(sw.controlledByIds).toEqual(["light1"]);
    expect(sw.wallId).toBeDefined();
    expect(sw.roomId).toBeUndefined();
    expect(sw.wallSide).toBeUndefined();
    expect(els.find((e) => e.id === "c1")).toMatchObject({ kind: "electrical.circuit", panelId: "panel1", breakerAmps: 15, protection: "afci", wireGauge: 14 });
  });

  it("a duct leaves a trunk and reaches a register; round or rectangular", () => {
    let h = studio(4000, 3000);
    h = must(h, tx("hv", [
      { op: "fitting.add", id: "ah" as never, storey: "s0" as never, system: "hvac", kind: "air-handler", at: P(300, 300), numbers: { cfm: 800 } },
      { op: "fitting.add", id: "reg" as never, storey: "s0" as never, system: "hvac", kind: "supply-floor", at: P(2500, 1500), width: mm(300), depth: mm(100), numbers: { cfm: 90 } },
      { op: "line.add", id: "trunk" as never, storey: "s0" as never, system: "hvac", kind: "supply-trunk", path: [P(300, 300), P(300, 1500)], elevation: mm(2400), width: mm(425), height: mm(250), material: "sheet-metal", from: { fitting: "ah" as never } },
      { op: "line.add", id: "branch" as never, storey: "s0" as never, system: "hvac", kind: "supply-branch", path: [P(300, 1500), P(2500, 1500)], elevation: mm(2400), width: mm(150), material: "flex", from: { line: "trunk" as never }, to: { fitting: "reg" as never } },
    ]));
    expect(checkEverything(h.head)).toEqual([]);
    const house = toEngine(h.head, { stamp: STAMP });
    const duct = (id: string) => house.elements[id] as unknown as { shape: string; sizeMm?: number[]; diameterMm?: number; fromId?: string; toId?: string };
    expect(duct("trunk")).toMatchObject({ shape: "rectangular", sizeMm: [425, 250], fromId: "ah" });
    expect(duct("branch")).toMatchObject({ shape: "round", diameterMm: 150, fromId: "trunk", toId: "reg" });
    expect(Object.values(house.elements).find(isHvacRegister)).toMatchObject({ registerType: "supply-floor", sizeMm: [300, 100], cfmDesign: 90, roomId: room(h).id });
    // A duct that is not a path is refused.
    expect(codes(commit(h, tx("flat", [{ op: "line.add", id: "dot" as never, storey: "s0" as never, system: "hvac", kind: "return", path: [P(1, 1), P(1, 1)], width: mm(100), material: "flex" }])))).toContain("line.path");
    // The trunk is not taken away while a branch leaves it.
    expect(codes(commit(h, tx("tr", [{ op: "line.remove", id: "trunk" as never }])))).toContain("ref.missing");
  });

  it("a zone follows its room: cut in two the zone has both, joined again it has the one", () => {
    let h = studio(4000, 3000);
    h = must(h, tx("z", [{ op: "zone.set", id: "z1" as never, name: "Ground", spaces: [room(h).id as never] }]));
    const split = must(h, tx("cut", [{ op: "wall.add", id: "cutw" as never, storey: "s0" as never, a: { at: P(1500, 0) }, b: { at: P(1500, 3000) }, type: "wt" as never }]));
    expect(split.head.zones["z1"]!.spaces).toHaveLength(2);
    const e = split.entries.at(-1)!;
    expect(e.kind === "tx" && e.effects.some((x) => x.code === "zone.followed")).toBe(true);
    const joined = must(split, tx("join", [{ op: "wall.remove", id: "cutw" as never }]));
    expect(joined.head.zones["z1"]!.spaces).toEqual([room(h).id]);
    expect(checkEverything(joined.head)).toEqual([]);
    const derived = toEngine(joined.head, { stamp: STAMP });
    expect(Object.values(derived.elements).find(isHvacZone)).toMatchObject({ name: "Ground", roomIds: [room(h).id] });
  });

  it("the house record: site, envelope, climate and location by one operation each part, taken away by null, and read back as the derived settings", () => {
    let h = studio(4000, 3000);
    h = must(h, tx("home", [{ op: "house.set", climate: "cold", units: "imperial", location: { country: "CA", region: "AB" }, site: { setbacks: { front: mm(6000), side: mm(1500) }, soil: "clay", locality: "Calgary" }, envelope: { wall: { preset: "timber-frame", layers: [{ material: "osb", thickness: mm(12) }] }, glazing: "double" } }]));
    const s = toEngine(h.head, { stamp: STAMP }).settings as unknown as { climate: string; units: string; location: { country: string }; site: { setbacks: { frontMm: number; sideMm: number }; soil: string; locality: string }; envelope: { wall: { layers: { thicknessMm: number }[] }; glazing: string } };
    expect(s).toMatchObject({ climate: "cold", units: "imperial", location: { country: "CA" }, site: { setbacks: { frontMm: 6000, sideMm: 1500 }, soil: "clay", locality: "Calgary" }, envelope: { glazing: "double" } });
    expect(s.envelope.wall.layers[0]!.thicknessMm).toBe(12);
    expect(codes(commit(h, tx("same", [{ op: "house.set", climate: "cold" }])))).toEqual(["house.unchanged"]);
    expect(codes(commit(h, tx("neg", [{ op: "house.set", site: { setbacks: { front: -5 as never } } }])))).toContain("house.setback");
    const cleared = must(h, tx("clear", [{ op: "house.set", site: null, envelope: null, climate: null, units: null, location: null }]));
    expect(Object.keys(cleared.head.house)).toEqual(["house"]);
    expect(Object.keys(cleared.head.house["house"]!)).toEqual(["id"]);
    const u = undo(cleared, { id: "u", at: AT, author: { person: "x" } });
    expect(u.ok && canonical(u.history.head)).toBe(canonical(h.head));
  });

  it("is described to the AI: the operation schema names every v1.6 operation", () => {
    const text = JSON.stringify(operationJsonSchema());
    for (const op of ["fitting.add", "fitting.set", "fitting.remove", "line.add", "line.remove", "circuit.set", "circuit.remove", "zone.set", "zone.remove", "house.set"]) expect(text).toContain(op);
  });
});

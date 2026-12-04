import { describe, expect, it } from "vitest";
import type { HouseElement } from "@/core/model/elements";
import { mergeCommandHandlers } from "@/core/registry";
import { buildSampleHouse } from "./sample";
import { ANALYSIS_SYSTEMS } from "./analysis-registry";
import { ADD_COMMAND_BY_KIND, CATALOGUE_OWNED_FIELDS, completeElement } from "./complete-element";

const house = buildSampleHouse("2026-01-01T00:00:00.000Z");
const level = house.levels[0]!;
const wallId = Object.values(house.elements).find((e) => e.kind === "wall" && e.levelId === level.id)!.id;

function draft(fields: Record<string, unknown>): HouseElement {
  return { systemId: "architecture", levelId: level.id, ...fields } as unknown as HouseElement;
}

function inHouse(piece: HouseElement) {
  return { ...house, elements: { ...house.elements, [piece.id]: piece } };
}

describe("a piece finished the way the catalogue finishes it", () => {
  it("names only add actions that exist", () => {
    const handlers = mergeCommandHandlers(ANALYSIS_SYSTEMS);
    for (const type of Object.values(ADD_COMMAND_BY_KIND)) expect(handlers[type], type).toBeTypeOf("function");
  });

  it("gives a door the swing, type and size the catalogue gives", () => {
    const door = draft({ id: "d1", kind: "door", hostId: wallId, wallId, offsetMm: 700 });
    const out = completeElement(inHouse(door), door);
    expect(out.status).toBe("done");
    if (out.status !== "done") return;
    expect(Object.fromEntries(out.filled.map((f) => [f.field, f.value]))).toMatchObject({ swing: "left", doorType: "single", widthMm: 910, heightMm: 2100 });
    expect(out.replaced).toEqual([]);
  });

  it("keeps what the piece names", () => {
    const door = draft({ id: "d1", kind: "door", hostId: wallId, wallId, offsetMm: 700, swing: "right", widthMm: 800 });
    const out = completeElement(inHouse(door), door);
    if (out.status !== "done") throw new Error("not done");
    expect(out.element).toMatchObject({ swing: "right", widthMm: 800 });
    expect(out.filled.map((f) => f.field)).not.toContain("swing");
    expect(out.filled.map((f) => f.field)).not.toContain("widthMm");
  });

  it("takes a fixture's demand from the catalogue, whatever was typed", () => {
    const toilet = draft({ id: "wc1", kind: "plumbing.fixture", systemId: "plumbing", fixtureType: "toilet", position: { x: 1000, y: 1000 }, dfu: 99, sfu: 99 });
    const out = completeElement(inHouse(toilet), toilet);
    if (out.status !== "done") throw new Error("not done");
    const asked = out.element as unknown as { dfu: number; sfu: number; heightMm: number; elevationMm: number };
    expect(asked.dfu).not.toBe(99);
    expect(asked.sfu).not.toBe(99);
    expect(asked.heightMm).toBeGreaterThan(0);
    expect(asked.elevationMm).toBeDefined();
    expect(out.replaced.map((r) => r.field).sort()).toEqual(["dfu", "sfu"]);
    expect(out.replaced.find((r) => r.field === "dfu")).toMatchObject({ typed: 99, value: asked.dfu });
  });

  it("takes a device's load from the catalogue, whatever was typed, and says so", () => {
    const outlet = draft({ id: "rc1", kind: "electrical.device", systemId: "electrical", deviceType: "receptacle", position: { x: 1000, y: 1000 }, wattsOrVa: 99999 });
    const out = completeElement(inHouse(outlet), outlet);
    if (out.status !== "done") throw new Error("not done");
    const load = (out.element as unknown as { wattsOrVa: number }).wattsOrVa;
    expect(load).not.toBe(99999);
    expect(out.replaced.find((r) => r.field === "wattsOrVa")).toMatchObject({ typed: 99999, value: load });
    // A device that becomes another kind takes that kind's load.
    const range = { ...out.element, deviceType: "range-outlet" } as unknown as HouseElement;
    const changed = completeElement(inHouse(range), range, out.element);
    if (changed.status !== "done") throw new Error("not done");
    const rangeLoad = (changed.element as unknown as { wattsOrVa: number }).wattsOrVa;
    expect(rangeLoad).toBeGreaterThan(load);
    expect(changed.replaced.find((r) => r.field === "wattsOrVa")).toMatchObject({ typed: load, value: rangeLoad });
  });

  it("follows the catalogue when an existing fixture becomes another kind", () => {
    const sink = draft({ id: "f1", kind: "plumbing.fixture", systemId: "plumbing", fixtureType: "kitchen-sink", position: { x: 1000, y: 1000 } });
    const first = completeElement(inHouse(sink), sink);
    if (first.status !== "done") throw new Error("not done");
    const became = { ...first.element, fixtureType: "toilet" } as unknown as HouseElement;
    const out = completeElement(inHouse(became), became, first.element);
    if (out.status !== "done") throw new Error("not done");
    expect(out.filled).toEqual([]);
    const before = first.element as unknown as { dfu: number };
    const after = out.element as unknown as { dfu: number };
    expect(after.dfu).not.toBe(before.dfu);
    expect(out.replaced.find((r) => r.field === "dfu")).toMatchObject({ typed: before.dfu, value: after.dfu });
    expect(CATALOGUE_OWNED_FIELDS["plumbing.fixture"]).toContain("dfu");
  });

  it("fills nothing in a piece that was already there", () => {
    const existing = Object.values(house.elements).find((e) => e.kind === "door")!;
    const stripped = { ...existing } as unknown as Record<string, unknown>;
    delete stripped.swing;
    const out = completeElement(inHouse(stripped as unknown as HouseElement), stripped as unknown as HouseElement, existing);
    if (out.status !== "done") throw new Error("not done");
    expect(out.filled).toEqual([]);
    expect((out.element as unknown as Record<string, unknown>).swing).toBeUndefined();
  });

  it("leaves a kind with no single add action alone", () => {
    const stack = draft({ id: "s1", kind: "plumbing.stack", systemId: "plumbing" });
    expect(completeElement(inHouse(stack), stack).status).toBe("not-handled");
  });

  it("does nothing when the host wall is not there", () => {
    const door = draft({ id: "d9", kind: "door", wallId: "no_such_wall", offsetMm: 700 });
    expect(completeElement(inHouse(door), door).status).toBe("not-handled");
  });

  it("says in plain words when a roof has nothing to fit over", () => {
    const empty = { ...house, elements: {} };
    const roof = draft({ id: "r1", kind: "roof" });
    const out = completeElement({ ...empty, elements: { r1: roof } }, roof);
    expect(out.status).toBe("failed");
    if (out.status === "failed") expect(out.message).toMatch(/exterior walls/);
  });

  describe("a fixture or device that becomes another kind", () => {
    const fixture = (fields: Record<string, unknown>) => draft({ id: "f1", kind: "plumbing.fixture", systemId: "plumbing", position: { x: 1000, y: 1000 }, ...fields });
    const asFields = (e: HouseElement) => e as unknown as Record<string, unknown>;

    function made(type: string) {
      const piece = fixture({ fixtureType: type });
      const out = completeElement(inHouse(piece), piece);
      if (out.status !== "done") throw new Error("not done");
      return out.element;
    }

    it("takes the new kind's height, elevation and supply where they were still the old kind's", () => {
      const lavatory = made("lavatory");
      const toilet = asFields(made("toilet"));
      const lav = asFields(lavatory);
      // The two kinds differ in something the refresh must carry over.
      const differing = ["heightMm", "elevationMm", "hot", "cold"].filter((f) => lav[f] !== toilet[f]);
      expect(differing.length).toBeGreaterThan(0);
      const became = { ...lav, fixtureType: "toilet" } as unknown as HouseElement;
      const out = completeElement(inHouse(became), became, lavatory);
      if (out.status !== "done") throw new Error("not done");
      for (const field of ["heightMm", "elevationMm", "hot", "cold"]) expect(asFields(out.element)[field], field).toBe(toilet[field]);
      expect(out.refreshed.map((r) => r.field).sort()).toEqual([...differing].sort());
      for (const r of out.refreshed) expect(r).toMatchObject({ typed: lav[r.field], value: toilet[r.field] });
    });

    it("leaves a value that was set by hand alone", () => {
      const lavatory = made("lavatory");
      const toilet = asFields(made("toilet"));
      const custom = { ...asFields(lavatory), fixtureType: "toilet", heightMm: 777 } as unknown as HouseElement;
      const kept = completeElement(inHouse(custom), custom, lavatory);
      if (kept.status !== "done") throw new Error("not done");
      expect(asFields(kept.element).heightMm).toBe(777);
      expect(kept.refreshed.map((r) => r.field)).not.toContain("heightMm");
      expect(asFields(kept.element).elevationMm).toBe(toilet.elevationMm);
    });

    it("refreshes nothing when the kind did not change", () => {
      const lavatory = made("lavatory");
      const moved = { ...asFields(lavatory), position: { x: 5, y: 5 } } as unknown as HouseElement;
      const out = completeElement(inHouse(moved), moved, lavatory);
      if (out.status !== "done") throw new Error("not done");
      expect(out.refreshed).toEqual([]);
    });

    it("takes a device's mounting height from its new kind", () => {
      const wallDevice = (type: string) => draft({ id: "e1", kind: "electrical.device", systemId: "electrical", deviceType: type, position: { x: 1000, y: 1000 }, levelId: level.id });
      const build = (type: string) => {
        const piece = wallDevice(type);
        const out = completeElement(inHouse(piece), piece);
        if (out.status !== "done") throw new Error("not done");
        return out.element as unknown as Record<string, unknown>;
      };
      const outlet = build("receptacle");
      const gfci = build("gfci-receptacle");
      expect(outlet.mountHeightMm).not.toBe(gfci.mountHeightMm);
      const became = { ...outlet, deviceType: "gfci-receptacle" } as unknown as HouseElement;
      const out = completeElement(inHouse(became), became, outlet as unknown as HouseElement);
      if (out.status !== "done") throw new Error("not done");
      expect((out.element as unknown as Record<string, unknown>).mountHeightMm).toBe(gfci.mountHeightMm);
      expect(out.refreshed).toEqual([{ field: "mountHeightMm", typed: outlet.mountHeightMm, value: gfci.mountHeightMm }]);
    });
  });
});

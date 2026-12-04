import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { twoStorey } from "@/systems/services/fixtures";
import { plumbingCommands } from "@/systems/plumbing/commands";
import { sizingUpdates } from "@/systems/plumbing/routing";
import { drainNetwork, supplyNetwork } from "@/systems/plumbing/network";
import { validatePlumbing } from "./helpers";
import { isPlumbingRun, isPlumbingStack, type PlumbingRunElement } from "@/systems/plumbing/elements";
import "@/systems/plumbing/elements";

const reduce = createReduce(plumbingCommands);

function apply(model: HouseModel, cmds: Command[]): HouseModel {
  return cmds.reduce((m, c) => reduce(m, c), model);
}

function fixture(id: string, levelId: string, fixtureType: string, x: number, y: number, rotation = 0): Command {
  return { type: "plumbing.addFixture", payload: { id, levelId, fixtureType, position: { x, y }, rotation } } as Command;
}

function run(id: string, levelId: string, runType: PlumbingRunElement["runType"], points: [number, number][], extra: Partial<PlumbingRunElement> = {}): Command {
  return {
    type: "plumbing.addRun",
    payload: { id, levelId, runType, points: points.map(([x, y]) => ({ x, y })), ...extra },
  } as Command;
}

function codes(model: HouseModel, severity: "error" | "warning" = "error"): string[] {
  return validatePlumbing(model).filter((i) => i.severity === severity).map((i) => i.code ?? i.id);
}

function runs(model: HouseModel, runType?: string): PlumbingRunElement[] {
  return Object.values(model.elements).filter(
    (el): el is PlumbingRunElement => isPlumbingRun(el) && (!runType || el.runType === runType),
  );
}

/** One stack in the middle wall, a ground-floor sink and an upstairs bathroom. */
function plumbedHouse(): HouseModel {
  return apply(twoStorey(), [
    { type: "plumbing.addStack", payload: { id: "st", levelId: "u", position: { x: 4000, y: 4500 } } },
    fixture("sink", "g", "kitchen-sink", 5000, 5625, -90),
    fixture("dw", "g", "dishwasher", 5700, 5600, -90),
    fixture("wh", "g", "water-heater", 7500, 5500),
    fixture("fd", "g", "floor-drain", 7000, 5000),
    fixture("ws", "g", "water-service", 7850, 4500, 180),
    fixture("san", "g", "sewer-connection", 4500, 6400),
    fixture("wc", "u", "toilet", 4400, 3500),
    fixture("lav", "u", "lavatory", 4275, 4300),
    fixture("shr", "u", "shower", 4500, 5400),
  ]);
}

describe("drain network", () => {
  it("lays one branch per wet area, ties fixtures in, vents them and runs the building drain", () => {
    const model = apply(plumbedHouse(), [
      { type: "plumbing.connectAllToNearestStack", payload: {} },
      { type: "plumbing.supplyAllFromHeater", payload: {} },
    ]);
    const plumbingErrors = validatePlumbing(model).filter(
      (i) => i.severity === "error" && i.code !== "plumbing.room.fixture.missing",
    );
    expect(plumbingErrors.map((i) => `${i.code}: ${i.message}`)).toEqual([]);
    const net = drainNetwork(model);
    for (const id of ["sink", "wc", "lav", "shr", "fd"]) expect(net.fixtures.get(id)?.reaches).toBeTruthy();
    // The dishwasher drains through the sink, never on its own.
    expect(runs(model, "drain").some((r) => r.fromId === "dw")).toBe(false);
    // A toilet's drain is 75 mm or more all the way down.
    for (const id of net.fixtures.get("wc")!.path) expect(net.runs.get(id)!.run.diameterMm).toBeGreaterThanOrEqual(75);
    // Waste leaves the house.
    const group = net.groupOf.get("st")!;
    expect(net.stackToSewer.get(group.id)).toBe(true);
  });

  it("ties a trap into the drain already passing it instead of running a second pipe to the stack", () => {
    const model = apply(twoStorey(), [
      { type: "plumbing.addStack", payload: { id: "st", levelId: "g", position: { x: 4000, y: 4500 } } },
      fixture("near", "g", "lavatory", 5500, 5700, -90),
      fixture("far", "g", "lavatory", 7000, 5700, -90),
      { type: "plumbing.connectAllToNearestStack", payload: {} },
    ]);
    const net = drainNetwork(model);
    expect(net.fixtures.get("far")?.reaches?.kind).toBe("stack");
    expect(net.fixtures.get("near")?.reaches?.kind).toBe("stack");
    // Only one pipe arrives at the stack, carrying both basins.
    const intoStack = [...net.runs.values()].filter((info) => info.outlet.kind === "stack");
    expect(intoStack).toHaveLength(1);
    expect(intoStack[0]!.dfu).toBe(2);
  });

  it("does not give a trap a second drain when connected again after another stack is added", () => {
    let model = apply(plumbedHouse(), [{ type: "plumbing.connectAllToNearestStack", payload: {} }]);
    model = apply(model, [
      { type: "plumbing.addStack", payload: { id: "st2", levelId: "g", position: { x: 5000, y: 5900 }, snapToWall: false } },
      { type: "plumbing.connectAllToNearestStack", payload: {} },
    ]);
    expect(runs(model, "drain").filter((r) => r.fromId === "sink")).toHaveLength(1);
    expect(codes(model)).not.toContain("plumbing.fixture.drain.duplicate");
  });

  it("flags a trap with two drains", () => {
    const model = apply(plumbedHouse(), [
      run("a", "g", "drain", [[5000, 5625], [4000, 5625], [4000, 4500]], { fromId: "sink", toId: "st", diameterMm: 50 }),
      run("b", "g", "drain", [[5000, 5625], [5000, 4500], [4000, 4500]], { fromId: "sink", diameterMm: 50 }),
    ]);
    const issue = validatePlumbing(model).find((i) => i.code === "plumbing.fixture.drain.duplicate");
    expect(issue?.severity).toBe("error");
    expect(issue?.fix?.type).toBe("element.remove");
  });

  it("adds up fixture units along a shared drain", () => {
    const model = apply(twoStorey(), [
      { type: "plumbing.addStack", payload: { id: "st", levelId: "g", position: { x: 4000, y: 5800 }, snapToWall: false } },
      ...[4500, 5400, 6300, 7200].flatMap((x, i) => [
        fixture(`s${i}`, "g", "kitchen-sink", x, 5600),
        run(`tail${i}`, "g", "drain", [[x, 5600], [x, 5800]], { fromId: `s${i}`, diameterMm: 50 }),
      ]),
      run("trunk", "g", "drain", [[7200, 5800], [6300, 5800], [5400, 5800], [4500, 5800], [4000, 5800]], { toId: "st", diameterMm: 38 }),
    ]);
    const net = drainNetwork(model);
    expect(net.runs.get("trunk")!.dfu).toBe(8);
    const issue = validatePlumbing(model).find((i) => i.id === "plumbing.run.dia.dfu.trunk");
    // four fixtures at 1.5 units each (the Canadian record, not the 2 the old house typed): 6 units on a 38 mm pipe need 50 mm
    expect(issue?.message).toContain("50 mm");
    for (const id of ["s0", "s1", "s2", "s3"]) expect(net.fixtures.get(id)?.reaches?.kind).toBe("stack");
  });

  it("flags a drain drawn from the stack out to the fixture, and flips it", () => {
    let model = apply(plumbedHouse(), [
      run("back", "g", "drain", [[4000, 4500], [4000, 5625], [5000, 5625]], { fromId: "st", toId: "sink", diameterMm: 50 }),
    ]);
    const issue = validatePlumbing(model).find((i) => i.code === "plumbing.drain.backwards");
    expect(issue?.fix).toEqual({ type: "plumbing.reverseRun", payload: { id: "back" } });
    model = reduce(model, issue!.fix!);
    expect(codes(model)).not.toContain("plumbing.drain.backwards");
  });

  it("needs twice the fall in small pipe", () => {
    const model = apply(twoStorey(), [
      run("small", "g", "drain", [[500, 500], [2500, 500]], { diameterMm: 50, slopePercent: 1 }),
      run("large", "g", "drain", [[500, 1500], [2500, 1500]], { diameterMm: 100, slopePercent: 1 }),
    ]);
    const ids = validatePlumbing(model).filter((i) => i.id.startsWith("plumbing.run.slope.range")).map((i) => i.elementIds[0]);
    expect(ids).toEqual(["small"]);
  });
});

describe("venting", () => {
  it("does not count a vent pipe that is connected to nothing", () => {
    const model = apply(plumbedHouse(), [
      run("d", "g", "drain", [[5000, 5625], [5000, 5000], [7000, 5000], [7000, 4000], [4000, 4000], [4000, 4500]], { fromId: "sink", toId: "st", diameterMm: 50 }),
      run("v", "g", "vent", [[4800, 5200], [6000, 5200]]),
    ]);
    const found = codes(model);
    expect(found).toContain("plumbing.vent.orphan");
    expect(found).toContain("plumbing.fixture.unvented");
  });

  it("lets a short trap arm vent through the stack, but not a long one", () => {
    const near = apply(plumbedHouse(), [
      run("d", "u", "drain", [[4275, 4300], [4000, 4300], [4000, 4500]], { fromId: "lav", toId: "st", diameterMm: 38 }),
    ]);
    expect(validatePlumbing(near).some((i) => i.id === "plumbing.fixture.unvented.lav")).toBe(false);
    const far = apply(plumbedHouse(), [
      run("d", "g", "drain", [[5000, 5625], [5000, 5000], [7000, 5000], [7000, 4000], [4000, 4000], [4000, 4500]], { fromId: "sink", toId: "st", diameterMm: 50 }),
    ]);
    const issue = validatePlumbing(far).find((i) => i.id === "plumbing.fixture.unvented.sink");
    expect(issue?.fix).toEqual({ type: "plumbing.ventFixture", payload: { fixtureId: "sink" } });
    const vented = reduce(far, issue!.fix!);
    expect(validatePlumbing(vented).some((i) => i.id === "plumbing.fixture.unvented.sink")).toBe(false);
  });
});

describe("stacks", () => {
  it("moves a stack asked for in the middle of a room into a wall on every floor", () => {
    const model = apply(twoStorey(), [
      { type: "plumbing.addStack", payload: { id: "st", levelId: "u", position: { x: 3000, y: 4500 } } },
    ]);
    const stacks = Object.values(model.elements).filter(isPlumbingStack);
    expect(stacks.map((s) => s.levelId).sort()).toEqual(["g", "u"]);
    for (const s of stacks) expect(s.position.x).toBe(4000);
    expect(codes(model).filter((c) => c.startsWith("plumbing.stack.place"))).toEqual([]);
  });

  it("flags a stack standing out in a room or outside the house", () => {
    const model = apply(twoStorey(), [
      { type: "plumbing.addStack", payload: { id: "room", levelId: "g", position: { x: 2000, y: 3000 }, snapToWall: false } },
      { type: "plumbing.addStack", payload: { id: "out", levelId: "g", position: { x: -3000, y: 3000 }, snapToWall: false, replicate: false } },
    ]);
    const found = codes(model);
    expect(found).toContain("plumbing.stack.place.exposed");
    expect(found).toContain("plumbing.stack.place.outside");
  });

  it("flags a stack running through a window", () => {
    const model = apply(twoStorey(), [
      {
        type: "element.add",
        payload: {
          element: {
            id: "win", kind: "window", systemId: "architecture", levelId: "g", wallId: "n_g", hostId: "n_g",
            offsetMm: 5000, widthMm: 1200, heightMm: 1200, sillHeightMm: 900, name: "Hall window",
          },
        },
      } as Command,
      { type: "plumbing.addStack", payload: { id: "st", levelId: "g", position: { x: 5600, y: 0 }, snapToWall: false } },
    ]);
    const issue = validatePlumbing(model).find((i) => i.code === "plumbing.stack.place.opening");
    expect(issue?.elementIds).toContain("win");
  });

  it("does not hold a stack that stops under the floor above: the importer runs it the height of the house", () => {
    // The old check's `plumbing.stack.roof`. A stack in the model is one thing between two datums, and an old house's stacks (drawn on one storey) come across from under the slab to above the roof
    // (`datum.synthetic`), so there is no stack here that ends under a floor.
    const model = apply(twoStorey(), [
      { type: "plumbing.addStack", payload: { id: "st", levelId: "g", position: { x: 4000, y: 4500 }, replicate: false } },
      fixture("wc", "g", "toilet", 4400, 3500),
      run("d", "g", "drain", [[4400, 3500], [4000, 3500], [4000, 4500]], { fromId: "wc", toId: "st", diameterMm: 75 }),
    ]);
    expect(codes(model)).not.toContain("plumbing.stack.roof");
  });

  it("widens a stack too small for what falls into it", () => {
    let model = apply(plumbedHouse(), [
      { type: "plumbing.connectAllToNearestStack", payload: {} },
    ]);
    const stackIds = Object.values(model.elements).filter(isPlumbingStack).map((s) => s.id);
    for (const id of stackIds) model = reduce(model, { type: "element.update", payload: { id, patch: { diameterMm: 50 } } });
    const issue = validatePlumbing(model).find((i) => i.code === "plumbing.stack.size");
    expect(issue?.fix?.type).toBe("plumbing.resizeStack");
    // the fix names the stack as the building does (`<stack>@<storey>`); the old shape this test holds names it by its own id
    const own = Object.values(model.elements).filter(isPlumbingStack).sort((a, b) => a.levelId.localeCompare(b.levelId))[0]!.id;
    model = reduce(model, { ...issue!.fix!, payload: { ...(issue!.fix!.payload as object), id: own } } as Command);
    expect(codes(model)).not.toContain("plumbing.stack.size");
  });

  it("sizes a stack at least as wide as the widest branch falling into it", () => {
    let model = apply(plumbedHouse(), [{ type: "plumbing.connectAllToNearestStack", payload: {} }]);
    const net = drainNetwork(model);
    const group = net.groupOf.get("st")!;
    const branch = [...net.runs.values()].find((info) => info.outlet.kind === "stack" && net.groupOf.get(info.outlet.id)?.id === group.id)!;
    for (const el of group.elements) model = reduce(model, { type: "element.update", payload: { id: el.id, patch: { diameterMm: 75 } } });
    model = reduce(model, { type: "element.update", payload: { id: branch.run.id, patch: { diameterMm: 100 } } });
    expect(codes(model)).toContain("plumbing.stack.size");
    for (const update of sizingUpdates(model, "waste")) model = reduce(model, update);
    expect(codes(model)).not.toContain("plumbing.stack.size");
  });

  it("needs a sewer connection and a building drain to it", () => {
    let model = apply(plumbedHouse(), [{ type: "element.remove", payload: { id: "san" } }]);
    model = apply(model, [{ type: "plumbing.connectAllToNearestStack", payload: {} }]);
    expect(codes(model)).toContain("plumbing.sewer.missing");
    model = apply(model, [fixture("san", "g", "sewer-connection", 4500, 6400)]);
    expect(codes(model)).toContain("plumbing.stack.sewer");
    model = apply(model, [{ type: "plumbing.connectStacksToSewer", payload: {} }]);
    expect(codes(model)).not.toContain("plumbing.stack.sewer");
    const building = runs(model, "drain").find((r) => r.toId === "san");
    expect(building?.diameterMm).toBeGreaterThanOrEqual(75);
  });
});

describe("water", () => {
  it("brings cold water from the street to the heater and sizes shared lines for their load", () => {
    const model = apply(plumbedHouse(), [{ type: "plumbing.supplyAllFromHeater", payload: {} }]);
    const net = supplyNetwork(model);
    expect(net.heaterFeed.get("wh")?.sourced).toBe(true);
    const main = runs(model, "supply-cold").find((r) => r.fromId === "ws");
    expect(main).toBeTruthy();
    expect(main!.diameterMm).toBeGreaterThanOrEqual(19);
    for (const id of ["sink", "wc", "lav", "shr", "fd"]) expect(net.cold.get(id)?.sourced).toBe(true);
    for (const id of ["sink", "dw", "lav", "shr"]) expect(net.hot.get(id)?.sourced).toBe(true);
    // The riser to the bathroom carries both its hot taps.
    const riser = runs(model, "supply-hot").find((r) => r.levelId === "g" && !r.toId)!;
    expect(net.runs.get(riser.id)!.fixtureIds.sort()).toEqual(["lav", "shr"]);
  });

  it("flags an upstairs line that starts in mid-air, and reruns the supply", () => {
    let model = apply(plumbedHouse(), [
      run("float", "u", "supply-cold", [[6000, 2000], [4400, 2000], [4400, 3500]], { toId: "wc", diameterMm: 12.7 }),
    ]);
    const issue = validatePlumbing(model).find((i) => i.code === "plumbing.supply.floating");
    expect(issue?.elementIds).toEqual(["float"]);
    model = reduce(model, issue!.fix!);
    expect(model.elements.float).toBeUndefined();
    expect(codes(model)).not.toContain("plumbing.supply.floating");
    expect(supplyNetwork(model).cold.get("wc")?.sourced).toBe(true);
  });

  it("feeds only cold water from the street when there is no heater", () => {
    const model = apply(plumbedHouse(), [
      { type: "element.remove", payload: { id: "wh" } },
      { type: "plumbing.supplyAllFromHeater", payload: {} },
    ]);
    expect(runs(model, "supply-hot")).toEqual([]);
    expect(supplyNetwork(model).cold.get("sink")?.sourced).toBe(true);
    expect(codes(model)).not.toContain("plumbing.supply.floating");
  });

  it("keeps hand-drawn lines when there is nothing to feed them from yet", () => {
    const model = apply(plumbedHouse(), [
      { type: "element.remove", payload: { id: "wh" } },
      { type: "element.remove", payload: { id: "ws" } },
      run("mine", "u", "supply-cold", [[6000, 2000], [4400, 2000], [4400, 3500]], { toId: "wc", diameterMm: 12.7 }),
      { type: "plumbing.supplyAllFromHeater", payload: {} },
    ]);
    expect(model.elements.mine).toBeDefined();
  });

  it("lays nothing new when the supply is run again", () => {
    const once = apply(plumbedHouse(), [{ type: "plumbing.supplyAllFromHeater", payload: {} }]);
    const twice = apply(once, [{ type: "plumbing.supplyAllFromHeater", payload: {} }]);
    expect(runs(twice).length).toBe(runs(once).length);
  });

  it("needs a water service", () => {
    const model = apply(plumbedHouse(), [{ type: "element.remove", payload: { id: "ws" } }]);
    expect(codes(model)).toContain("plumbing.service.missing");
  });

  it("feeds a floor drain's trap primer", () => {
    const model = apply(plumbedHouse(), [{ type: "plumbing.supplyAllFromHeater", payload: {} }]);
    expect(runs(model, "supply-cold").some((r) => r.toId === "fd")).toBe(true);
  });
});

describe("fixtures", () => {
  it("drains a dishwasher through the kitchen sink, and flags one with no sink", () => {
    const model = apply(twoStorey(), [fixture("dw", "g", "dishwasher", 5700, 5600, -90)]);
    expect(codes(model)).toContain("plumbing.fixture.dishwasher.sink");
    const withSink = apply(model, [fixture("sink", "g", "kitchen-sink", 5000, 5625, -90)]);
    expect(codes(withSink)).not.toContain("plumbing.fixture.dishwasher.sink");
    expect(drainNetwork(withSink).fixtures.get("sink")?.dfu).toBe(4);
  });

  it("keeps the water heater out of the stair", () => {
    const model = apply(twoStorey(), [fixture("wh", "g", "water-heater", 4800, 1500)]);
    expect(codes(model)).toContain("plumbing.heater.place");
  });
});

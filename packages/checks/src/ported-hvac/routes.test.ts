/** The walk of every run through the shell, one for the three trades: a pipe, a cable and a duct laid outdoors or across a stair opening are found in the building, and the editor offers the reroute that clears them. */
import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { electricalCommands } from "@/systems/electrical/commands";
import { hvacCommands } from "@/systems/hvac/commands";
import { plumbingCommands } from "@/systems/plumbing/commands";
import { twoStorey } from "@/systems/services/fixtures";
import { electricalFindings, hvacFindings, plumbingFindings } from "../index";
import "@/systems/electrical/elements";
import "@/systems/hvac/elements";
import "@/systems/plumbing/elements";

const reduce = createReduce({ ...plumbingCommands, ...electricalCommands, ...hvacCommands });

describe("the routes of pipes, cables and ducts", () => {
  it("flags a supply laid outdoors and reroutes it back inside", () => {
    const model = reduce(twoStorey(), {
      type: "plumbing.addRun",
      payload: { id: "run_out", levelId: "g", runType: "supply-cold", name: "Cold · Sink", points: [{ x: 500, y: 5000 }, { x: 500, y: 6400 }, { x: 3500, y: 6400 }, { x: 3500, y: 5000 }] },
    });
    const issue = plumbingFindings(model).find((i) => i.id === "plumbing.run.route.outside.run_out");
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toContain("“Cold · Sink”");
    // the fix carries the path the building judged lawful, and lays the run on it
    expect(issue?.fix).toMatchObject({ type: "plumbing.rerouteRun", payload: { id: "run_out" } });
    expect((issue!.fix!.payload as { points?: unknown[] }).points?.length).toBeGreaterThan(1);
    const fixed = reduce(model, issue!.fix!);
    expect(plumbingFindings(fixed).filter((i) => i.id.startsWith("plumbing.run.route"))).toEqual([]);
  });

  it("flags a cable laid outdoors and reroutes it back inside", () => {
    const model = reduce(twoStorey(), {
      type: "electrical.addWireRun",
      payload: { id: "wire_out", levelId: "g", points: [{ x: 1000, y: 1000 }, { x: 1000, y: -1500 }, { x: 3000, y: -1500 }, { x: 3000, y: 1000 }] },
    });
    const issue = electricalFindings(model).find((i) => i.id === "electrical.wire.route.outside.wire_out");
    expect(issue?.severity).toBe("error");
    // the fix carries the path the building judged lawful, and lays the run on it
    expect(issue?.fix).toMatchObject({ type: "electrical.rerouteWire", payload: { id: "wire_out" } });
    expect((issue!.fix!.payload as { points?: unknown[] }).points?.length).toBeGreaterThan(1);
    const fixed = reduce(model, issue!.fix!);
    expect(electricalFindings(fixed).filter((i) => i.id.startsWith("electrical.wire.route"))).toEqual([]);
  });

  it("says what a duct passes through by the names of the rooms", () => {
    const m = reduce(twoStorey(), {
      type: "hvac.addDuct",
      payload: { id: "deep", levelId: "g", points: [{ x: 500, y: 2000 }, { x: 3500, y: 2000 }], ductType: "supply-trunk", diameterMm: 350 },
    });
    const issue = hvacFindings(m).find((i) => i.code === "hvac.duct.bulkhead");
    expect(issue?.message).toMatch(/Living/);
  });
});

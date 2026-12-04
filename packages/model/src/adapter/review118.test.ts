/**
 * The review of PR 118, the findings that live in the importer and the shadow: a pipe is told from another whose id differs by case and the judge holds each to the importer's (1), a branch keeps its own
 * storey when its main moves away (2), a long route is simplified and said, never cut (5), and what the conversion says of a pipe the shadow puts in is kept (6).
 */
import { describe, expect, it } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { checkShadow, shadowStep, startShadow } from "./shadow";
import { importHouse, placeRun, runSpecOf, simplifyRoute, type RRun } from "./import";
import { studio } from "../slice/lab";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));
const AT = "2026-01-01T00:00:00.000Z";

const addRun = (levelId: string, id: string, points: { x: number; y: number }[], extra: Record<string, unknown> = {}): Command =>
  ({ type: "plumbing.addRun", payload: { id, levelId, runType: "supply-cold", points, diameterMm: 20, material: "PEX", ...extra } }) as Command;

function withRuns(commands: (level: string) => Command[]): { live: HouseModel; level: string } {
  let live = createSampleHouse(AT);
  const level = live.levels[0]!.id;
  for (const c of commands(level)) live = reduce(live, c);
  return { live, level };
}

describe("review of PR 118: the importer and the shadow", () => {
  it("1. two old pipes whose ids differ only by case are two pipes in the shadow, as in the importer, and the judge holds each pipe (not only their number) to the importer's", () => {
    const a = [{ x: 1000, y: 1000 }, { x: 3000, y: 1000 }];
    const b = [{ x: 1000, y: 2000 }, { x: 3000, y: 2200 }];
    const { live, level } = withRuns((l) => [addRun(l, "Pipe", a), addRun(l, "pipe", b)]);
    const shadow = startShadow(live)!;
    const imported = importHouse(live);
    expect(imported.ok).toBe(true);
    const mine = [shadow.ids.runs.get("Pipe"), shadow.ids.runs.get("pipe")];
    expect(mine[0]).toBeDefined();
    expect(mine[1]).toBeDefined();
    expect(mine[0]).not.toBe(mine[1]);
    expect(Object.keys(shadow.history.head.runs)).toHaveLength(2);
    // the shadow's ids are exactly the importer's
    if (imported.ok) expect(mine).toEqual([imported.ids.runs.get("Pipe"), imported.ids.runs.get("pipe")]);
    expect(checkShadow(shadow, live)).toEqual([]);
    // the same two pipes with their routes exchanged: the same number of pipes, and not the same pipes
    const swapped = reduce(reduce(live, { type: "element.update", payload: { id: "Pipe", patch: { points: b } } }), { type: "element.update", payload: { id: "pipe", patch: { points: a } } });
    expect(level).toBeDefined();
    expect(checkShadow(shadow, swapped)).toContain("runs.set");
  });

  it("2. a branch keeps its own storey when its main is to be on another: what its ends give is read against the pipes as they are to be", () => {
    const doc = studio().head;
    const two = { ...doc, storeys: { ...doc.storeys, s1: doc.storeys["s0"]! } } as typeof doc;
    const branch = (storey: string): RRun => ({ id: "branch", old: "branch", storey, system: "supply-cold", from: { kind: "run", ref: "main" }, to: { kind: "open" }, pts: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], drop: 0, slopePct: 0, diameter: 200, material: "PEX", slope: false });
    const known = new Set(["main", "branch"]);
    // the main is to be on s1, the branch is on s0: the branch says so
    expect(placeRun(two, branch("s0"), known, () => {}, () => "s1")!.storey).toBe("s0");
    // the main is to be on s0 with it: the branch says nothing of its own
    expect(placeRun(two, branch("s0"), known, () => {}, () => "s0")!.storey).toBeUndefined();
  });

  it("5. a route of 80 points keeps its ends and 64 points, and the loss says it was simplified", () => {
    const pts = Array.from({ length: 80 }, (_, i) => ({ x: i * 100, y: (i % 2) * 30 + i }));
    const said: string[] = [];
    const spec = runSpecOf({ id: "long", kind: "plumbing.run", systemId: "plumbing", levelId: "L", runType: "supply-cold", points: pts.map((p) => ({ x: p.x / 10, y: p.y / 10 })), diameterMm: 20, material: "PEX", elevationMm: 300 } as never, {
      storeyOf: () => "s0",
      fixtureOf: () => undefined,
      stackOf: () => undefined,
      runOf: () => undefined,
      id: "long",
      say: (code) => said.push(code),
    })!;
    // the spec carries every point; the importer and the shadow place it
    expect(spec.pts).toHaveLength(80);
    const doc = studio().head;
    const run = placeRun(doc, spec, new Set(["long"]), (code) => said.push(code))!;
    expect(run.path).toHaveLength(64);
    expect(run.path[0]).toEqual(spec.pts[0]);
    expect(run.path.at(-1)).toEqual(spec.pts[79]);
    expect(said).toContain("run.route-simplified");
    // simplifying is by the least bend: a straight line of points loses its middle points and nothing else
    const straight = Array.from({ length: 10 }, (_, i) => ({ x: i * 100, y: 0 }));
    expect(simplifyRoute(straight, 4)).toHaveLength(4);
    expect(simplifyRoute(straight, 4)[0]).toEqual(straight[0]);
    expect(simplifyRoute(straight, 4).at(-1)).toEqual(straight[9]);
  });

  it("6. a pipe put in by the shadow that names something missing keeps the loss, as the importer says it", () => {
    const { live, level } = withRuns(() => []);
    const shadow = startShadow(live)!;
    const add = addRun(level, "late", [{ x: 1000, y: 1000 }, { x: 2000, y: 1000 }], { toId: "nothing-with-this-id" });
    const after = reduce(live, add);
    const res = shadowStep(shadow, live, [add], after, { at: AT });
    expect(res.shadow).not.toBeNull();
    const kept = res.shadow!.history.losses.filter((l) => l.code === "run.end-lost" && l.at === "elements/late");
    expect(kept).toHaveLength(1);
    // the importer says the same of the same house
    const fresh = importHouse(after);
    expect(fresh.ok && fresh.history.losses.some((l) => l.code === "run.end-lost" && l.at === "elements/late")).toBe(true);
  });
});

/**
 * The picture, the pipe and the obligation: the new model derived into today's engine shape, the ledger run on it.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseHouseModel } from "@hearth/engine/src/core/model/schema";
import { stairPlanForRoom } from "@hearth/engine/src/core/model/queries";
import { isRoom } from "@hearth/engine/src/core/model/guards";
import { commit, undo, canonical } from "./index";
import { CATALOGUE } from "./catalogue";
import { NBC_STAIR_WIDTH, NPC_FIXTURE_LOADS, NPC_MIN_SLOPE, diff, ledgerOf, obligationsOf, recordOf, runLength, slopePercent, toEngine, STAMP } from "./adapter";
import { AT, buildSlice, drainTx, mm, P, tx } from "./slice/house";
import { must } from "./slice/lab";

const stamp = STAMP;

describe("today's engine shape, derived from the new model", () => {
  const { history, spaces } = buildSlice();
  const house = toEngine(history.head, { stamp });

  it("is a valid house for the engine as it is today", () => {
    expect(() => parseHouseModel(JSON.parse(JSON.stringify(house)))).not.toThrow();
    expect(house.levels.map((l) => [l.id, l.elevationMm, l.heightMm])).toEqual([
      ["s_ground", 0, 2700],
      ["s_upper", 2700, 2700],
    ]);
  });

  it("is the same house every time it is derived: nothing in it comes from a clock or a counter", () => {
    expect(canonical(toEngine(history.head, { stamp }))).toBe(canonical(house));
  });

  it("holds one room for each space, drawn inside its walls rather than on their centrelines", () => {
    const rooms = Object.values(house.elements).filter(isRoom);
    expect(rooms.map((r) => r.id).sort()).toEqual(Object.values(history.head.spaces).map((s) => s.id).sort());
    const living = rooms.find((r) => r.id === spaces.living)!;
    // 6000 mm between centrelines, less half of the 200 mm outer wall and half of the 100 mm inner wall: 100 + 50 each side.
    const xs = living.polygon.map((p) => p.x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([100, 5950]);
  });

  it("makes one stair room per storey from the one stair assembly, and both can be climbed", () => {
    const rooms = Object.values(house.elements).filter(isRoom).filter((r) => r.roomType === "stair");
    expect(rooms.map((r) => r.levelId).sort()).toEqual(["s_ground", "s_upper"]);
    for (const r of rooms) expect(stairPlanForRoom(house, r)?.fits, r.levelId).toBe(true);
    expect(Object.keys(history.head.stairs)).toEqual(["stair_main"]);
  });

  it("follows the walls: moving a corner moves the room and keeps its identity", () => {
    const widened = must(history, tx("wide", ["g", "u"].flatMap((p) => [
      { op: "node.move" as const, id: `${p}_nw` as never, to: P(-1000, 0) },
      { op: "node.move" as const, id: `${p}_sw` as never, to: P(-1000, 7000) },
    ]), "Widen the west side"));
    const next = toEngine(widened.head, { stamp });
    const before = Object.values(house.elements).filter(isRoom).find((r) => r.id === spaces.living)!;
    const after = Object.values(next.elements).filter(isRoom).find((r) => r.id === spaces.living)!;
    expect(Math.min(...before.polygon.map((p) => p.x))).toBe(100);
    expect(Math.min(...after.polygon.map((p) => p.x))).toBe(-900);
    // Same room, new outline: the walls are the only thing that was edited.
    expect(after.name).toBe("Living room");
  });

  it("puts a roof over the walls, a half wall and the overhang beyond the centrelines, pitched as the roof says", () => {
    const roof = house.elements["roof_main"] as { polygon: { x: number; y: number }[]; pitchDeg: number; roofType: string };
    const xs = roof.polygon.map((p) => p.x);
    // 100 mm to the face of the outer wall + 450 mm overhang beyond the centreline.
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([-550, 9550]);
    expect(roof.pitchDeg).toBeCloseTo(26.565, 2);
    expect(roof.roofType).toBe("gable");
  });

  it("makes one stack element per storey it crosses, as the engine expects, from one stack", () => {
    const stacks = Object.values(house.elements).filter((e) => e.kind === "plumbing.stack");
    expect(stacks.map((s) => s.levelId).sort()).toEqual(["s_ground", "s_upper"]);
    expect(Object.keys(history.head.stacks)).toEqual(["stack_main"]);
  });
});

describe("one pipe", () => {
  const { history } = buildSlice();

  it("takes its demand from the catalogue, and the catalogue agrees with the verified Canadian record", () => {
    const loads = NPC_FIXTURE_LOADS.value as Record<string, { units: number }>;
    expect(NPC_FIXTURE_LOADS.status).toBe("verified");
    for (const kind of Object.keys(CATALOGUE) as (keyof typeof CATALOGUE)[]) {
      // the four utilities have no row in the code's table: their load is 0, and they say where their facts come from
      if (CATALOGUE[kind].demand.record === "engine-catalog") {
        expect(["water-heater", "hose-bib", "water-service", "sewer-connection"], kind).toContain(kind);
        expect(CATALOGUE[kind].demand.drainageFixtureUnits, kind).toBe(0);
        continue;
      }
      expect(CATALOGUE[kind].demand.drainageFixtureUnits, kind).toBe(loads[kind]!.units);
      expect(CATALOGUE[kind].demand.record).toBe(NPC_FIXTURE_LOADS.id);
    }
  });

  it("has nothing an author could type for demand: the derived fixture carries the catalogue's number", () => {
    const house = toEngine(history.head, { stamp });
    const toilet = house.elements["fx_toilet"] as { dfu: number };
    expect(toilet.dfu).toBe(4);
    expect(Object.keys(history.head.fixtures["fx_toilet"]!).sort()).toEqual(["at", "id", "kind", "rotation", "storey"]);
  });

  it("joins a named port of a fixture to a stack with one edge, and refuses a port that is not a drain", () => {
    const ok = commit(history, drainTx("pipe", 250));
    expect(ok.ok).toBe(true);
    const bad = commit(history, tx("pipe2", [{ op: "run.add", id: "run_cold" as never, from: { fixture: "fx_toilet" as never, port: "cold" }, to: { stack: "stack_main" as never, storey: "s_upper" as never }, path: [], drop: mm(5), diameter: mm(75) }]));
    expect(!bad.ok && bad.reasons.map((r) => r.code)).toEqual(["run.port-type"]);
    const missing = commit(history, tx("pipe3", [{ op: "run.add", id: "run_nope" as never, from: { fixture: "fx_toilet" as never, port: "elbow" }, to: { stack: "stack_main" as never, storey: "s_upper" as never }, path: [], drop: mm(5), diameter: mm(75) }]));
    expect(!missing.ok && missing.reasons.map((r) => r.code)).toEqual(["ref.missing"]);
  });

  it("derives the fall from the drop and the length; the slope is never stored", () => {
    const h = must(history, drainTx("pipe", 250));
    const run = h.head.runs["run_toilet"]!;
    expect(Object.keys(run)).not.toContain("slope");
    expect(runLength(h.head, run)).toBeGreaterThan(5000);
    expect(slopePercent(h.head, run)).toBeCloseTo((250 / runLength(h.head, run)) * 100, 6);
  });

  it("is gone with its fixture: removing the toilet takes its pipe with it, in the same transaction", () => {
    const h = must(history, drainTx("pipe", 250));
    const gone = must(h, tx("rm", [{ op: "fixture.remove", id: "fx_toilet" as never }]));
    expect(gone.head.runs["run_toilet"]).toBeUndefined();
    const back = undo(gone, { id: "u", at: AT, author: { person: "owner" } });
    expect(back.ok && back.history.head.runs["run_toilet"]).toBeDefined();
  });
});

describe("one obligation, on a verified Canadian record", () => {
  const { history } = buildSlice();

  it("stair width: proven, with the numbers, on NBC Alberta Edition 2023 9.8.2.1", () => {
    const ledger = ledgerOf(history.head);
    const [width] = obligationsOf(ledger, "stair.width");
    expect(width).toBeDefined();
    expect(width!.state).toBe("proven");
    expect(width!.provisional).toBe(false);
    expect(width!.required).toBe(NBC_STAIR_WIDTH.value.withinDwellingMm);
    expect(Number(width!.measured)).toBeGreaterThanOrEqual(860);
    expect(width!.basis).toMatchObject({ kind: "code", jurisdiction: "alberta", record: "nbc-ae-2023/9.8.2.1" });
    expect(recordOf(width!)!.status).toBe("verified");
  });

  it("drain fall: failed with the measured and the required value; the fix closes it, and the ledger says so by difference", () => {
    const flat = must(history, drainTx("drain-flat", 50));
    const before = ledgerOf(flat.head);
    const [fall] = obligationsOf(before, "plumbing.drain-fall");
    expect(fall).toBeDefined();
    expect(fall!.state).toBe("failed");
    expect(fall!.required).toBe(NPC_MIN_SLOPE.value.percent);
    expect(Number(fall!.measured)).toBeLessThan(2);
    expect(fall!.basis).toMatchObject({ kind: "code", jurisdiction: "canada", record: "npc-2020/2.4.8.1" });
    expect(recordOf(fall!)!.status).toBe("verified");
    expect(fall!.satisfy).toMatchObject({ code: "set-fall", params: { minPercent: 2 } });

    // Replace the pipe with one that falls enough: remove and add in one transaction.
    const fixed = must(
      flat,
      tx("drain-fix", [
        { op: "run.remove", id: "run_toilet" as never },
        { op: "run.add", id: "run_toilet" as never, from: { fixture: "fx_toilet" as never, port: "drain" }, to: { stack: "stack_main" as never, storey: "s_upper" as never }, path: [], drop: 250 as never, diameter: mm(75) },
      ]),
    );
    const after = ledgerOf(fixed.head);
    const [now] = obligationsOf(after, "plumbing.drain-fall");
    expect(now!.state).toBe("proven");
    expect(Number(now!.measured)).toBeGreaterThanOrEqual(2);
    const d = diff(before, after);
    expect(d.closed.map((c) => c.after.kind)).toContain("plumbing.drain-fall");
    expect(d.worsened.map((c) => c.after.kind)).not.toContain("plumbing.drain-fall");
  });

  it("does not call the whole house ready: the slice models no structure, supply or vents, and the ledger says so", () => {
    const ledger = ledgerOf(history.head);
    expect(ledger.ready).toBe(false);
    expect(ledger.summary.failed).toBeGreaterThan(0);
    expect(ledger.summary.proven).toBeGreaterThan(0);
  });
});

describe("the package boundary", () => {
  const root = join(__dirname);
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
    });

  it("imports the engine and the rules only inside src/adapter, and never anything from src/ of the app", () => {
    for (const file of files(root)) {
      if (file === __filename) continue; // this file names the patterns it looks for
      const text = readFileSync(file, "utf8");
      const inAdapter = file.startsWith(join(root, "adapter"));
      const isTest = file.endsWith(".test.ts");
      if (!inAdapter && !isTest) expect(text, file).not.toMatch(/from "@hearth\/(engine|rules)/);
      expect(text, file).not.toMatch(/from "(\.\.\/)+src\//);
      expect(text, file).not.toMatch(/from "react|from "three|from "zustand/);
    }
  });
});

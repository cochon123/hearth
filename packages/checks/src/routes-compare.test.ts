/**
 * How the runs go through the shell, the old shape's walk against the building's: every run the two disagree on has an exact inventory entry (`fixtures/routes-differences.json`), and its reason is
 * checked: the walk given the old drawing's walls and the building's spaces judges the old run exactly as the building's walk does, so the difference is in the spaces and in nothing else.
 */
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { buildingPlan } from "@hearth/compiler";
import { realHouses } from "@hearth/compiler/testing";
import { houseClimate } from "@hearth/engine/src/core/model/settings";
import { ServiceSpace, inspectServiceRunIn, tradeContextIn, type ServiceTrade } from "@hearth/engine/services";
import { serviceSpace } from "@hearth/engine/src/systems/services";
import { buildingOfDoc, shapeIdOf, sourceOf } from "./index";
import explained from "../fixtures/routes-differences.json";
import frozen from "../fixtures/routes-old.json";

/** The runs the old walk flagged, as it flagged them (fixtures/routes-old.json, frozen before its subjects were deleted). */
interface OldRun { id: string; levelId: string; trade: ServiceTrade; points: { x: number; y: number }[]; depthMm: number; widthMm: number | null; terminals: { x: number; y: number }[] | null; was: string[]; clears: string[] }

const REASONS: Record<string, string> = {
  "building-spaces": "Where the old drawing had open air the building has a space: a wall-enclosed face the old drawing never had, a room the walls make larger than its drawn outline, or a sliver the walk forgives between a room and its wall. With the old drawing's walls and the building's spaces the old run is judged as the building judges it.",
};

describe("the walk of every run through the shell, the building's against the old shape's", () => {
  it("accounts for every difference on the bench, samples and fixture houses", () => {
    const rows: { house: string; run: string; trade: string; was: string[]; now: string[]; clearsWas: string[]; clearsNow: string[]; reason: string }[] = [];
    for (const house of realHouses()) {
      const source = sourceOf(house.old)!;
      const back = shapeIdOf(source);
      const building = buildingOfDoc(source.doc);
      const plan = buildingPlan(building);
      const now = new Map(building.routes.runs.map((r) => [back(r.run), r]));
      const climate = houseClimate(house.old.settings);
      const oldRuns = (frozen as unknown as Record<string, OldRun[]>)[house.label] ?? [];
      // a run the building flags that the old walk did not is no part of the inventory: there is none, and there must stay none
      for (const id of now.keys()) expect(oldRuns.some((r) => r.id === id), `${house.label}: ${id} is flagged by the building and not by the old walk`).toBe(true);
      for (const s of oldRuns) {
        const was = s.was;
        const kinds = (now.get(s.id)?.flags ?? []).map((f) => f.kind).sort();
        const clearsNow = [...(now.get(s.id)?.clears ?? [])].sort();
        // the findings the reroute clears are part of what the old walk said: compared too, so a changed reroute shows
        if (JSON.stringify(was) === JSON.stringify(kinds) && JSON.stringify(s.clears) === JSON.stringify(clearsNow)) continue;
        // the old drawing's walls and structure, the building's spaces
        const old = serviceSpace(house.old, s.levelId);
        const storey = source.storeys.get(s.levelId) ?? s.levelId;
        const mixed = new ServiceSpace({
          levelId: s.levelId,
          walls: old.walls.map((w) => w.wall),
          rooms: plan.roomsOn(storey),
          ceilingStructure: old.structure.ceiling.map((m) => m.element),
          floorStructure: old.structure.floor.map((m) => m.element),
          hasLevelAbove: old.hasLevelAbove,
          hasLevelBelow: old.hasLevelBelow,
        });
        const counter = inspectServiceRunIn(mixed, tradeContextIn(climate, mixed, s.trade, s.depthMm), s.trade, s.points, { depthMm: s.depthMm, widthMm: s.widthMm ?? undefined, terminals: s.terminals ?? undefined }).map((f) => f.kind).sort();
        rows.push({ house: house.label, run: s.id, trade: s.trade, was, now: kinds, clearsWas: s.clears, clearsNow, reason: JSON.stringify(counter) === JSON.stringify(kinds) ? "building-spaces" : "UNEXPLAINED" });
      }
    }
    if (process.env["HEARTH_WRITE_FIXTURES"]) writeFileSync(new URL("../fixtures/routes-differences.json", import.meta.url), JSON.stringify(rows, null, 1) + "\n");
    expect(rows.filter((r) => r.reason === "UNEXPLAINED")).toEqual([]);
    for (const row of explained) expect(REASONS[row.reason], JSON.stringify(row)).toBeTruthy();
    expect(rows).toEqual(explained);
  }, 300_000);
});

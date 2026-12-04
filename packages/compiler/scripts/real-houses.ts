/**
 * Real houses for the compiler to chew on: the bench houses in `tools/bench/houses`, the engine's own sample houses and its architecture fixtures, each brought into the
 * new model by the model's importer (`importHouse`, the same call `pnpm model:import` makes) and handed over as a new-model document. The old house is kept beside
 * the new one so a script can draw today's plan of it for the picture.
 *
 * This file is for scripts and tests; the compiler itself never reads an old house.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { importHouse } from "@hearth/model/adapter";
import type { Doc, History } from "@hearth/model";
import { safeParseHouseModel } from "@hearth/engine/src/core/model/schema";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import { createNotASquareHouse } from "@hearth/engine/src/core/samples/not-a-square";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { twoStorey } from "@hearth/engine/src/systems/services/fixtures";
import { buildDefaultHouse, buildSampleHouse } from "@hearth/engine/src/systems/sample";
import benchmark from "@hearth/engine/src/systems/architecture/fixtures/validation-cases.json";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(here, "../../..");

export interface RealHouse {
  /** `bench:<file>`, `sample:<name>` or `fixture:<id>`. */
  label: string;
  old: HouseModel;
  history: History;
  doc: Doc;
  /** Old wall id to the walls it became in the new document. */
  wallIds: Map<string, string[]>;
  walls: number;
  /** How many places the importer said an old wall and room disagreed or a thing was left out. */
  losses: number;
  /** The importer's losses by code (`opening.dropped`, `stair.no-partner`, `face.no-room`...). */
  report: Record<string, number>;
}

const NOW = "2026-01-01T00:00:00.000Z";

function makeCase(fixture: any): HouseModel { // eslint-disable-line @typescript-eslint/no-explicit-any
  const base = createEmptyHouse("2026-09-23T00:00:00.000Z");
  const elements: HouseModel["elements"] = {};
  for (const r of fixture.rooms ?? []) elements[r.id] = { id: r.id, kind: "room", systemId: "architecture", levelId: r.levelId, name: r.id, roomType: r.roomType, tags: r.tags, polygon: r.polygon };
  for (const w of fixture.walls ?? []) elements[w.id] = { id: w.id, kind: "wall", systemId: "architecture", levelId: w.levelId, name: w.id, a: w.a, b: w.b, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: w.wallRole };
  for (const w of fixture.windows ?? []) elements[w.id] = { id: w.id, kind: "window", systemId: "architecture", levelId: w.levelId, name: w.id, wallId: w.wallId, offsetMm: w.offsetMm, widthMm: w.widthMm, heightMm: w.heightMm, sillHeightMm: w.sillHeightMm };
  for (const d of fixture.doors ?? []) elements[d.id] = { id: d.id, kind: "door", systemId: "architecture", levelId: d.levelId, name: d.id, wallId: d.wallId, offsetMm: d.offsetMm, widthMm: d.widthMm, heightMm: 2100, swing: "left", doorType: "single" };
  for (const r of fixture.roofs ?? []) elements[r.id] = { id: r.id, kind: "roof", systemId: "architecture", levelId: r.levelId, name: r.id, polygon: r.polygon, pitchDeg: 22.5, roofType: "hip" };
  return { ...base, id: `case_${fixture.id}`, levels: fixture.levels, elements };
}

/** The old houses, by label, without importing them. */
export function oldHouses(): { label: string; house: HouseModel }[] {
  const out: { label: string; house: HouseModel }[] = [];
  const dir = join(REPO, "tools/bench/houses");
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
      const parsed = safeParseHouseModel(JSON.parse(readFileSync(join(dir, f), "utf8")));
      if (parsed.success) out.push({ label: `bench:${f.replace(/\.json$/, "")}`, house: parsed.data });
    }
  }
  const samples: [string, HouseModel][] = [
    ["empty", createEmptyHouse(NOW)],
    ["two-storey", createSampleHouse(NOW)],
    ["not-a-square", createNotASquareHouse(NOW)],
    ["sample", buildSampleHouse(NOW)],
    ["default", buildDefaultHouse(NOW)],
    ["services", twoStorey()],
  ];
  for (const [n, h] of samples) out.push({ label: `sample:${n}`, house: h });
  for (const c of benchmark.cases as any[]) out.push({ label: `fixture:${c.id}`, house: makeCase(c) }); // eslint-disable-line @typescript-eslint/no-explicit-any
  return out;
}

/** Every old house that imports, as a new-model document. A house the importer refuses is left out (the importer's report says why). */
export function realHouses(): RealHouse[] {
  const out: RealHouse[] = [];
  for (const { label, house } of oldHouses()) {
    const r = importHouse(house);
    if (!r.ok) continue;
    const walls = Object.keys(r.history.head.walls).length;
    if (walls === 0) continue;
    out.push({ label, old: house, history: r.history, doc: r.history.head, wallIds: r.ids.walls, walls, losses: Object.values(r.report.losses).reduce((a, b) => a + b, 0), report: { ...r.report.losses } });
  }
  return out;
}

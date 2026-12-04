/**
 * Every old-format house this machine can show the importer: the saved houses (and their snapshots and backups) under the usual Hearth state folders, the bench houses,
 * the engine's architecture fixtures and services fixture, and the sample houses. Deduplicated by content; each is named by a short hash, never by what is in it.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { safeParseHouseModel } from "@hearth/engine/src/core/model/schema";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import { createNotASquareHouse } from "@hearth/engine/src/core/samples/not-a-square";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { twoStorey } from "@hearth/engine/src/systems/services/fixtures";
import { buildDefaultHouse, buildSampleHouse } from "@hearth/engine/src/systems/sample";
import benchmark from "@hearth/engine/src/systems/architecture/fixtures/validation-cases.json";

export interface Source {
  /** `kind:hash`, where kind says where it came from and the hash is of its content. */
  label: string;
  kind: "saved" | "snapshot" | "bench" | "fixture" | "sample";
  house: HouseModel;
}

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");

function walk(dir: string, out: string[], depth = 0): void {
  if (depth > 6 || !existsSync(dir)) return;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const p = join(dir, n);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (n === "node_modules" || n === ".git" || n === ".next") continue;
      walk(p, out, depth + 1);
    } else if (n.endsWith(".json") && st.size < 30_000_000) out.push(p);
  }
}

const hashOf = (h: HouseModel): string => {
  const { createdAt: _c, updatedAt: _u, ...rest } = h as unknown as Record<string, unknown>;
  void _c;
  void _u;
  return createHash("sha1").update(JSON.stringify(rest).replace(/_[0-9a-f]{8,12}(?![0-9a-z])/g, "_#")) // a sample house mints random ids; its name must not depend on them
   .digest("hex").slice(0, 8);
};

/** `local: false` leaves out this machine's own saved houses: what is in the repository and the engine only (what a test may rely on). */
export function discover(extraRoots: string[] = [], options: { local?: boolean } = {}): Source[] {
  const found = new Map<string, Source>();
  const add = (kind: Source["kind"], house: HouseModel) => {
    const h = hashOf(house);
    if (!found.has(h)) found.set(h, { label: `${kind}:${h}`, kind, house });
  };
  // The sample builders stamp the time into the house; a fixed one keeps a sample's name the same from one run to the next, so a failure can be replayed.
  const NOW = "2026-01-01T00:00:00.000Z";
  for (const s of [createEmptyHouse(NOW), createSampleHouse(NOW), createNotASquareHouse(NOW), buildSampleHouse(NOW), buildDefaultHouse(NOW), twoStorey()]) add("sample", s);
  for (const c of benchmark.cases as any[]) add("fixture", makeCase(c)); // eslint-disable-line @typescript-eslint/no-explicit-any
  const roots = options.local === false ? [join(repo, "tools/bench/houses"), ...extraRoots] : [join(repo, "tools/bench/houses"), join(homedir(), ".config"), join(homedir(), ".hearth"), join(repo, ".hearth-perf"), ...extraRoots];
  const files: string[] = [];
  for (const r of roots) {
    if (r === join(homedir(), ".config")) {
      // Only Hearth's own folders under .config.
      for (const n of existsSync(r) ? readdirSync(r) : []) if (n.startsWith("hearth")) walk(join(r, n), files);
    } else walk(r, files);
  }
  for (const f of files.sort()) {
    let text: string;
    try {
      text = readFileSync(f, "utf8");
    } catch {
      continue;
    }
    if (!text.includes('"levels"') || !text.includes('"elements"')) continue;
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      continue;
    }
    const parsed = safeParseHouseModel(data);
    if (!parsed.success) continue;
    const kind: Source["kind"] = f.includes("/snapshots/") ? "snapshot" : f.includes("tools/bench") ? "bench" : "saved";
    add(kind, parsed.data);
  }
  return [...found.values()];
}

/** One of the engine's architecture validation cases as a house (as its own test builds it). */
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

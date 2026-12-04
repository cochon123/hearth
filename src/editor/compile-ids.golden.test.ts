/**
 * Slice 0 of docs/rebuild/step5-explore-building-only.md: the ids a reader gets for a product of the building (`oldIdOf`, `oldIdsOf`) and the pairing of a level with its storey are what the document says,
 * and nothing is carried to them. Two checks, on every real house:
 *
 *  - against the shadow of the old house, while there is one: the answer of each source of the document equals what the importer's and the shadow's maps (`live.shadow.ids`) say, which is what the readers
 *    were given before this slice. Written out here, since the code that made them is gone from `compile-view.ts`.
 *  - against the golden (`__golden__/compile-ids.json`): the same answers, frozen from the code before this slice, one line for each house (the number of sources asked about and a hash of every answer,
 *    sorted), so that the proof outlives the shadow. Two houses make their cables' ids at random (`sample:sample`, `sample:default`: the hash is not the same from one run to the next), so they are in the
 *    first check only.
 *
 * A golden that is missing fails. To write it again from the code at hand (it should never be needed): `HEARTH_WRITE_GOLDEN=1`.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { realHouses } from "@hearth/compiler/testing";
import { importHouse, STAMP, toEngine } from "@hearth/model/adapter";
import { liveOf, shapeIdsOf } from "@hearth/model/live";
import { buildSampleHouse } from "@/systems/sample";
import { compileLive } from "./compile-view";
import { aWindow, edit, open, parts, slide } from "./compile-view.fixtures";
import type { Command } from "@/core/commands/types";

const GOLDEN = new URL("./__golden__/compile-ids.json", import.meta.url).pathname;
const COLLECTIONS = ["walls", "openings", "spaces", "roofs", "furniture", "fixtures", "posts", "beams", "runs", "fittings", "lines", "stacks"] as const;
const DOC_KEY: Record<(typeof COLLECTIONS)[number], string> = { walls: "walls", openings: "openings", spaces: "spaces", roofs: "roofs", furniture: "furnishings", fixtures: "fixtures", posts: "posts", beams: "beams", runs: "runs", fittings: "fittings", lines: "lines", stacks: "stacks" };
const AT_RANDOM = new Set(["sample:sample", "sample:default"]);

/** What `backMap` of `compile-view.ts` said before this slice, from the shadow's maps. */
function fromShadow(ids: ReturnType<typeof liveOf>["shadow"]["ids"] & { stacks?: ReadonlyMap<string, string> }) {
  const back = new Map<string, string>();
  for (const [old, now] of ids.walls) for (const id of now) back.set(`walls/${id}`, old);
  for (const [old, now] of ids.openings) back.set(`openings/${now}`, old);
  for (const [old, now] of ids.roofs) back.set(`roofs/${now}`, old);
  for (const [old, now] of ids.rooms) back.set(`spaces/${now}`, old);
  for (const [kind, map] of [["furniture", ids.furnishings], ["fixtures", ids.fixtures], ["posts", ids.posts], ["beams", ids.beams], ["runs", ids.runs], ["fittings", ids.services], ["lines", ids.services]] as const) {
    for (const [old, now] of map) back.set(`${kind}/${now}`, old);
  }
  const stacks = new Map<string, string[]>();
  for (const [old, now] of ids.stacks ?? []) stacks.set(`stacks/${now}`, [...(stacks.get(`stacks/${now}`) ?? []), old]);
  return { oldIdOf: (source: string) => back.get(source) ?? stacks.get(source)?.[0] ?? null, oldIdsOf: (source: string) => stacks.get(source) ?? [] };
}

async function questions() {
  const p = await parts();
  return realHouses().map((h) => {
    const live = liveOf(h.history, { id: h.old.id, createdAt: h.old.createdAt });
    const compiled = compileLive(p, live.model, live, null);
    const doc = live.history.head as unknown as Record<string, Record<string, unknown>>;
    const sources: string[] = [];
    for (const kind of COLLECTIONS) for (const id of Object.keys(doc[DOC_KEY[kind]] ?? {}).sort()) sources.push(`${kind}/${id}`);
    return { label: h.label, live, compiled, sources };
  });
}

describe("the ids of a building's products, on every real house", () => {
  it("are what the shadow of the old house says, for every entity of the document and every level", async () => {
    for (const { label, live, compiled, sources } of await questions()) {
      const was = fromShadow(live.shadow.ids);
      const differ = sources.filter((s) => compiled.oldIdOf(s) !== was.oldIdOf(s) || compiled.oldIdsOf?.(s).join(",") !== was.oldIdsOf(s).join(","));
      expect(differ, `${label}: sources with another id`).toEqual([]);
      expect([...compiled.storeyOfLevel].sort(), `${label}: levels`).toEqual([...live.shadow.storeys].sort());
      expect([...compiled.levelOfStorey].sort(), `${label}: storeys`).toEqual([...live.shadow.storeys].map(([level, storey]) => [storey, level]).sort());
    }
  }, 300_000);

  it("are the ones frozen before the shadow's maps were taken away", async () => {
    const got: Record<string, { sources: number; hash: string }> = {};
    for (const { label, compiled, sources } of await questions()) {
      if (AT_RANDOM.has(label)) continue;
      const lines = sources.map((source) => `${source}\t${compiled.oldIdOf(source) ?? "-"}\t${(compiled.oldIdsOf?.(source) ?? []).join(",")}`);
      for (const [level, storey] of [...compiled.storeyOfLevel].sort()) lines.push(`level\t${level}\t${storey}`);
      for (const [storey, level] of [...compiled.levelOfStorey].sort()) lines.push(`storey\t${storey}\t${level}`);
      got[label] = { sources: lines.length, hash: createHash("sha1").update(lines.join("\n")).digest("hex") };
    }
    if (process.env.HEARTH_WRITE_GOLDEN === "1") {
      mkdirSync(dirname(GOLDEN), { recursive: true });
      writeFileSync(GOLDEN, `${JSON.stringify(got, null, 2)}\n`);
      return;
    }
    expect(existsSync(GOLDEN), "the golden is missing: it is written only with HEARTH_WRITE_GOLDEN=1").toBe(true);
    const frozen = JSON.parse(readFileSync(GOLDEN, "utf8")) as typeof got;
    expect(Object.keys(got).sort()).toEqual(Object.keys(frozen).sort());
    const differ = Object.keys(frozen).filter((label) => JSON.stringify(got[label]) !== JSON.stringify(frozen[label]));
    expect(differ, `houses whose ids changed: ${differ.join(", ")}`).toEqual([]);
  }, 300_000);

  it("stay the shape's own, where the shape has one, through a session of edits: a wall drawn, a wall drawn through a wall, a window slid", async () => {
    const p = await parts();
    for (const label of ["sample:two-storey", "bench:b03-ranch", "bench:b02-family"]) {
      const house = realHouses().find((h) => h.label === label)!;
      let live = open(house.old);
      const level = live.model.levels[0]!.id;
      const wall = Object.values(live.model.elements).find((e) => e.kind === "wall" && e.levelId === level) as unknown as { id: string; a: { x: number; y: number }; b: { x: number; y: number } };
      const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
      live = edit(live, { type: "architecture.addWall", payload: { id: "session-wall", levelId: level, a: { x: mid.x, y: mid.y }, b: { x: mid.x + 500, y: mid.y + 2500 } } } as Command, "a wall");
      live = edit(live, { type: "architecture.addWall", payload: { id: "session-through", levelId: level, a: { x: mid.x - 3000, y: mid.y + 1200 }, b: { x: mid.x + 3000, y: mid.y + 1200 } } } as Command, "a wall through");
      const w = aWindow(live.model);
      if (w) live = edit(live, slide(w.id, w.offsetMm + 150), "a window slid");
      const compiled = compileLive(p, live.model, live, null);
      const doc = live.history.head as unknown as Record<string, Record<string, unknown>>;
      const shape = live.model.elements as Record<string, { kind: string }>;
      const wrong: string[] = [];
      // the id given for a wall, an opening and a room is an element of the shape (a roof, a fixture, a pipe or a fitting may be left out by the shape, and is not asked)
      for (const kind of ["walls", "openings", "spaces"] as const) {
        for (const id of Object.keys(doc[DOC_KEY[kind]] ?? {})) {
          const shapeId = compiled.oldIdOf(`${kind}/${id}`);
          if (shapeId !== null && !(shapeId in shape)) wrong.push(`${kind}/${id} -> ${shapeId} is not in the shape`);
        }
      }
      // and every wall, opening and room of the shape is what some source says it is
      const named = new Set<string>();
      for (const kind of ["walls", "openings", "spaces"] as const) for (const id of Object.keys(doc[DOC_KEY[kind]] ?? {})) { const x = compiled.oldIdOf(`${kind}/${id}`); if (x) named.add(x); }
      for (const [id, e] of Object.entries(shape)) if ((e.kind === "wall" || e.kind === "door" || e.kind === "window" || e.kind === "room") && !named.has(id)) wrong.push(`${id} (${e.kind}) is no source's`);
      expect(wrong, `${label} after the edits`).toEqual([]);
    }
  }, 300_000);

  it("answer with the id the shape would have given where the shape leaves a thing out: a room with no walls round it and its roof, a pipe it cannot place, a fitting of a kind it does not know", () => {
    const made = importHouse(buildSampleHouse("2026-01-01T00:00:00.000Z"), { snapMm: 60 });
    if (!made.ok) throw new Error("the sample house does not import");
    const doc = structuredClone(made.history.head) as typeof made.history.head;
    const room = Object.values(doc.spaces)[0]!;
    doc.datums.attic_floor = { ...Object.values(doc.datums)[0]!, id: "attic_floor", elevation: 9000 } as never;
    doc.datums.attic_top = { ...Object.values(doc.datums)[0]!, id: "attic_top", elevation: 11000 } as never;
    doc.storeys.attic = { id: "attic", name: "Attic", floor: "attic_floor", top: "attic_top" } as never;
    doc.spaces.orphan = { ...room, id: "orphan", storey: "attic", anchor: { x: 123456, y: 654321 } } as never;
    doc.roofs.orphan_roof = { ...Object.values(doc.roofs)[0]!, id: "orphan_roof", storey: "attic", spaces: ["orphan"] } as never;
    doc.fittings.odd = { ...Object.values(doc.fittings)[0]!, id: "odd", system: "hvac", kind: "flux-capacitor" } as never;
    doc.runs.lost = { ...Object.values(doc.runs)[0]!, id: "lost", from: { fixture: "nowhere", port: "out" }, to: { fixture: "nowhere", port: "in" }, storey: undefined } as never;
    const shape = toEngine(doc, { stamp: STAMP }).elements as Record<string, unknown>;
    const ids = shapeIdsOf(doc);
    for (const [source, id] of [["spaces/orphan", "orphan"], ["roofs/orphan_roof", "orphan_roof"], ["fittings/odd", "odd"], ["runs/lost", "lost"]] as const) {
      expect(ids.idOf(source), source).toBe(id);
      expect(shape[id], `${source}: the shape keeps nothing by ${id}`).toBeUndefined();
    }
    expect(ids.idOf("spaces/not-there")).toBeNull();
  });

  it("know a piece of furniture by either word a source gives it: furniture/<id> and furnishings/<id>", () => {
    const made = importHouse(buildSampleHouse("2026-01-01T00:00:00.000Z"), { snapMm: 60 });
    if (!made.ok) throw new Error("the sample house does not import");
    const doc = made.history.head;
    const id = Object.keys(doc.furnishings)[0]!;
    const ids = shapeIdsOf(doc);
    expect(ids.idOf(`furniture/${id}`)).toBe(id);
    expect(ids.idOf(`furnishings/${id}`)).toBe(id);
    expect(ids.idOf("furnishings/none")).toBeNull();
  });
});

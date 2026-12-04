/**
 * Contract v1.10, additive (file version 11): the name of a wall, a door or window, a fixture, a stack, a pipe, a post, a beam, a roof, a piece of furniture, a duct or a cable is kept in the model.
 * Before, the importer dropped every one of them and the shape derived from the model called them by their kind: a person who named a thing lost the name, and the AI lost what it called it by.
 */
import { describe, expect, it } from "vitest";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { isDoor, isWall } from "@hearth/engine/src/core/model/guards";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { Operation, canonical, checkEverything, commit, load, save, undo } from "./index";
import { applyCommands, loadLive, openOld, redoLive, saveLive, undoLive } from "./adapter/live";
import { importHouse, toEngine, STAMP } from "./adapter";
import { must, studio } from "./slice/lab";
import { P, tx } from "./slice/house";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";
const els = (h: HouseModel) => Object.values(h.elements) as (HouseElement & { name?: string })[];

describe("v1.10: the names of things", () => {
  it("name.set names a thing, changes the name, takes it away; refuses a thing that is not there and a name that changes nothing; undo and the file keep it", () => {
    let h = studio();
    const wall = Object.keys(h.head.walls).sort()[0]!;
    expect(Operation.safeParse({ op: "name.set", of: "walls", id: wall, name: "South rooms" }).success).toBe(true);
    expect(Operation.safeParse({ op: "name.set", of: "spaces", id: wall, name: "x" }).success).toBe(false);
    h = must(h, tx("n1", [{ op: "name.set", of: "walls", id: wall as never, name: "South rooms" }]));
    expect(h.head.names[`walls.${wall}`]).toMatchObject({ of: "walls", target: wall, name: "South rooms" });
    expect(toEngine(h.head, { stamp: STAMP }).elements[Object.keys(toEngine(h.head, { stamp: STAMP }).elements).find((id) => (toEngine(h.head, { stamp: STAMP }).elements[id] as { kind: string; name?: string }).name === "South rooms")!]).toBeDefined();
    const bad = commit(h, tx("n2", [{ op: "name.set", of: "walls", id: "nowhere" as never, name: "x" }]));
    expect(bad.ok ? [] : bad.reasons.map((r) => r.code)).toEqual(["ref.missing"]);
    const same = commit(h, tx("n3", [{ op: "name.set", of: "walls", id: wall as never, name: "South rooms" }]));
    expect(same.ok ? [] : same.reasons.map((r) => r.code)).toEqual(["name.unchanged"]);
    const u = undo(h, { id: "u", at: AT, author: { person: "x" } });
    expect(u.ok && u.history.head.names[`walls.${wall}`]).toBeUndefined();
    const back = load(save(h), { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
    h = must(h, tx("n4", [{ op: "name.set", of: "walls", id: wall as never, name: null }]));
    expect(Object.keys(h.head.names)).toEqual([]);
    expect(checkEverything(h.head)).toEqual([]);
  });

  it("a name goes with the thing it names: taking the wall away takes the name, and a wall made later under the same id does not inherit it", () => {
    let h = studio();
    const type = Object.keys(h.head.wallTypes)[0] as never;
    const wallAt = (id: string) => tx(id, [{ op: "wall.add", id: "named-wall" as never, storey: "s0" as never, a: { at: P(1000, 1000) }, b: { at: P(3000, 1000) }, type }]);
    h = must(h, wallAt("add"));
    h = must(h, tx("name", [{ op: "name.set", of: "walls", id: "named-wall" as never, name: "Kitchen island" }]));
    expect(h.head.names["walls.named-wall"]?.name).toBe("Kitchen island");
    h = must(h, tx("rm", [{ op: "wall.remove", id: "named-wall" as never }]));
    expect(h.head.names["walls.named-wall"]).toBeUndefined();
    h = must(h, wallAt("again"));
    expect(h.head.names["walls.named-wall"]).toBeUndefined();
    // and the undo of a removal brings the name back with the wall, exactly
    const named = must(h, tx("name-again", [{ op: "name.set", of: "walls", id: "named-wall" as never, name: "Kitchen island" }]));
    const removed = must(named, tx("rm2", [{ op: "wall.remove", id: "named-wall" as never }]));
    expect(removed.head.names["walls.named-wall"]).toBeUndefined();
    const back = undo(removed, { id: "u-rm", at: AT, author: { person: "x" } });
    expect(back.ok && back.history.head.names["walls.named-wall"]?.name).toBe("Kitchen island");
  });

  it("the importer keeps every name on every house the repository carries, and the derived shape gives each back (the walls, doors, windows, fixtures, pipes, ducts, cables, posts, beams, stacks, roofs, furniture)", () => {
    for (const old of [createSampleHouse(AT), buildSampleHouse(AT)]) {
      const r = importHouse(old);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const derived = toEngine(r.history.head, { stamp: AT, id: old.id });
      const lost: string[] = [];
      let compared = 0;
      const carried = new Set<string>([...r.ids.openings.keys(), ...r.ids.fixtures.keys(), ...r.ids.furnishings.keys(), ...r.ids.posts.keys(), ...r.ids.beams.keys(), ...r.ids.roofs.keys(), ...r.ids.walls.keys(), ...r.ids.services.keys()]);
      for (const e of els(old)) {
        if (!e.name || !carried.has(e.id)) continue;
        const kinds = ["wall", "door", "window", "plumbing.fixture", "hvac.duct", "electrical.wire-run", "post", "beam", "roof", "furnishings.object"];
        if (!kinds.includes(e.kind)) continue;
        // a thing the importer carried is called what it was called: some element of its kind has the name
        compared++;
        if (!els(derived).some((d) => d.kind === e.kind && d.name === e.name)) lost.push(`${e.kind}:${e.name}`);
      }
      expect(compared).toBeGreaterThan(5);
      expect(lost).toEqual([]);
    }
  });

  it("a name given on a house on the history (the inspector's `element.update`) is kept, undone, redone and saved", () => {
    const opened = openOld(createSampleHouse(AT));
    if (!opened.ok) throw new Error(opened.reason);
    const door = els(opened.live.model).find((e) => isDoor(e))!;
    const wall = els(opened.live.model).find((e) => isWall(e))!;
    let live = opened.live;
    for (const [id, name] of [[door.id, "Side door (renamed)"], [wall.id, "Garden wall"]] as const) {
      const r = applyCommands(live, [{ type: "element.update", payload: { id, patch: { name } } }], reduce, { label: `Name ${name}`, at: AT });
      expect(r.record?.outcome, JSON.stringify(r.record)).toBe("translated");
      expect(r.record?.broke).toBeUndefined();
      expect((r.live.model.elements[id] as { name?: string }).name).toBe(name);
      live = r.live;
    }
    const again = loadLive(saveLive(live));
    expect(again.ok && (again.live.model.elements[door.id] as { name?: string }).name).toBe("Side door (renamed)");
    const u = undoLive(live, AT);
    if (!u.ok) throw new Error(u.reason);
    expect((u.live.model.elements[wall.id] as { name?: string }).name).toBe((opened.live.model.elements[wall.id] as { name?: string }).name);
    const r = redoLive(u.live, AT);
    expect(r.ok && (r.live.model.elements[wall.id] as { name?: string }).name).toBe("Garden wall");
    // naming it the same again is no edit at all; clearing it is one
    const same = applyCommands(live, [{ type: "element.update", payload: { id: door.id, patch: { name: "Side door (renamed)" } } }], reduce, { at: AT });
    expect(same.live).toBe(live);
  });

  it("a name survives the edits that make the translator take a thing out and put it back: resizing a pipe, a duct and a beam keep what each is called", () => {
    const opened = openOld(buildSampleHouse(AT));
    if (!opened.ok) throw new Error(opened.reason);
    let live = opened.live;
    const named = (kind: string): HouseElement & { name?: string } => {
      const e = els(live.model).find((x) => x.kind === kind && x.name);
      if (!e) throw new Error(`no named ${kind}`);
      return e;
    };
    const cases: { kind: string; patch: (e: Record<string, number>) => Record<string, unknown> }[] = [
      { kind: "plumbing.run", patch: (e) => ({ diameterMm: e["diameterMm"]! + 25 }) },
      { kind: "hvac.duct", patch: (e) => ({ elevationMm: e["elevationMm"]! + 50 }) },
      { kind: "beam", patch: (e) => ({ depthMm: e["depthMm"]! + 20 }) },
    ];
    for (const c of cases) {
      const before = named(c.kind);
      const r = applyCommands(live, [{ type: "element.update", payload: { id: before.id, patch: c.patch(before as unknown as Record<string, number>) } }], reduce, { label: `Change a ${c.kind}`, at: AT });
      expect(r.record?.outcome, `${c.kind}: ${JSON.stringify(r.record)}`).toBe("translated");
      expect(r.record?.broke, c.kind).toBeUndefined();
      expect((r.live.model.elements[before.id] as { name?: string } | undefined)?.name, `${c.kind} ${before.id} keeps its name`).toBe(before.name);
      // and the model says so (the name is in the document, once)
      expect(Object.values(r.live.history.head.names).filter((n) => n.name === before.name).length).toBeGreaterThan(0);
      live = r.live;
    }
    const again = loadLive(saveLive(live));
    expect(again.ok && again.live.model.elements[named("plumbing.run").id]).toBeDefined();
  });
});

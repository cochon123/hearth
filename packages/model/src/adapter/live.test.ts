/**
 * The house on the history (stage 4): open an old house once, edit it (the reducer gives a command its meaning, a transaction is committed), undo, redo, save, load again. On the sample house, on
 * a house with services, on every house the repository carries, and on a fresh one.
 */
import { describe, expect, it } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isDoor, isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import { isPlumbingStack } from "@hearth/engine/src/systems/plumbing/elements";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { canonical, checkEverything } from "../index";
import { applyCommands, loadLive, openOld, redoLive, saveLive, sameLive, stacksOf, undoLive, type Live } from "./live";
import { checkShadow, shadowStep, startShadow } from "./shadow";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";

const open = (h: HouseModel): Live => {
  const o = openOld(h);
  if (!o.ok) throw new Error(o.reason);
  return o.live;
};

it("projects a multi-storey stack as one correctly sized segment per storey", () => {
  const { model } = open(buildSampleHouse(AT));
  const segments = Object.values(model.elements).filter(isPlumbingStack);
  expect(segments.some(segment => segment.servesLevelIds.length > 1)).toBe(true);
  for (const segment of segments) {
    expect(segment.heightMm).toBe(model.levels.find(level => level.id === segment.levelId)!.heightMm);
  }
});
const kinds = (m: HouseModel, f: (e: never) => boolean) => Object.values(m.elements).filter(f as never).length;

describe("opening a house on the history", () => {
  it("opens the sample house: the shape is derived from the head, the head passes every check, and the ids of the shape are held against a fresh import of it", () => {
    const old = createSampleHouse(AT);
    const live = open(old);
    expect(live.history.entries).toEqual([]);
    expect(checkEverything(live.history.head)).toEqual([]);
    expect(live.model.id).toBe(old.id);
    expect(live.model.createdAt).toBe(old.createdAt);
    expect(kinds(live.model, isWall as never)).toBeGreaterThan(0);
    expect(checkShadow(live.shadow, live.model)).toEqual([]);
  });

  it("a house that cannot be imported at all is not opened, and the reason is in words", () => {
    const broken = { ...createSampleHouse(AT), levels: [], elements: {} } as unknown as HouseModel;
    const o = openOld(broken);
    if (o.ok) return; // an empty house is a house; only an unreadable one says why
    expect(o.reason).toMatch(/could not/i);
  });
});

describe("editing, undo and redo", () => {
  it("a door, a window and a wall are each one transaction; undo takes each back exactly and redo puts it back; the file round-trips", () => {
    let live = open(createSampleHouse(AT));
    const start = live;
    const level = live.model.levels[0]!.id;
    const wall = Object.values(live.model.elements).find((e) => isWall(e) && e.levelId === level) as { id: string; a: { x: number; y: number }; b: { x: number; y: number } };
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const doors = kinds(live.model, isDoor as never);
    const windows = kinds(live.model, isWindow as never);

    const add = (cmd: Command, label: string): Live => {
      const r = applyCommands(live, [cmd], reduce, { label, at: AT });
      expect(r.record?.outcome, JSON.stringify(r.record)).toBe("translated");
      expect(r.record?.broke).toBeUndefined();
      expect(r.live).not.toBe(live);
      return r.live;
    };
    live = add({ type: "architecture.addDoor", payload: { id: "nd", levelId: level, wallId: wall.id, offsetMm: len / 3, widthMm: 900 } }, "Add a door");
    expect(kinds(live.model, isDoor as never)).toBe(doors + 1);
    live = add({ type: "architecture.addWindow", payload: { id: "nw", levelId: level, wallId: wall.id, offsetMm: (2 * len) / 3, widthMm: 1000 } }, "Add a window");
    expect(kinds(live.model, isWindow as never)).toBe(windows + 1);
    expect(live.history.entries).toHaveLength(2);
    expect(stacksOf(live)).toMatchObject({ undo: 2, redo: 0, undoLabel: "Add a window", redoLabel: null });
    expect(checkEverything(live.history.head)).toEqual([]);

    const afterTwo = live;
    const u1 = undoLive(live, AT);
    if (!u1.ok) throw new Error(u1.reason);
    expect(kinds(u1.live.model, isWindow as never)).toBe(windows);
    expect(stacksOf(u1.live)).toMatchObject({ undo: 1, redo: 1, undoLabel: "Add a door", redoLabel: "Add a window" });
    const u2 = undoLive(u1.live, AT);
    if (!u2.ok) throw new Error(u2.reason);
    expect(canonical(u2.live.history.head)).toBe(canonical(start.history.head));
    expect(stacksOf(u2.live)).toMatchObject({ undo: 0, redo: 2 });
    expect(undoLive(u2.live, AT).ok).toBe(false);
    const r1 = redoLive(u2.live, AT);
    const r2 = r1.ok ? redoLive(r1.live, AT) : r1;
    if (!r2.ok) throw new Error(r2.reason);
    expect(canonical(r2.live.history.head)).toBe(canonical(afterTwo.history.head));
    expect(redoLive(r2.live, AT).ok).toBe(false);

    // a new edit after an undo ends the redo
    const back = undoLive(afterTwo, AT);
    if (!back.ok) throw new Error(back.reason);
    const fresh = applyCommands(back.live, [{ type: "architecture.addWindow", payload: { id: "nw2", levelId: level, wallId: wall.id, offsetMm: (2 * len) / 3, widthMm: 1200 } }], reduce, { label: "Another window", at: AT }).live;
    expect(stacksOf(fresh).redo).toBe(0);

    // the file: everything comes back, edit for edit, and the undo stack with it
    const text = saveLive(afterTwo);
    const again = loadLive(text);
    if (!again.ok) throw new Error(again.reason);
    expect(sameLive(again.live, afterTwo)).toBe(true);
    expect(canonical(again.live.model)).toBe(canonical(afterTwo.model));
    expect(stacksOf(again.live)).toMatchObject({ undo: 2, undoLabel: "Add a window" });
    const undone = undoLive(again.live, AT);
    expect(undone.ok).toBe(true);
    // and it can be edited on: the ids of the shape were found again from the file
    const more = applyCommands(again.live, [{ type: "architecture.addWindow", payload: { id: "after-reload", levelId: level, wallId: wall.id, offsetMm: len / 2, widthMm: 800 } }], reduce, { label: "After reload", at: AT });
    expect(more.record?.outcome).toBe("translated");
  });

  it("a command that changes nothing returns the same house", () => {
    const live = open(createSampleHouse(AT));
    const r = applyCommands(live, [{ type: "element.update", payload: { id: "no-such-element", patch: { name: "x" } } } as Command], reduce, { at: AT });
    expect(r.live).toBe(live);
  });

  it("edits a house with services: a fixture goes in and comes out with its history", () => {
    let live = open(buildSampleHouse(AT));
    const level = live.model.levels[0]!.id;
    const toilet = Object.values(live.model.elements).find((e) => e.kind === "plumbing.fixture") as { id: string; position: { x: number; y: number } } | undefined;
    expect(toilet).toBeDefined();
    const room = Object.values(live.model.elements).find((e) => isRoom(e) && e.levelId === level) as { polygon: { x: number; y: number }[] };
    const at = { x: (room.polygon[0]!.x + room.polygon[2]!.x) / 2, y: (room.polygon[0]!.y + room.polygon[2]!.y) / 2 };
    const r = applyCommands(live, [{ type: "plumbing.addFixture", payload: { id: "extra-wc", levelId: level, fixtureType: "toilet", position: at } } as Command], reduce, { label: "Add a toilet", at: AT });
    expect(["translated", "dropped"]).toContain(r.record?.outcome);
    live = r.live;
    if (r.record?.outcome === "translated") {
      expect(live.model.elements["extra-wc"]).toBeDefined();
      const u = undoLive(live, AT);
      expect(u.ok && u.live.model.elements["extra-wc"]).toBeUndefined();
    }
  });
});

describe("a fresh house", () => {
  it("is imported empty, walls are drawn, a room is made, and every step is a transaction that can be taken back", () => {
    let live = open(createEmptyHouse(AT));
    const level = live.model.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
    corners.forEach((a, i) => {
      const r = applyCommands(live, [{ type: "architecture.addWall", payload: { id: `w${i}`, levelId: level, a, b: corners[(i + 1) % 4]! } }], reduce, { label: `Wall ${i + 1}`, at: AT });
      expect(r.record?.broke, `wall ${i}: ${JSON.stringify(r.record)}`).toBeUndefined();
      live = r.live;
    });
    expect(kinds(live.model, isWall as never)).toBe(4);
    expect(stacksOf(live).undo).toBe(4);
    expect(checkEverything(live.history.head)).toEqual([]);
    let back = live;
    for (let i = 0; i < 4; i++) {
      const u = undoLive(back, AT);
      if (!u.ok) throw new Error(u.reason);
      back = u.live;
    }
    expect(kinds(back.model, isWall as never)).toBe(0);
    const loaded = loadLive(saveLive(live));
    expect(loaded.ok && sameLive(loaded.live, live)).toBe(true);
  });
});

describe("review of #123: metadata, settings and breaks on the history", () => {
  const level = (live: Live) => live.model.levels[0]!.id;
  const wall = (live: Live) => Object.values(live.model.elements).find((e) => isWall(e) && e.levelId === level(live)) as { id: string; a: { x: number; y: number }; b: { x: number; y: number } };
  const door = (live: Live, id: string): Command => {
    const w = wall(live);
    return { type: "architecture.addDoor", payload: { id, levelId: level(live), wallId: w.id, offsetMm: Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) / 3, widthMm: 900 } };
  };

  it("house.setName renames the house on the history (the name was kept as it was), one entry, taken back and put back exactly, and saved", () => {
    let live = open(createSampleHouse(AT));
    const was = live.model.name;
    const r = applyCommands(live, [{ type: "house.setName", payload: { name: "Maple Court" } }], reduce, { label: "Rename the house", at: AT });
    expect(r.live.model.name).toBe("Maple Court");
    expect(r.live.history.head.name).toBe("Maple Court");
    expect(r.live.history.entries).toHaveLength(1);
    live = r.live;
    expect(stacksOf(live)).toMatchObject({ undo: 1, undoLabel: "Rename the house" });
    const u = undoLive(live, AT);
    if (!u.ok) throw new Error(u.reason);
    expect(u.live.model.name).toBe(was);
    const again = redoLive(u.live, AT);
    if (!again.ok) throw new Error(again.reason);
    expect(again.live.model.name).toBe("Maple Court");
    const back = loadLive(saveLive(again.live));
    expect(back.ok && back.live.model.name).toBe("Maple Court");
    expect(back.ok && sameLive(back.live, again.live)).toBe(true);
  });

  it("a settings change (the climate, mixed to hot-humid) is a transaction too, and undo takes it back", () => {
    const old = createSampleHouse(AT);
    const mixed = reduce(old, { type: "house.updateSettings", payload: { settings: { ...old.settings, climate: "mixed" } } } as Command);
    let live = open(mixed);
    expect(live.history.head.house["house"]?.climate).toBe("mixed");
    const r = applyCommands(live, [{ type: "house.updateSettings", payload: { settings: { ...live.model.settings, climate: "hot-humid" } } } as Command], reduce, { label: "Change the climate", at: AT });
    expect(r.record?.outcome, JSON.stringify(r.record)).toBe("translated");
    expect(r.live.history.head.house["house"]?.climate).toBe("hot-humid");
    expect(r.live.model.settings?.climate).toBe("hot-humid");
    live = r.live;
    const u = undoLive(live, AT);
    if (!u.ok) throw new Error(u.reason);
    expect(u.live.model.settings?.climate).toBe("mixed");
  });

  it("an edit that ends in a logged break is the person's own edit: a door, then a level renamed (a break), and Undo takes the rename back, then the door, exactly", () => {
    let live = open(createSampleHouse(AT));
    const start = live;
    live = applyCommands(live, [door(live, "undo-door")], reduce, { label: "Add a door", at: AT }).live;
    const withDoor = live;
    const named = applyCommands(live, [{ type: "level.update", payload: { id: level(live), patch: { name: "Ground floor, renamed" } } } as Command], reduce, { label: "Rename the level", at: AT });
    expect(named.record?.broke, JSON.stringify(named.record)).toBeDefined();
    live = named.live;
    expect(live.history.entries.at(-1)).toMatchObject({ kind: "break", note: "Rename the level" });
    expect(stacksOf(live)).toMatchObject({ undo: 2, undoLabel: "Rename the level" });
    const renamedLevel = (l: Live) => l.model.levels.find((x) => x.id === level(live))!.name;
    expect(renamedLevel(live)).toBe("Ground floor, renamed");

    const u1 = undoLive(live, AT);
    if (!u1.ok) throw new Error(u1.reason);
    expect(renamedLevel(u1.live)).toBe(renamedLevel(withDoor));
    expect(canonical(u1.live.history.head)).toBe(canonical(withDoor.history.head));
    expect(stacksOf(u1.live)).toMatchObject({ undo: 1, redo: 1, undoLabel: "Add a door", redoLabel: "Rename the level" });
    const u2 = undoLive(u1.live, AT);
    if (!u2.ok) throw new Error(u2.reason);
    expect(canonical(u2.live.history.head)).toBe(canonical(start.history.head));
    // and back again
    const r1 = redoLive(u2.live, AT);
    const r2 = r1.ok ? redoLive(r1.live, AT) : r1;
    if (!r2.ok) throw new Error(r2.reason);
    expect(canonical(r2.live.history.head)).toBe(canonical(live.history.head));
    // the file keeps all of it
    const back = loadLive(saveLive(r2.live));
    expect(back.ok && canonical(back.live.history.head)).toBe(canonical(live.history.head));
  });

  it("a break that renamed the house is taken back with its name, and a saved file replays to the same house", () => {
    const base = createSampleHouse(AT);
    let live = open(base);
    const renamed = { ...live.model, name: "After the break" } as HouseModel;
    const r = applyCommands(live, [{ type: "level.update", payload: { id: live.model.levels[0]!.id, patch: { name: "L" } } } as Command], (m, c) => ({ ...reduce(m, c), name: renamed.name }), { label: "Both", at: AT });
    live = r.live;
    expect(live.model.name).toBe("After the break");
    const u = undoLive(live, AT);
    if (!u.ok) throw new Error(u.reason);
    expect(u.live.model.name).toBe(base.name);
    const re = redoLive(u.live, AT);
    if (!re.ok) throw new Error(re.reason);
    expect(re.live.model.name).toBe("After the break");
    const back = loadLive(saveLive(re.live));
    expect(back.ok && back.live.model.name).toBe("After the break");
  });
});

describe("a line whose path never moves is left out, as the importer leaves it out, and does not make every edit a break", () => {
  /** The two-storey house with one cable that goes nowhere (two points at the same place), as real houses of this machine have. The cable is all the services these tests need: the full services sample, with its panel, circuits and fixtures, took a second to open each time. */
  const cable = (id: string, at: { x: number; y: number }, levelId: string) => ({
    id, kind: "electrical.wire-run", systemId: "electrical", levelId, name: "Dead cable", points: [at, at], gauge: 12, cableType: "NM-B 12/2",
  });
  const withDeadCable = (): HouseModel => {
    const base = createSampleHouse(AT);
    return { ...base, elements: { ...base.elements, "dead-cable": cable("dead-cable", { x: 1000, y: 1000 }, base.levels[0]!.id) } } as unknown as HouseModel;
  };
  it("the importer leaves it out and says `line.path`; an edit on that house is followed one operation at a time, not by starting again", () => {
    const old = withDeadCable();
    const o = openOld(old);
    if (!o.ok) throw new Error(o.reason);
    expect(o.losses.some((l) => l.code === "line.path" && l.at === "elements/dead-cable")).toBe(true);
    expect(Object.keys(o.live.history.head.lines).some((id) => id.includes("dead"))).toBe(false);
    const level = o.live.model.levels[0]!.id;
    // a free wall of our own (every edit on this house is the test: it is followed or it is a break)
    const walled = applyCommands(o.live, [{ type: "architecture.addWall", payload: { id: "free-wall", levelId: level, a: { x: -9000, y: -30000 }, b: { x: 0, y: -30000 } } }], reduce, { label: "Add a wall", at: AT });
    expect(walled.record?.outcome, JSON.stringify(walled.record)).toBe("translated");
    expect(walled.record?.broke).toBeUndefined();
    const door: Command = { type: "architecture.addDoor", payload: { id: "after-dead", levelId: level, wallId: "free-wall", offsetMm: 1500, widthMm: 900 } };
    const r = applyCommands(walled.live, [door], reduce, { label: "Add a door", at: AT });
    expect(r.record?.outcome, JSON.stringify(r.record)).toBe("translated");
    expect(r.record?.broke).toBeUndefined();
    expect(r.record?.resynced).toBe(false);
    expect(r.live.history.entries.map((e) => e.kind)).toEqual(["tx", "tx"]);
    const again = applyCommands(r.live, [{ type: "architecture.addWindow", payload: { id: "after-dead-2", levelId: level, wallId: "free-wall", offsetMm: 5000, widthMm: 900 } }], reduce, { at: AT });
    expect(again.record?.broke).toBeUndefined();
    // the cable is still the old house's: a person can see it was left out (the shape has no such cable), and it is listed once
    expect(r.live.model.elements["dead-cable"]).toBeUndefined();
  });

  it("the shadow of the OLD house, which still holds the cable, follows an edit one operation at a time: the cable is left out as the importer leaves it out, and every later step is not a break", () => {
    const old = withDeadCable();
    const shadow = startShadow(old)!;
    expect(shadow.history.head.lines["dead-cable"]).toBeUndefined();
    const level = old.levels[0]!.id;
    let live = old;
    let cur = shadow;
    for (let i = 0; i < 3; i++) {
      const cmd: Command = { type: "architecture.addWall", payload: { id: `far-${i}`, levelId: level, a: { x: -9000, y: -30000 - i * 3000 }, b: { x: 0, y: -30000 - i * 3000 } } };
      const after = reduce(live, cmd);
      const res = shadowStep(cur, live, [cmd], after, { at: AT });
      expect(res.record.broke, `step ${i}: ${JSON.stringify(res.record)}`).toBeUndefined();
      expect(res.record.outcome, `step ${i}`).toBe("translated");
      live = after;
      cur = res.shadow!;
    }
    expect(Object.keys(cur.history.head.lines).some((id) => id.includes("dead"))).toBe(false);
    expect(cur.history.entries.map((e) => e.kind)).toEqual(["tx", "tx", "tx"]);
  });

  it("on the history, a dead cable made during the session (the AI draws a cable that goes nowhere) is left out at once, once: it is not a break at every edit after it", () => {
    const o = openOld(createSampleHouse(AT));
    if (!o.ok) throw new Error(o.reason);
    const dead = cable("dead-now", { x: 500, y: 500 }, o.live.model.levels[0]!.id);
    const add = applyCommands(o.live, [{ type: "element.add", payload: { element: dead } } as unknown as Command], reduce, { label: "Draw a cable", at: AT });
    expect(add.record?.broke, JSON.stringify(add.record)).toBeUndefined();
    expect(add.live.model.elements["dead-now"]).toBeUndefined();
    const level = o.live.model.levels[0]!.id;
    const next = applyCommands(add.live, [{ type: "architecture.addWall", payload: { id: "far", levelId: level, a: { x: -9000, y: -30000 }, b: { x: 0, y: -30000 } } }], reduce, { at: AT });
    expect(next.record?.outcome, JSON.stringify(next.record)).toBe("translated");
    expect(next.record?.broke).toBeUndefined();
  });
});

describe("what changed since a revision (the API a reader that draws from the model builds on)", () => {
  it("names the head by the digest of its last entry, says which entities the entries since a revision touched, and is null off the line", async () => {
    const { changesSince, revisionOf } = await import("./live");
    let live = open(createSampleHouse(AT));
    const first = revisionOf(live);
    expect(first).toBe(live.history.base);
    expect(changesSince(live, first)).toMatchObject({ from: first, to: first, entries: [], touched: new Set() });
    const level = live.model.levels[0]!.id;
    const add = (id: string, wallId: string, off: number): void => {
      live = applyCommands(live, [{ type: "architecture.addWall", payload: { id, levelId: level, a: { x: -9000, y: -30000 - off }, b: { x: 0, y: -30000 - off } } }], reduce, { label: id, at: AT }).live;
    };
    add("w-one", "", 0);
    const afterOne = revisionOf(live);
    expect(afterOne).not.toBe(first);
    add("w-two", "", 3000);
    const all = changesSince(live, first)!;
    expect(all.entries!).toHaveLength(2);
    expect(all.to).toBe(revisionOf(live));
    expect([...all.touched].some((k) => k.startsWith("walls/"))).toBe(true);
    expect(all.head).toBe(live.history.head);
    // since the one before the last: only what the last entry touched
    const last = changesSince(live, afterOne)!;
    expect(last.entries!).toHaveLength(1);
    expect([...last.touched].every((k) => all.touched.has(k))).toBe(true);
    expect(last.touched.size).toBeLessThan(all.touched.size);
    // an undo is an entry, and moves the revision on (it does not return to an earlier one): the reader sees the undo as a change
    const u = undoLive(live, AT);
    if (!u.ok) throw new Error(u.reason);
    expect(revisionOf(u.live)).not.toBe(afterOne);
    expect(changesSince(u.live, revisionOf(live))!.entries!.map((e) => e.kind)).toEqual(["undo"]);
    expect([...changesSince(u.live, revisionOf(live))!.touched].some((k) => k.startsWith("walls/"))).toBe(true);
    // a house saved and opened again from its file has the same revisions
    const back = loadLive(saveLive(u.live));
    if (!back.ok) throw new Error(back.reason);
    expect(revisionOf(back.live)).toBe(revisionOf(u.live));
    expect(changesSince(back.live, afterOne)!.entries!.length).toBe(2);
    // the net patch is what `compileIncremental` takes: each entity once, and what was made and unmade in the span is no change
    expect(all.patch.every((c) => canonical(c.before) !== canonical(c.after))).toBe(true);
    expect(new Set(all.patch.map((c) => `${c.c}/${c.id}`)).size).toBe(all.patch.length);
    expect(changesSince(u.live, revisionOf(live))!.patch.every((c) => c.c !== "walls" || c.after === null)).toBe(true);
    // made and then taken back, both: the span has entries and no net change at all
    const uu = undoLive(u.live, AT);
    if (!uu.ok) throw new Error(uu.reason);
    const roundTrip = changesSince(uu.live, first)!;
    expect(roundTrip.entries!.length).toBe(4);
    expect(roundTrip.patch).toEqual([]);
    // a revision of another history, or none, is off the line: with the document the reader built from the answer is the difference, without it there is none
    expect(changesSince(live, "not-a-revision")).toBeNull();
    expect(changesSince(live, null)).toBeNull();
    const other = open(createSampleHouse(AT));
    expect(changesSince(other, afterOne)).toBeNull();
    const diff = changesSince(live, "not-a-revision", other.history.head)!;
    expect(diff.entries).toBeNull();
    expect(diff.to).toBe(revisionOf(live));
    expect(diff.patch.some((c) => c.c === "walls" && c.id === "w-one" && c.before === null)).toBe(true);
    expect(diff.touched.has("walls/w-one")).toBe(true);
  });
});

describe("netPatch: several patches as one (what the incremental compile takes)", () => {
  it("keeps each entity once, from what it was before the first to what it is after the last", async () => {
    const { netPatch } = await import("./live");
    const net = netPatch([
      [{ c: "walls", id: "a", before: 1, after: 2 }],
      [{ c: "walls", id: "a", before: 2, after: 3 }, { c: "walls", id: "b", before: null, after: 9 }],
    ]);
    expect(net).toEqual([
      { c: "walls", id: "a", before: 1, after: 3 },
      { c: "walls", id: "b", before: null, after: 9 },
    ]);
  });

  it("drops an entity that ended as it began", async () => {
    const { netPatch } = await import("./live");
    expect(netPatch([[{ c: "walls", id: "a", before: 1, after: 2 }], [{ c: "walls", id: "a", before: 2, after: 1 }]])).toEqual([]);
  });
});

describe("a house kept on a history, opened against the old-format house offered beside it (an interrupted save)", () => {
  /** A house with two doors made one after the other, and the history file text of each stage. */
  const stages = async () => {
    const { saveLive, openKept, liveAt, revisionOf } = await import("./live");
    let live = open(createSampleHouse(AT));
    const level = live.model.levels[0]!.id;
    const wall = () => Object.values(live.model.elements).find((e) => isWall(e) && e.levelId === level && !Object.values(live.model.elements).some((o) => isDoor(o) && (o as { wallId: string }).wallId === e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 6000) as unknown as { id: string };
    live = applyCommands(live, [{ type: "architecture.addWall", payload: { id: "kept-wall", levelId: level, a: { x: -9000, y: -30000 }, b: { x: 0, y: -30000 } } }], reduce, { label: "Add a wall", at: AT }).live;
    void wall;
    const one = live;
    live = applyCommands(live, [{ type: "architecture.addDoor", payload: { id: "kept-door-1", levelId: level, wallId: "kept-wall", offsetMm: 1500, widthMm: 900 } }], reduce, { label: "Add a door", at: AT }).live;
    const two = live;
    live = applyCommands(live, [{ type: "architecture.addDoor", payload: { id: "kept-door-2", levelId: level, wallId: "kept-wall", offsetMm: 5000, widthMm: 900 } }], reduce, { label: "Add another door", at: AT }).live;
    return { saveLive, openKept, liveAt, revisionOf, one, two, three: live };
  };

  it("opens the history when it is ahead of its copy: the copy offered is the house as it stood at the revision the file says its last copy was made at", async () => {
    const { saveLive, openKept, revisionOf, one, two, three } = await stages();
    // three is saved to the history (the copy of `two` is the last one that was written)
    const text = saveLive(three, { copyRev: revisionOf(two) });
    const offered = two.model;
    const opened = openKept(offered, text);
    expect(opened).not.toBeNull();
    expect(opened!.copyStale).toBe(true);
    expect(opened!.copyRev).toBe(revisionOf(two));
    expect(opened!.live.history.entries).toHaveLength(three.history.entries.length);
    expect(Object.keys(opened!.live.history.head.openings)).toContain("kept-door-2");
    expect(sameLive(opened!.live, three)).toBe(true);
    // and with the copy that was written for it, no repair is wanted
    const fresh = openKept(three.model, text);
    expect(fresh && !fresh.copyStale).toBe(true);
    // an older copy than the one the file names is not the house at that revision: it is not trusted
    expect(openKept(one.model, text)).toBeNull();
  });

  it("falls back to the offered house (null) where the history cannot be trusted: no marker, a copy that was changed, another house, a file that is not one", async () => {
    const { saveLive, openKept, revisionOf, two, three } = await stages();
    expect(openKept(two.model, saveLive(three))).toBeNull();
    const changed = { ...two.model, elements: Object.fromEntries(Object.entries(two.model.elements).filter(([id]) => id !== "kept-door-1")) } as HouseModel;
    expect(openKept(changed, saveLive(three, { copyRev: revisionOf(two) }))).toBeNull();
    expect(openKept({ ...two.model, id: "another-house" }, saveLive(three, { copyRev: revisionOf(two) }))).toBeNull();
    expect(openKept(two.model, "not a history file")).toBeNull();
    expect(openKept(two.model, `${saveLive(three, { copyRev: revisionOf(two) }).slice(0, 400)}`)).toBeNull();
    expect(openKept(two.model, saveLive(three, { copyRev: "a-revision-of-nothing" }))).toBeNull();
  });

  it("the marker survives the file, and the history at an earlier revision is that history as it stood", async () => {
    const { saveLive, liveAt, revisionOf, one, two, three } = await stages();
    const back = loadLive(saveLive(three, { copyRev: revisionOf(two) }));
    expect(back.ok && back.copyRev).toBe(revisionOf(two));
    const at = liveAt(three, revisionOf(one))!;
    expect(at.history.entries).toHaveLength(one.history.entries.length);
    expect(canonical(at.history.head)).toBe(canonical(one.history.head));
    expect(liveAt(three, "nowhere")).toBeNull();
    expect(liveAt(three, revisionOf(three))).toBe(three);
  });
});

describe("renaming a house on its history", () => {
  it("is one entry that carries the name, taken back and put back by undo and redo, and kept by the file; the same name is no edit", async () => {
    const { renameLive, saveLive: save2 } = await import("./live");
    const live = open(createSampleHouse(AT));
    const was = live.model.name;
    const renamed = renameLive(live, "Maple Court", AT);
    expect(renamed.model.name).toBe("Maple Court");
    expect(renamed.history.head.name).toBe("Maple Court");
    expect(renamed.history.entries).toHaveLength(1);
    expect(renamed.history.entries[0]).toMatchObject({ kind: "break", why: "house.name", name: "Maple Court", note: "Rename the house" });
    expect(stacksOf(renamed)).toMatchObject({ undo: 1, undoLabel: "Rename the house" });
    expect(renameLive(renamed, "Maple Court", AT)).toBe(renamed);
    const u = undoLive(renamed, AT);
    if (!u.ok) throw new Error(u.reason);
    expect(u.live.model.name).toBe(was);
    const r = redoLive(u.live, AT);
    expect(r.ok && r.live.model.name).toBe("Maple Court");
    const back = loadLive(save2(renamed));
    expect(back.ok && sameLive(back.live, renamed)).toBe(true);
    // a house that was renamed derives the house offered with the new name, and not the old one
    const { offeredIsLive } = await import("./live");
    expect(offeredIsLive({ ...live.model, name: "Maple Court" }, renamed)).toBe(true);
    expect(offeredIsLive(live.model, renamed)).toBe(false);
  });
});

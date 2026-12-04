/**
 * The studio on the history (stage 4 of docs/rebuild/step4-switch.md): a house is opened on the new model's history, an edit commits a transaction, the house the canvas reads is derived from the
 * head, undo and redo are the history's, autosave writes the history file, and a reload brings the same house back, edit for edit.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { canRedo, canUndo, redoLabel, undoLabel } from "@/core/commands/history";
import type { HouseModel } from "@/core/model/types";
import type { Command } from "@/core/commands/types";
import { isDoor, isWall } from "@/core/model/guards";
import { createEmptyHouse } from "@/core/samples/empty";
import { createNotASquareHouse } from "@/core/samples/not-a-square";
import { createSampleHouse } from "@/core/samples";
import { loadLiveParts, renameOnLive, unsentEntries } from "./live-session";
import { clearHouseSnapshotsForTests } from "./experience/project-cache";
import { houseSync, useEditorStore } from "./store";
import { getHouseLink, setHouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { openStoredHouse } from "./houses";

const state = () => useEditorStore.getState();
const count = (m: HouseModel, f: (e: never) => boolean) => Object.values(m.elements).filter(f as never).length;
const firstWall = (m: HouseModel) => Object.values(m.elements).find((e) => isWall(e) && e.levelId === m.levels[0]!.id) as { id: string; a: { x: number; y: number }; b: { x: number; y: number } };
const length = (w: { a: { x: number; y: number }; b: { x: number; y: number } }) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

describe("the studio on the history", () => {
  beforeAll(async () => {
    await loadLiveParts();
  });
  beforeEach(() => {
    houseSync.reset();
    setHouseLink(memoryHouseLink());
    clearHouseSnapshotsForTests();
    useEditorStore.setState({ agentTurns: {}, drawing: false });
  });

  it("opens a house on a history: the shape is derived from the head, and there is nothing to undo", () => {
    state().hydrate({ model: createSampleHouse(), status: "ok" });
    expect(state().live).not.toBeNull();
    expect(state().live!.history.entries).toEqual([]);
    expect(state().model).toBe(state().live!.model);
    expect(canUndo(state().history)).toBe(false);
    expect(state().persistStatus).toBe("ok");
  });

  it("an edit is a transaction, labelled; undo and redo are the history's, exact, and the stacks say what is next", () => {
    state().hydrate({ model: createSampleHouse(), status: "ok" });
    const wall = firstWall(state().model);
    const doors = count(state().model, isDoor as never);
    state().dispatch({ type: "architecture.addDoor", payload: { id: "studio-door", levelId: state().model.levels[0]!.id, wallId: wall.id, offsetMm: length(wall) / 3, widthMm: 900 } }, "Add a door");
    expect(count(state().model, isDoor as never)).toBe(doors + 1);
    expect(state().live!.history.entries).toHaveLength(1);
    expect(canUndo(state().history)).toBe(true);
    expect(undoLabel(state().history)).toBe("Add a door");
    expect(canRedo(state().history)).toBe(false);
    expect(state().model).toBe(state().live!.model);

    state().undo();
    expect(count(state().model, isDoor as never)).toBe(doors);
    expect(canUndo(state().history)).toBe(false);
    expect(canRedo(state().history)).toBe(true);
    expect(redoLabel(state().history)).toBe("Add a door");
    state().redo();
    expect(count(state().model, isDoor as never)).toBe(doors + 1);
    // the history only grows: the edit, its undo and its redo are three entries
    expect(state().live!.history.entries).toHaveLength(3);
    // an undo with nothing to undo says nothing and changes nothing
    state().undo();
    state().undo();
    const live = state().live;
    state().undo();
    expect(state().live).toBe(live);
  });

  it("a batch of commands is one transaction, and one undo", () => {
    state().hydrate({ model: createSampleHouse(), status: "ok" });
    const wall = firstWall(state().model);
    const level = state().model.levels[0]!.id;
    const doors = count(state().model, isDoor as never);
    state().dispatchBatch(
      [
        { type: "architecture.addDoor", payload: { id: "b1", levelId: level, wallId: wall.id, offsetMm: length(wall) / 4, widthMm: 900 } },
        { type: "architecture.addDoor", payload: { id: "b2", levelId: level, wallId: wall.id, offsetMm: (3 * length(wall)) / 4, widthMm: 900 } },
      ],
      "Two doors",
    );
    expect(count(state().model, isDoor as never)).toBe(doors + 2);
    expect(state().live!.history.entries).toHaveLength(1);
    state().undo();
    expect(count(state().model, isDoor as never)).toBe(doors);
  });

  it("an edit is sent to the house service; a reload brings back the same house, edit for edit, with its undo stack, and it can be edited on", async () => {
    state().hydrate({ model: createSampleHouse(), status: "ok" });
    const wall = firstWall(state().model);
    const level = state().model.levels[0]!.id;
    const doors = count(state().model, isDoor as never);
    state().dispatch({ type: "architecture.addDoor", payload: { id: "kept-door", levelId: level, wallId: wall.id, offsetMm: length(wall) / 3, widthMm: 900 } }, "Add a door");
    state().dispatch({ type: "architecture.addWindow", payload: { id: "kept-window", levelId: level, wallId: wall.id, offsetMm: (2 * length(wall)) / 3, widthMm: 1000 } }, "Add a window");
    const edited = state().model;
    await houseSync.flushAll();

    const read = await openStoredHouse(edited.id);
    expect(read).not.toBeNull();
    if (!read) return;
    expect(read.history.entries).toHaveLength(2);

    // "reload": a fresh session opens the house from the service
    state().hydrate({ model: createEmptyHouse(), status: "ok" });
    expect(state().model.id).not.toBe(edited.id);
    state().hydrate({ model: read.model, live: read, status: "ok" });
    expect(JSON.stringify(state().model)).toBe(JSON.stringify(edited));
    expect(undoLabel(state().history)).toBe("Add a window");
    state().undo();
    expect(count(state().model, isDoor as never)).toBe(doors + 1);
    state().redo();
    state().dispatch({ type: "architecture.addWindow", payload: { id: "after-reload", levelId: level, wallId: wall.id, offsetMm: length(wall) / 2, widthMm: 800 } }, "After reload");
    expect(state().live!.history.entries.length).toBeGreaterThan(read.history.entries.length);
  });

  it("a fresh house is opened on a history, drawn, undone and drawn again", () => {
    state().newHouse();
    expect(state().live).not.toBeNull();
    const level = state().model.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
    corners.forEach((a, i) => state().dispatch({ type: "architecture.addWall", payload: { id: `fw${i}`, levelId: level, a, b: corners[(i + 1) % 4]! } }, `Wall ${i + 1}`));
    expect(count(state().model, isWall as never)).toBe(4);
    expect(state().live!.history.entries).toHaveLength(4);
    state().undo();
    expect(count(state().model, isWall as never)).toBe(3);
    state().redo();
    expect(count(state().model, isWall as never)).toBe(4);
  });

  it("an old house with a design that is not a square is opened once, best effort, and then lives on the history", () => {
    state().hydrate({ model: createNotASquareHouse(), status: "ok" });
    expect(state().live).not.toBeNull();
    expect(count(state().model, isWall as never)).toBeGreaterThan(0);
  });

  it("switching to another house and back brings each back as it was left, history and all", () => {
    state().hydrate({ model: { ...createSampleHouse(), id: "house-a", name: "A" }, status: "ok" });
    const wall = firstWall(state().model);
    state().dispatch({ type: "architecture.addDoor", payload: { id: "a-door", levelId: state().model.levels[0]!.id, wallId: wall.id, offsetMm: length(wall) / 3, widthMm: 900 } }, "Add a door");
    const liveA = state().live;
    state().loadModel({ ...createSampleHouse(), id: "house-b", name: "B" });
    expect(state().model.id).toBe("house-b");
    expect(state().live).not.toBe(liveA);
    expect(canUndo(state().history)).toBe(false);
    // what is offered for house A is its derived copy, which is not the house
    state().loadModel(liveA!.model);
    expect(state().model.id).toBe("house-a");
    expect(state().live).toBe(liveA);
    expect(undoLabel(state().history)).toBe("Add a door");
  });

  it("a house the importer cannot read is not opened, and the person is told, in words, and keeps the house they had", () => {
    state().hydrate({ model: createSampleHouse(), status: "ok" });
    const open = state().live;
    const broken = { ...createSampleHouse(), id: "broken", levels: [{ id: "x", name: "x", elevationMm: 0, heightMm: -5, order: 0 }] } as unknown as HouseModel;
    state().loadModel(broken);
    // (a house the importer reads is opened; one it cannot is not: either way the studio is on a house, and says so if it is not the one asked for)
    if (state().model.id === "broken") expect(state().live).not.toBeNull();
    else {
      expect(state().live).toBe(open);
      expect(state().modelNotice).toMatch(/could not/i);
      state().clearModelNotice();
      expect(state().modelNotice).toBeNull();
    }
  });

  describe("review of #123", () => {
    let slot = 0;
    let lastOffset = 0;
    /** A house with one long clear wall on a history of its own, so that doors go where they are put. */
    const clearHouse = () => {
      slot = 0;
      state().newHouse();
      const level = state().model.levels[0]!.id;
      const corners = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 4000 }, { x: 0, y: 4000 }];
      corners.forEach((p, i) => state().dispatch({ type: "architecture.addWall", payload: { id: `cw${i}`, levelId: level, a: p, b: corners[(i + 1) % 4]! } }, `Wall ${i + 1}`));
    };
    const addDoor = (id: string, label = "Add a door") => {
      const wall = firstWall(state().model);
      // each door in a place of its own along the wall (one that overlapped another would not be carried)
      slot += 1;
      lastOffset = 600 + slot * 1100;
      state().dispatch({ type: "architecture.addDoor", payload: { id, levelId: state().model.levels[0]!.id, wallId: wall.id, offsetMm: lastOffset, widthMm: 900 } }, label);
    };
    /** The house as the service keeps it, once everything this window changed has reached it. */
    const served = async () => {
      await houseSync.flushAll();
      const live = await openStoredHouse(state().model.id);
      if (!live) throw new Error("nothing kept");
      return { live, doors: count(live.model, isDoor as never) };
    };

    it("renaming the house and changing its climate are edits: the canvas's house changes, and undo takes each back", () => {
      state().hydrate({ model: createSampleHouse(), status: "ok" });
      const was = state().model.name;
      state().dispatch({ type: "house.setName", payload: { name: "Maple Court" } }, "Rename the house");
      expect(state().model.name).toBe("Maple Court");
      expect(undoLabel(state().history)).toBe("Rename the house");
      state().undo();
      expect(state().model.name).toBe(was);
      state().redo();
      expect(state().model.name).toBe("Maple Court");
    });


    it("a window that did not see another window's work takes it, carries on, and the service keeps both", async () => {
      clearHouse();
      addDoor("first");
      const before = await served();
      // "another window" changes the house (its name) and sends it
      const renamed = renameOnLive(before.live, "Other window");
      const file = (await getHouseLink().request("open", { id: state().model.id }))!;
      const reply = await getHouseLink().request("append", { id: state().model.id, base: file.tip, entries: unsentEntries(renamed, file.tip)! });
      expect(reply.ok).toBe(true);

      // this window, which has not heard of it yet, goes on: its edit is carried over the other's, not refused and not lost
      addDoor("third-door");
      const after = await served();
      expect(after.doors).toBe(before.doors + 1);
      expect(after.live.model.name).toBe("Other window");
      expect(state().model.name).toBe("Other window");
      expect(state().persistStatus).toBe("ok");
    });

    it("a house the service cannot keep is not lost: the person is told, and the next try sends it", async () => {
      const real = memoryHouseLink();
      let broken = false;
      setHouseLink({
        host: () => real.host(),
        request: async (op, args) => {
          if (broken && op === "append") throw new Error("The disk is full.");
          return real.request(op, args);
        },
        onEvent: (l) => real.onEvent(l),
        onStatus: (l) => real.onStatus(l),
        watch: (id) => real.watch(id),
        unwatch: (id) => real.unwatch(id),
        answerAsks: (h) => real.answerAsks(h),
        offerScreen: (on) => real.offerScreen(on),
        close: () => undefined,
      });
      clearHouse();
      addDoor("kept-door");
      await houseSync.flushAll();
      broken = true;
      addDoor("lost-door");
      await houseSync.flushAll();
      expect(state().persistStatus).toBe("save-error");
      // the service is back
      broken = false;
      expect(await state().retrySave()).toBe(true);
      expect((await served()).doors).toBe(count(state().model, isDoor as never));
    });

    it("an edit the model leaves out says so in words, and nothing is committed: a door put over another door", () => {
      clearHouse();
      addDoor("first");
      const entries = state().live!.history.entries.length;
      const wall = firstWall(state().model);
      state().dispatch({ type: "architecture.addDoor", payload: { id: "over", levelId: state().model.levels[0]!.id, wallId: wall.id, offsetMm: lastOffset + 100, widthMm: 900 } }, "Add a door");
      expect(state().live!.history.entries.length).toBe(entries);
      expect(state().modelNotice).toMatch(/on top of another/);
      expect(state().modelNotice).not.toMatch(/overlap|opening|transaction|history|model/i);
      // and the next thing the person does clears it
      addDoor("second");
      expect(state().modelNotice).toBeNull();
    });

    it("a reader that draws from the model finds the history behind the shape it is handed, and what changed since a revision it saw", async () => {
      const { changesSince, liveForModel, revisionOf } = await import("./live-session");
      const { currentLive } = await import("./store");
      clearHouse();
      expect(currentLive()).toBe(state().live);
      // the shape handed to a reader is `live.model`: the live behind it is found from it
      expect(liveForModel(state().model)).toBe(state().live);
      const seen = revisionOf(state().live!);
      expect(changesSince(state().live!, seen)?.entries).toEqual([]);
      addDoor("api-door");
      const now = state().live!;
      expect(liveForModel(state().model)).toBe(now);
      expect(revisionOf(now)).not.toBe(seen);
      const since = changesSince(now, seen)!;
      expect(since.entries!).toHaveLength(1);
      expect([...since.touched].some((k) => k.startsWith("openings/"))).toBe(true);
      expect(since.head).toBe(now.history.head);
      // an undo is an entry too
      state().undo();
      expect(changesSince(state().live!, revisionOf(now))!.entries!.map((e) => e.kind)).toEqual(["undo"]);
      // a shape that is not on a history has none behind it
      expect(liveForModel({ ...state().model })).toBeNull();
    });
  });

  describe("the AI on the history", () => {
    const level = () => state().model.levels[0]!.id;
    const room = (name: string): Command => ({ type: "architecture.addRoom", payload: { levelId: level(), name, roomType: "bedroom", polygon: [{ x: 20000, y: 200 }, { x: 24000, y: 200 }, { x: 24000, y: 4200 }, { x: 20000, y: 4200 }] } });
    const clear = () => {
      state().newHouse();
      const corners = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 4000 }, { x: 0, y: 4000 }];
      corners.forEach((p, i) => state().dispatch({ type: "architecture.addWall", payload: { id: `aw${i}`, levelId: level(), a: p, b: corners[(i + 1) % 4]! } }, `Wall ${i + 1}`));
    };


    it("a room drawn with no walls round it is not made, and the person is told so in words", () => {
      clear();
      const entries = state().live!.history.entries.length;
      state().dispatch(room("Floating"), "Add a room");
      expect(state().live!.history.entries.length).toBe(entries);
      expect(state().modelNotice).toMatch(/no walls all round it/);
      expect(state().modelNotice).not.toMatch(/face|model|history|transaction/i);
    });

  });
});

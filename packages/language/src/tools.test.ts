import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@hearth/engine/src/agent/executor/headless-executor";
import { createToolCatalog } from "@hearth/engine/src/agent/tools/tool-catalog";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { LANGUAGE_EXTENSION, LANGUAGE_TOOL_NAMES, existingSession, settleCopy } from "./index";

const catalog = createToolCatalog([], LANGUAGE_EXTENSION);

function start(): HeadlessExecutor {
  const executor = new HeadlessExecutor({ model: buildSampleHouse("2026-01-01T00:00:00.000Z"), tools: catalog });
  executor.beginTurn("t");
  return executor;
}

const windowsOf = (model: HouseModel) => Object.values(model.elements).filter((e) => e.kind === "window");

describe("the language tools beside the catalogue", () => {
  it("are offered next to the whole catalogue", () => {
    const names = catalog.tools.map((t) => t.name);
    for (const name of LANGUAGE_TOOL_NAMES) expect(names).toContain(name);
    expect(names).toContain("house_inspect");
    expect(names).toContain("architecture_add_wall");
  });

  it("reads the whole house, with filters", async () => {
    const executor = start();
    const all = await executor.run("house_read", {});
    expect(all.ok).toBe(true);
    for (const id of Object.keys(executor.model.elements)) expect(all.text).toContain(id);
    const some = await executor.run("house_read", { kind: "window", contains: "kitchen" });
    expect(some.text).toMatch(/^\d+ of \d+ pieces/);
    expect(some.text).toContain("gf_win_kitchen_n");
    expect(some.text).not.toContain("gf_win_study");
    const problems = await executor.run("house_read", { problems: true });
    expect(problems.text).toMatch(/requirements are not met|Every requirement is met/);
  });

  it("answers a free question by script, and refuses a question that edits", async () => {
    const executor = start();
    const asked = await executor.run("house_ask", { script: 'return house.find("window").length' });
    expect(asked.text.split("\n")[0]).toBe(String(windowsOf(executor.model).length));
    const sneaky = await executor.run("house_ask", { script: 'house.find("window")[0].widthMm = 1; return 1' });
    expect(sneaky.ok).toBe(false);
    expect(sneaky.text).toMatch(/cannot change the house/);
    const asProblems = await executor.run("house_ask", { script: "return house.problems().length" });
    expect(asProblems.ok).toBe(true);
  });

  it("changes a private copy in one step, and the house is untouched until it is kept", async () => {
    const executor = start();
    const before = JSON.stringify(executor.model);
    const result = await executor.run("house_change", { edit: [{ find: "gf_win_study name=\"Study window\" levelId=lvl_ground hostId=gf_ext_s wallId=gf_ext_s offsetMm=5300 widthMm=1200", replace: "gf_win_study name=\"Study window\" levelId=lvl_ground hostId=gf_ext_s wallId=gf_ext_s offsetMm=5300 widthMm=1500" }] });
    expect(result.ok).toBe(true);
    expect(result.text).toContain("Changed (1): gf_win_study");
    expect(result.text).toContain("Against where this turn started");
    expect(JSON.stringify(executor.model)).toBe(before);

    // Every other action sees the copy while it is open.
    const inspected = await executor.run("house_get_element", { id: "gf_win_study" });
    expect(inspected.text + JSON.stringify(inspected.data)).toContain("1500");
    expect((executor.model.elements.gf_win_study as unknown as { widthMm: number }).widthMm).toBe(1200);

    const kept = await executor.run("house_keep", {});
    expect(kept.ok).toBe(true);
    expect((executor.model.elements.gf_win_study as unknown as { widthMm: number }).widthMm).toBe(1500);
    expect(existingSession(executor.scope)?.copy).toBeNull();
  });

  it("throws a copy away", async () => {
    const executor = start();
    const before = JSON.stringify(executor.model);
    await executor.run("house_change", { script: 'house.remove("gf_ext_n"); return 1' });
    const read = await executor.run("house_read", { names: ["gf_ext_n"] });
    expect(read.text).toMatch(/^0 of/);
    await executor.run("house_discard", {});
    expect(JSON.stringify(executor.model)).toBe(before);
    expect((await executor.run("house_read", { names: ["gf_ext_n"] })).text).toMatch(/^1 of/);
  });

  it("refuses a whole change with every reason, and changes nothing", async () => {
    const executor = start();
    const before = JSON.stringify(executor.model);
    const result = await executor.run("house_change", {
      edit: [
        { find: "wallId=gf_ext_s offsetMm=5300", replace: "wallId=no_such_wall offsetMm=5300" },
        { find: "gf_win_laundry name=\"Laundry window\" levelId=lvl_ground", replace: "gf_win_laundry name=\"Laundry window\" levelId=nowhere" },
      ],
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("gf_win_study");
    expect(result.text).toContain("no_such_wall");
    expect(result.text).toContain("gf_win_laundry");
    expect(result.text).toContain("Nothing was changed");
    expect(existingSession(executor.scope)?.copy).toBeNull();
    expect(JSON.stringify(executor.model)).toBe(before);
  });

  it("adds a piece by text with the name it was given, and reports what it left owing", async () => {
    const executor = start();
    const result = await executor.run("house_change", { add: "window study_second levelId=lvl_ground hostId=gf_ext_s wallId=gf_ext_s offsetMm=1000 widthMm=1200 heightMm=1200 sillHeightMm=900" });
    expect(result.ok).toBe(true);
    expect(result.text).toContain("Added (1): study_second");
    await executor.run("house_keep", {});
    expect(executor.model.elements.study_second?.kind).toBe("window");
  });

  it("lets a script add and remove pieces, and removing a wall takes what is in it", async () => {
    const executor = start();
    const result = await executor.run("house_change", { script: 'house.remove("gf_int_v3100"); return house.find("door").length' });
    expect(result.ok).toBe(true);
    expect(result.text).toMatch(/Removed \(\d+\): gf_int_v3100, gf_door_powder|Removed \(\d+\):.*gf_door_powder/);
  });

  it("stops at a change that would sit in the way of one made in the house meanwhile", async () => {
    const executor = start();
    await executor.run("house_change", { script: 'house.get("gf_win_study").widthMm = 1500' });
    // Someone else changes the same window in the house itself.
    executor.model = { ...executor.model, elements: { ...executor.model.elements, gf_win_study: { ...executor.model.elements.gf_win_study!, widthMm: 900 } as never } };
    const kept = await executor.run("house_keep", {});
    expect(kept.ok).toBe(false);
    expect(kept.text).toContain("gf_win_study");
    expect(existingSession(executor.scope)?.copy).not.toBeNull();
  });

  it("keeps the names it was given, even ones that look like ids", async () => {
    const executor = start();
    const result = await executor.run("house_change", { add: "window lvl_bd86021927n levelId=lvl_ground hostId=gf_ext_s wallId=gf_ext_s offsetMm=1000 widthMm=1200 heightMm=1200 sillHeightMm=900" });
    expect(result.ok).toBe(true);
    expect(result.text).toContain("Added (1): lvl_bd86021927n");
    expect((await executor.run("house_read", { names: ["lvl_bd86021927n"] })).text).toMatch(/^1 of/);
  });

  it("names the piece in every refusal, and says what the checks said about a problem", async () => {
    const executor = start();
    const refused = await executor.run("house_change", {
      script: 'house.add({kind: "wall", handle: "bad_wall_one", levelId: "lvl_ground", a: {x: 0, y: 0}, b: {x: 1000, y: 0}, thicknessMm: -100}); house.add({kind: "wall", handle: "bad_wall_two", levelId: "lvl_ground", a: {x: 0, y: 0}, b: {x: 1000, y: 0}, thicknessMm: -100}); return 1',
    });
    expect(refused.ok).toBe(false);
    expect(refused.text).toContain("bad_wall_one");
    expect(refused.text).toContain("bad_wall_two");
    const opened = await executor.run("house_change", { script: 'house.find("window", w => w.handle === "gf_win_living_1")[0].widthMm = 2600; return 1' });
    expect(opened.text).toContain("the checks say:");
  });

  it("answers to an id from a problem line as well as to a name", async () => {
    const executor = start();
    const byId = await executor.run("house_ask", { script: 'return house.get("gf_win_study") && house.get("gf_win_study").handle' });
    expect(byId.text.split("\n")[0]).toBe('"gf_win_study"');
  });

  it("keeps an open copy at the end of a pass, and says so in the record", async () => {
    const executor = start();
    await executor.run("house_change", { script: 'house.get("gf_win_study").widthMm = 1500' });
    const settled = settleCopy(executor.scope, executor.context());
    expect(settled.settled).toBe("kept");
    expect((executor.model.elements.gf_win_study as unknown as { widthMm: number }).widthMm).toBe(1500);
    expect(existingSession(executor.scope)?.record.keptAtEnd).toBe(1);
  });
});

describe("what a script hands back", () => {
  it("is only data: a script that leaves something that is not a house changes nothing and says so", async () => {
    const executor = start();
    const before = JSON.stringify(executor.model);
    const result = await executor.run("house_change", { script: "house.pieces.length = 0; house.levels.push(5); return 1" });
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/Nothing was changed/);
    expect(JSON.stringify(executor.model)).toBe(before);
    expect(existingSession(executor.scope)?.copy ?? null).toBeNull();
  });
});

describe("pictures of a private copy", () => {
  class Pictured extends HeadlessExecutor {
    taken: string[] = [];
    override context() {
      const ctx = super.context();
      ctx.supportsCapture = () => true;
      ctx.captureView = async () => {
        this.taken.push("the house");
        return { kind: "screenshot" as const, image: "data:image/jpeg;base64,AAAA", mime: "image/jpeg" as const, name: "house", view: "plan" as const, width: 1, height: 1, label: "house" };
      };
      ctx.captureModel = async (model, view) => {
        this.taken.push(`copy with ${Object.keys(model.elements).length} pieces (${view})`);
        return { kind: "screenshot" as const, image: "data:image/jpeg;base64,BBBB", mime: "image/jpeg" as const, name: "copy", view: "plan" as const, width: 1, height: 1, label: "copy" };
      };
      return ctx;
    }
  }

  it("are taken from the copy while one is open, and from the house when none is", async () => {
    const executor = new Pictured({ model: buildSampleHouse("2026-01-01T00:00:00.000Z"), tools: catalog });
    executor.beginTurn("t");
    await executor.run("editor_capture_plan", {});
    expect(executor.taken).toEqual(["the house"]);
    const pieces = Object.keys(executor.model.elements).length;
    await executor.run("house_change", { script: 'house.remove("gf_ext_n"); return 1' });
    await executor.run("editor_capture_plan", {});
    expect(executor.taken.at(-1)).toMatch(/^copy with \d+ pieces \(plan\)$/);
    expect(Number(/copy with (\d+)/.exec(executor.taken.at(-1)!)![1])).toBeLessThan(pieces);
    // The 3D view shows only the house on screen: for a copy it is not taken at all, never taken from the wrong house.
    const three = await executor.run("editor_capture_three", {});
    expect(executor.taken.filter((t) => t === "the house")).toHaveLength(1);
    expect(three.ok).toBeDefined();
  });
});

describe("several steps asked for at once", () => {
  it("are taken one after another, so none is lost", async () => {
    const executor = start();
    const results = await Promise.all([
      executor.run("house_change", { script: 'house.get("gf_win_study").widthMm = 1300; return 1' }),
      executor.run("house_change", { script: 'house.get("gf_win_laundry").widthMm = 1300; return 1' }),
      executor.run("house_change", { script: 'house.get("gf_win_kitchen_n").widthMm = 1300; return 1' }),
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    await executor.run("house_keep", {});
    for (const id of ["gf_win_study", "gf_win_laundry", "gf_win_kitchen_n"]) expect((executor.model.elements[id] as unknown as { widthMm: number }).widthMm).toBe(1300);
  });
});

describe("keeping a copy never half-changes the house", () => {
  it("refuses whole, and leaves the house as it was, when the house as it is now cannot take the change", async () => {
    const executor = start();
    // The copy renames the house and adds a window on the upper storey...
    const made = await executor.run("house_change", {
      script: 'house.info.name = "Renamed in the copy"; house.add({kind: "window", handle: "upper_extra", levelId: "lvl_level1", hostId: "l1_ext_n", wallId: "l1_ext_n", offsetMm: 1000, widthMm: 1000, heightMm: 1200, sillHeightMm: 900}); return 1',
    });
    expect(made.ok).toBe(true);
    // ...while, in the house itself, the upper storey is removed.
    const live = structuredClone(executor.model);
    live.levels = live.levels.filter((l) => l.id !== "lvl_level1");
    for (const [id, el] of Object.entries(live.elements)) if (el.levelId === "lvl_level1") delete live.elements[id];
    executor.model = live;
    const before = JSON.stringify(executor.model);
    const kept = await executor.run("house_keep", {});
    expect(kept.ok).toBe(false);
    expect(JSON.stringify(executor.model)).toBe(before);
    expect(executor.model.name).not.toBe("Renamed in the copy");
    expect(existingSession(executor.scope)?.copy).not.toBeNull();
  });

  it("refuses when the name was changed in the house meanwhile, and when a setting was", async () => {
    for (const change of [
      (m: HouseModel) => ({ ...m, name: "Someone else's name" }),
      (m: HouseModel) => ({ ...m, settings: { ...m.settings, currency: "EUR" } }),
    ]) {
      const executor = start();
      await executor.run("house_change", { script: 'house.info.name = "My name"; house.settings.currency = "CAD"; return 1' });
      executor.model = change(executor.model);
      const before = JSON.stringify(executor.model);
      const kept = await executor.run("house_keep", {});
      expect(kept.ok).toBe(false);
      expect(kept.text).toMatch(/name|setting/);
      expect(JSON.stringify(executor.model)).toBe(before);
    }
  });
});

describe("a question never errors out of the tool", () => {
  it("answers a runaway recursion with a failed answer, and the next question still works", async () => {
    const executor = start();
    const bad = await executor.run("house_ask", { script: "function f() { return f() } return f()" });
    expect(bad.ok).toBe(false);
    expect(bad.text).toMatch(/too deeply|stack|recursion/i);
    const good = await executor.run("house_ask", { script: "return 3" });
    expect(good.text.split("\n")[0]).toBe("3");
  });
});

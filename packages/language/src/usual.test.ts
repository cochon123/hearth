import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@hearth/engine/src/agent/executor/headless-executor";
import { createToolCatalog } from "@hearth/engine/src/agent/tools/tool-catalog";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { LANGUAGE_EXTENSION, existingSession } from "./index";

const catalog = createToolCatalog([], LANGUAGE_EXTENSION);

function start(): HeadlessExecutor {
  const executor = new HeadlessExecutor({ model: buildSampleHouse("2026-01-01T00:00:00.000Z"), tools: catalog });
  executor.beginTurn("t");
  return executor;
}

const copyOf = (executor: HeadlessExecutor) => existingSession(executor.scope)!.copy!.model;
const piece = (executor: HeadlessExecutor, id: string) => copyOf(executor).elements[id] as unknown as Record<string, unknown>;

describe("a piece named the way a person would", () => {
  it("is accepted without the fields the catalogue fills in, and every one is reported", async () => {
    const executor = start();
    const result = await executor.run("house_change", {
      add: "door side_door levelId=lvl_ground wallId=gf_ext_s offsetMm=500\nwindow side_window levelId=lvl_ground wallId=gf_ext_s offsetMm=9000",
    });
    expect(result.ok, result.text).toBe(true);
    expect(piece(executor, "side_door")).toMatchObject({ swing: "left", doorType: "single", widthMm: 910, heightMm: 2100 });
    expect(piece(executor, "side_window")).toMatchObject({ widthMm: 1200, heightMm: 1200, sillHeightMm: 900 });
    expect(result.text).toMatch(/Filled in with the catalogue's usual values/);
    expect(result.text).toMatch(/- side_door \(door\): .*swing "left"/);
    expect(result.text).toMatch(/- side_window \(window\): .*sillHeightMm 900/);
  });

  it("names a wall as a person would, in a script", async () => {
    const executor = start();
    const result = await executor.run("house_change", {
      script: `house.add({ kind: "wall", handle: "garden_wall", levelId: "lvl_ground", a: { x: 0, y: -3000 }, b: { x: 4000, y: -3000 } }); return 1`,
    });
    expect(result.ok, result.text).toBe(true);
    expect(piece(executor, "garden_wall")).toMatchObject({ isLoadBearing: false, wallRole: "internal", heightMm: 2700, thicknessMm: 100, systemId: "architecture" });
    expect(result.text).toMatch(/- garden_wall \(wall\): systemId "architecture", thicknessMm 100, heightMm 2700, isLoadBearing false, wallRole "internal"/);
  });

  it("takes a fixture's demand from the catalogue and says what it replaced", async () => {
    const executor = start();
    const result = await executor.run("house_change", {
      add: "plumbing.fixture hall_wc levelId=lvl_ground fixtureType=\"toilet\" position=(1500, 1500) dfu=99 sfu=99",
    });
    expect(result.ok, result.text).toBe(true);
    const wc = piece(executor, "hall_wc");
    expect(wc.dfu).not.toBe(99);
    expect(wc.sfu).not.toBe(99);
    expect(wc.systemId).toBe("plumbing");
    expect(result.text).toMatch(/Demand values come from the catalogue/);
    expect(result.text).toMatch(/- hall_wc \(plumbing\.fixture\): dfu 99 → \d/);
  });

  it("gives a fixture with no demand typed the catalogue's, as filled in", async () => {
    const executor = start();
    const result = await executor.run("house_change", { script: `house.add({ kind: "plumbing.fixture", handle: "basin_two", levelId: "lvl_ground", fixtureType: "lavatory", position: { x: 2000, y: 1500 } }); return 1` });
    expect(result.ok, result.text).toBe(true);
    const basin = piece(executor, "basin_two");
    expect(typeof basin.dfu).toBe("number");
    expect(typeof basin.heightMm).toBe("number");
    expect(result.text).toMatch(/- basin_two \(plumbing\.fixture\): .*dfu \d/);
  });

  it("puts a changed fixture's demand right when it becomes another kind", async () => {
    const executor = start();
    await executor.run("house_change", { add: "plumbing.fixture hall_basin levelId=lvl_ground fixtureType=\"lavatory\" position=(1500, 1500)" });
    const first = piece(executor, "hall_basin").dfu;
    const result = await executor.run("house_change", { script: `house.get("hall_basin").fixtureType = "toilet"; return 1` });
    expect(result.ok, result.text).toBe(true);
    expect(piece(executor, "hall_basin").dfu).not.toBe(first);
    expect(result.text).toMatch(/- hall_basin \(plumbing\.fixture\): dfu \d+ → \d+/);
  });

  it("reports what a fixture took from its new kind", async () => {
    const executor = start();
    await executor.run("house_change", { add: "plumbing.fixture hall_fixture levelId=lvl_ground fixtureType=\"lavatory\" position=(1500, 1500)" });
    const before = piece(executor, "hall_fixture");
    const result = await executor.run("house_change", { script: `house.get("hall_fixture").fixtureType = "toilet"; return 1` });
    expect(result.ok, result.text).toBe(true);
    const after = piece(executor, "hall_fixture");
    const moved = ["heightMm", "elevationMm", "hot", "cold"].filter((f) => before[f] !== after[f]);
    expect(moved.length).toBeGreaterThan(0);
    expect(result.text).toMatch(/The piece became another kind/);
    for (const field of moved) expect(result.text).toContain(`${field} ${JSON.stringify(before[field])} → ${JSON.stringify(after[field])}`);
  });

  it("does not hide a mistake: a door on a wall that is not there is still refused, by name", async () => {
    const executor = start();
    const result = await executor.run("house_change", { add: "door lost_door levelId=lvl_ground wallId=no_such_wall offsetMm=500" });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("lost_door");
    expect(result.text).toMatch(/Nothing was changed/);
  });

  it("refuses a kind the house does not have, and names the nearest one", async () => {
    const executor = start();
    const result = await executor.run("house_change", { add: `furnishing stove levelId=lvl_ground position=(800, 800)` });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("stove");
    expect(result.text).toMatch(/Did you mean furnishings\.object\?/);
    expect(result.text).toMatch(/Nothing was changed/);
  });

  it("keeps what was typed", async () => {
    const executor = start();
    const result = await executor.run("house_change", { add: "door wide_door levelId=lvl_ground wallId=gf_ext_s offsetMm=500 swing=\"right\" widthMm=1200" });
    expect(result.ok, result.text).toBe(true);
    expect(piece(executor, "wide_door")).toMatchObject({ swing: "right", widthMm: 1200 });
    expect(result.text).not.toMatch(/wide_door \(door\): .*swing/);
  });

  it("says nothing about defaults when nothing was left out", async () => {
    const executor = start();
    const result = await executor.run("house_change", { script: `house.get("gf_win_study").widthMm = 1500; return 1` });
    expect(result.ok).toBe(true);
    expect(result.text).not.toMatch(/usual values/);
  });
});

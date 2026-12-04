import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@hearth/engine/src/agent/executor/headless-executor";
import { createToolCatalog } from "@hearth/engine/src/agent/tools/tool-catalog";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { LANGUAGE_EXTENSION } from "./index";

const SAMPLE = buildSampleHouse("2026-01-01T00:00:00.000Z");

function start(): HeadlessExecutor {
  const executor = new HeadlessExecutor({ model: structuredClone(SAMPLE), tools: createToolCatalog([], LANGUAGE_EXTENSION) });
  executor.beginTurn("t");
  return executor;
}

async function copyOf(executor: HeadlessExecutor) {
  const { existingSession } = await import("./index");
  return existingSession(executor.scope)!.copy!.model;
}

describe("what the house says back", () => {
  it("lists every problem a step opened, with no cap, each with an id, a place and the numbers", async () => {
    const executor = start();
    // Forty wide windows in a load-bearing wall: each one owes a header.
    const result = await executor.run("house_change", {
      script: `for (let i = 0; i < 40; i++) house.add({ kind: "window", handle: "extra_" + i, levelId: "lvl_ground", hostId: "gf_ext_s", wallId: "gf_ext_s", offsetMm: 100 + i * 250, widthMm: 200, heightMm: 1200, sillHeightMm: 900 }); return 40`,
    });
    expect(result.ok).toBe(true);
    const sections = [...result.text.matchAll(/^(Owed by what you added|Newly owed on pieces that were already there)[^\n]*\((\d+)\):\n((?:- [^\n]*\n?)*)/gm)];
    expect(sections.length).toBeGreaterThan(0);
    const count = sections.reduce((n, m) => n + Number(m[2]), 0);
    const { buildLedger, diffLedgers } = await import("@hearth/rules");
    const reference = diffLedgers(buildLedger(SAMPLE), buildLedger(await copyOf(executor)));
    expect(count).toBe(reference.opened.length);
    expect(count).toBeGreaterThan(5);
    const openedLines = sections.flatMap((m) => m[3]!.split("\n").filter((l) => l.startsWith("- ")));
    expect(openedLines.length).toBe(count);
    for (const line of openedLines) expect(line).toMatch(/^- \S+ · .+ · rule: /);
  });

  it("tells what a new room owes apart from what got worse that was fine before", async () => {
    const executor = start();
    const result = await executor.run("house_change", { add: `room office name="Office" levelId=lvl_ground roomType="office" polygon=[(100,100),(2600,100),(2600,2600),(100,2600)]` });
    expect(result.ok, result.text).toBe(true);
    const { buildLedger, diffLedgers } = await import("@hearth/rules");
    const reference = diffLedgers(buildLedger(SAMPLE), buildLedger(await copyOf(executor)));
    const section = (title: string) => {
      const at = result.text.indexOf(title);
      if (at < 0) return [];
      const rest = result.text.slice(at);
      return rest.slice(0, rest.indexOf("\n\n") < 0 ? undefined : rest.indexOf("\n\n")).split("\n").filter((l) => l.startsWith("- "));
    };
    const owed = section("Owed by what you added");
    const worse = section("Were met when this turn started and are not now");
    // Everything the new room owes is under the first heading, with the ledger's own count of what opened.
    // A new room laid over the living room also opens debts that are not the room's. The importer divides the overlapped space: it says the walls close in a space nobody drew a room for and a line runs
    // between the two (two debts of the floor, naming no piece); the ten fittings stay where they are but now serve another room (three the office, seven the spaces left over: each piece's own debt); and
    // the door and the window are adjusted to fit their divided walls (each piece's own debt). Those are listed with the debts on pieces that were already there.
    const byTheRoom = (o: (typeof reference.opened)[number]) => (o.elementIds.length > 0 ? o.elementIds.every((id) => id === "office") : o.roomId === "office");
    const asked = reference.opened.filter(byTheRoom).length;
    const already = reference.opened.length - asked;
    expect(reference.opened.some((o) => o.kind === "house.element-kept" && o.elementIds.length === 0)).toBe(true);
    expect(reference.opened.some((o) => o.kind === "house.element-kept" && o.elementIds.length > 0 && !byTheRoom(o))).toBe(true);
    expect(owed.length).toBe(asked);
    expect(owed.length).toBeGreaterThan(0);
    for (const line of owed) expect(line).toContain("office");
    expect(section("Newly owed on pieces that were already there")).toHaveLength(already);
    expect(result.text).toMatch(new RegExp(`opened ${reference.opened.length} \\(${asked} owed by what you added, ${already} on pieces that were already there\\)`));
    // A thing that was fine and is not now (the new room sits on the living room) is kept apart and says it was met.
    expect(worse.length).toBe(reference.worsened.length);
    expect(worse.length).toBeGreaterThan(0);
    for (const line of worse) expect(line).toMatch(/was met$/);
    expect(owed.some((l) => worse.includes(l))).toBe(false);
  });

  it("calls what a change opened on a piece that was already there by that name, not an owed one", async () => {
    const executor = start();
    const result = await executor.run("house_change", { script: `house.find("window", w => w.handle === "gf_win_study")[0].widthMm = 2600; return 1` });
    expect(result.ok, result.text).toBe(true);
    expect(result.text).toMatch(/Newly owed on pieces that were already there/);
    expect(result.text).not.toMatch(/Owed by what you added/);
  });

  it("never files a debt that also names an existing piece under what the request brings", async () => {
    const executor = start();
    // A new external wall in line with the east wall, mostly glazed: the east bracing line is regrouped under the new wall's id.
    const result = await executor.run("house_change", {
      script: `house.add({ kind: "wall", handle: "000_brace", levelId: "lvl_ground", a: { x: 12000, y: 8500 }, b: { x: 12000, y: 11000 }, thicknessMm: 200, heightMm: 2700, wallRole: "external", isLoadBearing: true }); house.add({ kind: "window", handle: "000_brace_glass", levelId: "lvl_ground", hostId: "000_brace", wallId: "000_brace", offsetMm: 200, widthMm: 2100, heightMm: 1500, sillHeightMm: 600 }); return 1`,
    });
    expect(result.ok, result.text).toBe(true);
    const { buildLedger, buildingIdsOf, diffLedgers } = await import("@hearth/rules");
    const after = await copyOf(executor);
    const reference = diffLedgers(buildLedger(SAMPLE), buildLedger(after));
    const existing = new Set(Object.keys(SAMPLE.elements));
    // the ledger's ids are the building's: a piece is as the shape draws it
    const back = buildingIdsOf(after)?.back ?? ((id: string) => id);
    const mixed = reference.opened.filter((o) => o.elementIds.some((id) => existing.has(back(id))) && o.elementIds.some((id) => !existing.has(back(id))));
    const ownedCount = Number(/\((\d+) owed by what you added/.exec(result.text)?.[1] ?? "0");
    const purelyNew = reference.opened.filter((o) => (o.elementIds.length > 0 ? o.elementIds.every((id) => !existing.has(back(id))) : o.roomId !== null && !existing.has(back(o.roomId))));
    expect(ownedCount).toBe(purelyNew.length);
    if (mixed.length > 0) expect(result.text).toMatch(/Newly owed on pieces that were already there/);
  });

  it("says the same after the copy is kept", async () => {
    const executor = start();
    await executor.run("house_change", { add: `room office name="Office" levelId=lvl_ground roomType="office" polygon=[(100,100),(2600,100),(2600,2600),(100,2600)]` });
    const kept = await executor.run("house_keep", {});
    expect(kept.ok, kept.text).toBe(true);
    expect(kept.text).toMatch(/Owed by what you added/);
  });

  it("gives the same problem the same id every time", async () => {
    const script = `house.get("gf_win_study").widthMm = 2400; return 1`;
    const ids = async () => {
      const executor = start();
      const result = await executor.run("house_change", { script });
      return [...result.text.matchAll(/^- (\S+) ·/gm)].map((m) => m[1]!).sort();
    };
    const a = await ids();
    const b = await ids();
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
  });

  it("reports a closed requirement against where the turn started, not against the last step", async () => {
    const executor = start();
    await executor.run("house_change", { script: `house.get("gf_win_study").widthMm = 2400; return 1` });
    const back = await executor.run("house_change", { script: `house.get("gf_win_study").widthMm = 1200; return 1` });
    expect(back.ok).toBe(true);
    // Put back as it was: nothing differs from the start.
    expect(back.text).toMatch(/closed 0, opened 0, got worse 0/);
  });

  it("says plainly that a change is already there", async () => {
    const executor = start();
    const same = await executor.run("house_change", { script: `house.get("gf_win_study").widthMm = 1200; return 1` });
    expect(same.ok).toBe(false);
    expect(same.text).toMatch(/changed nothing/);
  });
});

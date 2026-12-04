/**
 * Contract v1.10, additive (file version 11): the engineer's check and the building office's approval are kept in the house record, as the person recorded them. Before, the importer listed them as
 * not kept, so a house on the history lost a sign-off the moment it was recorded.
 */
import { describe, expect, it } from "vitest";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { Operation, VERSION, canonical, commit, load, save, undo } from "./index";
import { applyCommands, loadLive, openOld, saveLive, undoLive } from "./adapter/live";
import { importHouse, toEngine, STAMP } from "./adapter";
import { must, studio } from "./slice/lab";
import { tx } from "./slice/house";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";
const check = { confirmedFor: "fp-1", confirmedOn: "2026-02-03", engineer: "Jo Martin" };
const approval = { approvedFor: "fp-2", approvedOn: "2026-03-04", reference: "PC 069 123" };

describe("v1.10: the sign-offs of a house", () => {
  it("uses the current file version, and the operation takes them", () => {
    expect(VERSION).toBeGreaterThanOrEqual(11);
    expect(Operation.safeParse({ op: "house.set", engineering: check, approval }).success).toBe(true);
    expect(Operation.safeParse({ op: "house.set", engineering: null, approval: null }).success).toBe(true);
    expect(Operation.safeParse({ op: "house.set", engineering: { engineer: "x", extra: 1 } }).success).toBe(false);
  });

  it("are kept as recorded, taken back by undo, changed, taken away, saved and loaded", () => {
    let h = studio();
    h = must(h, tx("sign", [{ op: "house.set", engineering: check, approval }]));
    expect(h.head.house["house"]).toMatchObject({ engineering: check, approval });
    expect(toEngine(h.head, { stamp: STAMP }).settings).toMatchObject({ engineering: check, approval });
    const u = undo(h, { id: "u", at: AT, author: { person: "x" } });
    expect(u.ok && u.history.head.house["house"]?.engineering).toBeUndefined();
    h = must(h, tx("clear", [{ op: "house.set", approval: null }]));
    expect(h.head.house["house"]?.approval).toBeUndefined();
    expect(h.head.house["house"]?.engineering).toEqual(check);
    expect(commit(h, tx("same", [{ op: "house.set", engineering: check }])).ok).toBe(false);
    const back = load(save(h), { verify: "full" });
    expect(back.ok && canonical(back.history.head)).toBe(canonical(h.head));
  });

  it("a version 10 file loads as it is", () => {
    const text = JSON.parse(save(studio()));
    text.version = 10;
    expect(load(JSON.stringify(text), { verify: "full" }).ok).toBe(true);
  });

  it("the importer carries a house's sign-offs (it listed them as not kept), and says nothing of them", () => {
    const signed = reduce(createSampleHouse(AT), { type: "house.recordSignOff", payload: { engineering: { engineer: "Jo Martin", confirmedFor: "fp-1", confirmedOn: "2026-02-03" } } } as unknown as Command);
    expect(signed.settings?.engineering?.engineer).toBe("Jo Martin");
    const r = importHouse(signed);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // exactly what the old house holds (the studio worked its fingerprint out itself)
    expect(r.history.head.house["house"]?.engineering).toEqual(signed.settings?.engineering);
    expect(r.history.head.house["house"]?.engineering?.confirmedFor).toBeTruthy();
    expect(r.history.losses.some((l) => l.code === "house.unkept" && /engineering|approval/.test(l.detail))).toBe(false);
  });

  it("recording one on a house on the history keeps it (the studio's own command), and it can be undone and survives the file", () => {
    const opened = openOld(createSampleHouse(AT));
    if (!opened.ok) throw new Error(opened.reason);
    const r = applyCommands(opened.live, [{ type: "house.recordSignOff", payload: { engineering: { engineer: "Jo Martin", confirmedFor: "fp-1", confirmedOn: "2026-02-03" } } } as unknown as Command], reduce, { label: "Record the check", at: AT });
    expect(r.record?.outcome, JSON.stringify(r.record)).toBe("translated");
    expect(r.live.model.settings?.engineering?.engineer).toBe("Jo Martin");
    const back = loadLive(saveLive(r.live));
    expect(back.ok && back.live.model.settings?.engineering?.engineer).toBe("Jo Martin");
    const u = undoLive(r.live, AT);
    expect(u.ok && u.live.model.settings?.engineering).toBeUndefined();
  });
});

/**
 * What is left out of a room's automatic dressing is a list two sides can each add to: the person leaves one thing out while the AI's turn leaves another out of the same room.
 * Neither side's list replaces the other's, whichever way the meeting is settled: the turn is repaired (begun again from the person's house with its own commands), or merged with the person's
 * values kept.
 */
import { describe, expect, it } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isRoom } from "@hearth/engine/src/core/model/guards";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { applyCommands, openOld, type Live } from "./live";
import { applyTurn, mergeTurn, openTurn, rebaseTurn } from "./turn";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const AT = "2026-01-01T00:00:00.000Z";
const PLANT = JSON.stringify(["plant", "floor-plant", 1200, 3400]);
const RUG = JSON.stringify(["rug", "rug"]);
const LAMP = JSON.stringify(["lamp", "floor-lamp"]);

const open = (): Live => {
  const o = openOld(createSampleHouse(AT));
  if (!o.ok) throw new Error(o.reason);
  return o.live;
};
const leave = (roomId: string | null, piece: string, hide = true): Command => ({ type: "dressing.change", payload: { roomId, choice: { piece }, hide } });
const person = (live: Live, cmd: Command, label: string): Live => {
  const r = applyCommands(live, [cmd], reduce, { label, at: AT, origin: "editor" });
  expect(r.live, label).not.toBe(live);
  return r.live;
};
const ask = (live: Live) => Object.values(live.model.elements).filter(isRoom)[0]!.id;
const pieces = (live: Live, roomId: string) => {
  const room = live.model.elements[roomId];
  return room && isRoom(room) ? room.dressing?.pieces ?? [] : [];
};
/** A house the person has edited once, which is how a house is found by a turn: the first edit of an imported house also settles the order its beams are kept in. */
const settled = (): Live => {
  const live = open();
  const level = live.model.levels[0]!.id;
  return person(live, { type: "architecture.addWall", payload: { id: "settle-wall", levelId: level, a: { x: -9000, y: -120000 }, b: { x: 0, y: -120000 } } }, "Settle");
};

describe("what the person and the AI each leave out of a room is added up", () => {
  it("a command leaves a choice out of the list the house holds when it runs", () => {
    const main = settled();
    const room = ask(main);
    const first = person(main, leave(room, PLANT), "Leave out a plant");
    const second = person(first, leave(room, RUG), "Leave out a rug");
    expect(pieces(second, room)).toEqual([PLANT, RUG].sort());
    const back = person(second, leave(room, PLANT, false), "Put the plant back");
    expect(pieces(back, room)).toEqual([RUG]);
  });

  it("the repair keeps both: the turn's command is run again on the person's house, so the person's removal is not overwritten", () => {
    const main = settled();
    const room = ask(main);
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [leave(room, RUG)], reduce, { label: "Take away the rug", at: AT }).turn;
    // the person leaves the plant out of the same room meanwhile
    const mine = person(main, leave(room, PLANT), "Leave out a plant");
    const first = mergeTurn(mine, turn);
    expect(first.ok).toBe(false);
    expect(!first.ok && first.stop.code).toBe("merge.touched");
    const { turn: again, notApplied } = rebaseTurn(mine, turn, reduce);
    expect(notApplied).toEqual([]);
    expect(pieces(again.branch, room)).toEqual([PLANT, RUG].sort());
    const merged = mergeTurn(mine, again);
    if (!merged.ok) throw new Error(JSON.stringify(merged.stop));
    expect(pieces(merged.live, room)).toEqual([PLANT, RUG].sort());
  });

  it("keeping the person's values keeps the turn's removal too", () => {
    const main = settled();
    const room = ask(main);
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [leave(room, RUG)], reduce, { label: "Take away the rug", at: AT }).turn;
    const mine = person(main, leave(room, PLANT), "Leave out a plant");
    const merged = mergeTurn(mine, turn, { keepPerson: true });
    if (!merged.ok) throw new Error(JSON.stringify(merged.stop));
    expect(merged.kept?.ids).toContain(room);
    expect(pieces(merged.live, room)).toEqual([PLANT, RUG].sort());
  });

  it("keeping the person's values does not bring back what the person put back", () => {
    const base = settled();
    const room = ask(base);
    const main = person(base, leave(room, LAMP), "Leave out a lamp");
    const start = person(main, leave(room, PLANT), "Leave out a plant");
    let turn = openTurn(start, "turn-1");
    turn = applyTurn(turn, [leave(room, RUG)], reduce, { label: "Take away the rug", at: AT }).turn;
    // the person puts the lamp back and leaves the plant as it is
    const mine = person(start, leave(room, LAMP, false), "Put the lamp back");
    const merged = mergeTurn(mine, turn, { keepPerson: true });
    if (!merged.ok) throw new Error(JSON.stringify(merged.stop));
    expect(pieces(merged.live, room)).toEqual([PLANT, RUG].sort());
  });

  it("the front entrance is added up the same way", () => {
    const main = settled();
    const door = JSON.stringify(["plant", "planter", 0]);
    const lantern = JSON.stringify(["lamp", "lantern"]);
    let turn = openTurn(main, "turn-1");
    turn = applyTurn(turn, [leave(null, lantern)], reduce, { label: "Take away the lantern", at: AT }).turn;
    const mine = person(main, leave(null, door), "Leave out a planter");
    const merged = mergeTurn(mine, turn, { keepPerson: true });
    if (!merged.ok) throw new Error(JSON.stringify(merged.stop));
    expect(merged.live.model.settings?.entranceDressing?.pieces).toEqual([door, lantern].sort());
  });
});

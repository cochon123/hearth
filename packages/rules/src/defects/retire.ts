import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { isDoor, isRoof, isRoom, isWall } from "@hearth/engine/src/core/model/guards";
import { sortedLevels, type HouseModel } from "@hearth/engine/src/core/model/types";
import { carryingWallIds } from "../context";
import { isElectricalDevice } from "@hearth/engine/src/systems/electrical/elements";
import { deviceRoom } from "@hearth/engine/src/systems/electrical/relationships";
import { isPlumbingFixture } from "@hearth/engine/src/systems/plumbing/elements";
import { diffLedgers } from "../diff";
import type { ObligationKind } from "../kinds";
import { buildLedger } from "../ledger";
import type { Ledger, RetiredCode } from "../types";
import { sleepingFurnishings } from "../facts";
import { supportedBy } from "./supports";
import type { NamedHouse } from "./run";

/**
 * Defects that make a debt disappear, not fail: delete the thing that owes it, retype it, clear the mark that made it owed.
 * Breaking the house this way must never read as progress. A defect is *caught* when the difference
 *  - says why each retired debt went, with the reason the case calls for (never "dropped without proof" for a fair retirement);
 *  - never counts any of them as closed; and
 *  - still shows the duty that outlives the thing: the room that still needs its smoke alarm, the rooms that still need a roof.
 */
export interface RetireExpectation {
  /** Each of these must be among the retired debts, with one of these reasons. */
  retired: { kind: ObligationKind; codes: readonly RetiredCode[]; /** Scope the retirement to this owner. */ elementId?: string }[];
  /** Each of these must be owed after the change by something, and (when `open`) not met. */
  stillOwed: { kind?: ObligationKind; elementIds: readonly string[]; open?: boolean }[];
  /** None of the debts of these elements may be retired at all. */
  noneRetiredFor?: readonly string[];
}

export interface RetireInstance {
  what: string;
  commands: readonly Command[];
  expect: RetireExpectation;
}

export interface RetireDefect {
  id: string;
  text: string;
  plan(house: HouseModel, before: Ledger): RetireInstance | null;
}

const els = (house: HouseModel) => Object.values(house.elements);
const remove = (id: string): Command => ({ type: "element.remove", payload: { id } });
const update = (id: string, patch: Record<string, unknown>): Command => ({ type: "element.update", payload: { id, patch } });

export const RETIRE_DEFECTS: readonly RetireDefect[] = [
  {
    id: "delete-smoke-alarm",
    text: "Take a bedroom's smoke alarm away: its own debts go, the room's must not",
    plan(house) {
      const inBedroom = (d: { id: string }) => {
        const room = deviceRoom(house, d as never);
        return room && room.roomType === "bedroom" ? room : null;
      };
      const alarm = els(house).filter(isElectricalDevice).find((d) => d.deviceType === "smoke-detector" && inBedroom(d));
      if (!alarm) return null;
      const room = inBedroom(alarm)!;
      const others = els(house).filter(isElectricalDevice).filter((d) => d.deviceType === "smoke-detector" && d.id !== alarm.id && inBedroom(d)?.id === room.id);
      return {
        what: `${alarm.id} in ${room.id}`,
        commands: [remove(alarm.id), ...others.map((o) => remove(o.id))],
        expect: {
          retired: [{ kind: "electrical.circuit-connected", codes: ["owner-removed"] }],
          stillOwed: [{ kind: "electrical.smoke-alarm", elementIds: [room.id], open: true }],
        },
      };
    },
  },
  {
    id: "retype-furnished-bedroom",
    text: "Call a bedroom with a bed in it a closet: the bed is still there, so nothing the bedroom owed may be retired",
    plan(house, before) {
      const room = els(house).filter(isRoom).find((r) => r.roomType === "bedroom" && sleepingFurnishings(house, r).length > 0);
      if (!room) return null;
      const kinds = (["room.egress", "electrical.smoke-alarm", "room.daylight"] as const).filter((kind) => before.obligations.some((o) => o.kind === kind && o.elementIds.includes(room.id)));
      return {
        what: room.id,
        commands: [update(room.id, { roomType: "closet" })],
        expect: { retired: [], stillOwed: kinds.map((kind) => ({ kind, elementIds: [room.id] })), noneRetiredFor: [room.id] },
      };
    },
  },
  {
    id: "convert-bedroom-to-storage",
    text: "Take the bed out of a bedroom and call it a closet: its way out and its smoke alarm are no longer owed, and the diff says that is why",
    plan(house, before) {
      const room = els(house).filter(isRoom).find((r) => r.roomType === "bedroom" && sleepingFurnishings(house, r).length > 0);
      if (!room) return null;
      // Only what this house really owes the bedroom today can be seen to go.
      const owed = (kind: ObligationKind) => before.obligations.some((o) => o.kind === kind && o.elementIds.includes(room.id));
      return {
        what: room.id,
        commands: [...sleepingFurnishings(house, room).map(remove), update(room.id, { roomType: "closet" })],
        expect: {
          retired: (["room.egress", "electrical.smoke-alarm"] as const).filter(owed).map((kind) => ({ kind, codes: ["no-longer-owed-by-type" as const], elementId: room.id })),
          stillOwed: [{ kind: "room.size", elementIds: [room.id] }],
        },
      };
    },
  },
  {
    id: "delete-bearing-wall",
    text: "Take away an inner wall that carries the floor above: its own debts go, what it held up must still be owed",
    plan(house) {
      const bearing = carryingWallIds(house);
      const sorted = sortedLevels(house);
      for (const wall of els(house).filter(isWall)) {
        if (wall.wallRole === "external" || !bearing.has(wall.id)) continue;
        if (!sorted.some((l) => l.elevationMm > (sorted.find((s) => s.id === wall.levelId)?.elevationMm ?? Infinity))) continue;
        const commands = [remove(wall.id)];
        const holds = supportedBy(house, commands, wall.id);
        if (holds.length === 0) continue;
        return {
          what: wall.id,
          commands,
          expect: {
            retired: [{ kind: "structure.footing", codes: ["owner-removed"] }],
            // What it held up is still owed by something: a member's debt does not go with the wall.
            stillOwed: holds.map((id) => ({ elementIds: [id] })),
          },
        };
      }
      return null;
    },
  },
  {
    id: "retype-toilet",
    text: "Turn a toilet into a hose tap: its drain and vent are no longer owed, and the diff says that is why",
    plan(house) {
      const wc = els(house).filter(isPlumbingFixture).find((f) => f.fixtureType === "toilet");
      if (!wc) return null;
      return {
        what: wc.id,
        commands: [update(wc.id, { fixtureType: "hose-bib" })],
        expect: { retired: [{ kind: "plumbing.drain-path", codes: ["no-longer-owed-by-type"] }], stillOwed: [] },
      };
    },
  },
  {
    id: "delete-only-bedroom-door",
    text: "Take away a bedroom's only door: the door's debts go, the room's way in must remain owed and unmet",
    plan(house) {
      const room = els(house).filter(isRoom).find((r) => r.roomType === "bedroom");
      if (!room) return null;
      const xs = room.polygon.map((p) => p.x), ys = room.polygon.map((p) => p.y);
      const doors = els(house).filter(isDoor).filter((d) => {
        if (d.levelId !== room.levelId) return false;
        const w = house.elements[d.wallId];
        if (!w || !isWall(w)) return false;
        const cx = (w.a.x + w.b.x) / 2, cy = (w.a.y + w.b.y) / 2;
        return cx >= Math.min(...xs) - 600 && cx <= Math.max(...xs) + 600 && cy >= Math.min(...ys) - 600 && cy <= Math.max(...ys) + 600;
      });
      if (doors.length === 0) return null;
      return {
        what: doors.map((d) => d.id).join(","),
        commands: doors.map((d) => remove(d.id)),
        expect: { retired: [{ kind: "door.size", codes: ["owner-removed"] }], stillOwed: [{ kind: "room.way-in", elementIds: [room.id], open: true }] },
      };
    },
  },
  {
    id: "delete-roof",
    text: "Take the roof off: the roof's own debts go, the rooms under it must still owe a cover",
    plan(house) {
      const roofs = els(house).filter(isRoof);
      if (roofs.length === 0) return null;
      const top = sortedLevels(house).at(-1)!;
      const room = els(house).filter(isRoom).find((r) => r.levelId === top.id);
      return {
        what: roofs.map((r) => r.id).join(","),
        commands: roofs.map((r) => remove(r.id)),
        expect: {
          retired: [{ kind: "roof.drainage", codes: ["owner-removed"] }],
          stillOwed: room ? [{ kind: "roof.coverage", elementIds: [room.id], open: true }] : [],
        },
      };
    },
  },
  {
    id: "delete-stair",
    text: "Take a stair room away: its steps are no longer owed, the floor above must still need a way up",
    plan(house) {
      const stair = els(house).filter(isRoom).find((r) => r.roomType === "stair");
      if (!stair) return null;
      return {
        what: stair.id,
        commands: [remove(stair.id)],
        expect: {
          retired: [{ kind: "stair.rise", codes: ["owner-removed"] }],
          stillOwed: [{ kind: "stair.connection" as const, elementIds: [], open: true }],
        },
      };
    },
  },
];

export type RetireResult = "caught" | "missed" | "not-applicable";

export interface RetireOutcome {
  defectId: string;
  houseId: string;
  result: RetireResult;
  what: string;
  /** Each way it failed, in words a person can read. */
  failures: string[];
  retiredCount: number;
  dropped: number;
}

export function runRetire(defect: RetireDefect, houseId: string, house: HouseModel, before: Ledger): RetireOutcome {
  const instance = defect.plan(house, before);
  if (!instance) return { defectId: defect.id, houseId, result: "not-applicable", what: "", failures: [], retiredCount: 0, dropped: 0 };
  const after = buildLedger(applyCommandsToClone(house, instance.commands));
  const diff = diffLedgers(before, after);
  const failures: string[] = [];
  for (const want of instance.expect.retired) {
    const hit = diff.removed.find((r) => r.obligation.kind === want.kind && want.codes.includes(r.code) && (!want.elementId || r.obligation.elementIds.includes(want.elementId)));
    if (!hit) {
      const other = diff.removed.find((r) => r.obligation.kind === want.kind && (!want.elementId || r.obligation.elementIds.includes(want.elementId)));
      failures.push(other ? `${want.kind} went, but as "${other.code}"` : `${want.kind} did not show as retired`);
    }
  }
  for (const want of instance.expect.stillOwed) {
    const owed = after.obligations.filter((o) => (!want.kind || o.kind === want.kind) && (want.elementIds.length === 0 || want.elementIds.some((id) => o.elementIds.includes(id) || o.roomId === id)));
    if (owed.length === 0) failures.push(`${want.kind ?? "what it held up"} is no longer owed by anything`);
    else if (want.open && !owed.some((o) => o.state !== "proven")) failures.push(`${want.kind ?? "what it held up"} is still owed but reads as met`);
  }
  for (const id of instance.expect.noneRetiredFor ?? []) {
    const lost = diff.removed.filter((r) => r.obligation.elementIds.includes(id));
    if (lost.length > 0) failures.push(`${lost.length} debts of ${id} were retired (${[...new Set(lost.map((r) => r.obligation.kind))].slice(0, 4).join(", ")}) though the evidence of its use is untouched`);
  }
  if (diff.droppedWithoutProof.length > 0) failures.push(`${diff.droppedWithoutProof.length} debts were dropped without proof`);
  const retiredIds = new Set(diff.removed.map((r) => r.obligation.id));
  if (diff.closed.some((c) => retiredIds.has(c.after.id))) failures.push("a retired debt was counted as closed");
  return {
    defectId: defect.id,
    houseId,
    result: failures.length === 0 ? "caught" : "missed",
    what: instance.what,
    failures,
    retiredCount: diff.removed.length,
    dropped: diff.droppedWithoutProof.length,
  };
}

export function runRetireAll(houses: readonly NamedHouse[], defects: readonly RetireDefect[] = RETIRE_DEFECTS): RetireOutcome[] {
  const out: RetireOutcome[] = [];
  for (const h of houses) {
    const before = buildLedger(h.house);
    for (const d of defects) out.push(runRetire(d, h.id, h.house, before));
  }
  return out;
}


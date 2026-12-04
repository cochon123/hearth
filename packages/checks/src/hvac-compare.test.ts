/**
 * Old findings against the building's: severity, primary subject and multiplicity are kept, and every finding that appears or goes has an exact inventory entry whose reason is checked against the
 * building's own facts (`fixtures/hvac-differences.json`). The room loads are held to the same algorithm run on the old shape (it must give the old numbers exactly), and a room whose load differs
 * from the old one must differ in what the load is worked from.
 */
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { canonicalText } from "@hearth/compiler";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { houseLoad } from "@hearth/engine/src/systems/hvac/loads";
import { houseClimate } from "@hearth/engine/src/core/model/settings";
import { isHvacRegister } from "@hearth/engine/src/systems/hvac/elements";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { WATTS_PER_CFM } from "@hearth/engine/hvac";
import { realHouses } from "@hearth/compiler/testing";
import { buildingOfDoc, hvacFindings, shapeIdOf, sourceOf } from "./index";
import frozen from "../fixtures/hvac-findings.json";
import frozenLoads from "../fixtures/hvac-loads.json";
import explained from "../fixtures/hvac-differences.json";

/** Houses whose heating gear is given ids at random each time the house is built: findings are counted by kind, not by subject. */
const RANDOM_IDS = new Set(["sample:sample"]);
const ROOM_CODES = new Set(["hvac.room.no-supply", "hvac.room.low-cfm", "hvac.bath.no-fan", "hvac.kitchen.no-hood", "hvac.level.no-return"]);
const REASONS: Record<string, string> = {
  "enclosed-face": "An additional wall-enclosed face of the building has its own heating duties; the old shape drew no room there.",
  "no-enclosed-room": "The old shape's named room has no compiled room of its own (it collapsed onto another face, has no enclosure, or is the open terrace), so it owes nothing.",
  "register-in-void": "The register the old room counted stands in the stair opening cut out of it: the compiled space it serves is the stair, not the room.",
  "room-load": "The compiled room's outline, outside edges and windows differ from the drawn ones, so its design air differs, and the registers meet it or no longer do.",
  "compiled-ceiling": "The compiler's actual ceiling above the register replaces the independently inferred old one.",
};
const SELF_FIXES = new Set(["hvac.room.no-supply", "hvac.level.no-return", "hvac.bath.no-fan", "hvac.kitchen.no-hood"]);

const family = (id: string) => id.split(".").slice(0, id.includes(".route.") ? 4 : 3).join(".");

describe("heating findings of the building against the old shape's", () => {
  it("gives the old room loads exactly when the algorithm is asked of the old shape", () => {
    const was = frozenLoads as unknown as Record<string, { heatingW: number; coolingW: number; rooms: { roomId: string; heatingW: number; coolingW: number; cfm: number; areaM2: number }[] }>;
    for (const house of realHouses()) {
      const now = houseLoad(house.old, houseClimate(house.old.settings));
      const old = was[house.label]!;
      expect(now.rooms.length, house.label).toBe(old.rooms.length);
      expect(now.coolingW, house.label).toBeCloseTo(old.coolingW, 6);
      expect(now.heatingW, house.label).toBeCloseTo(old.heatingW, 6);
      for (const [i, r] of old.rooms.entries()) {
        expect(now.rooms[i]!.roomId).toBe(r.roomId);
        expect(now.rooms[i]!.coolingW, `${house.label} ${r.roomId}`).toBeCloseTo(r.coolingW, 6);
        expect(now.rooms[i]!.areaM2, `${house.label} ${r.roomId}`).toBeCloseTo(r.areaM2, 6);
      }
    }
  }, 300_000);

  it("accounts for every difference on the bench, samples and fixture houses", () => {
    const was = frozen as unknown as Record<string, Issue[]>;
    const oldLoads = frozenLoads as unknown as Record<string, { rooms: { roomId: string; cfm: number; coolingW: number; areaM2: number; exteriorWallM: number; windowM2: number }[]; coolingW: number }>;
    const houses = realHouses();
    expect(houses.map((h) => h.label).sort()).toEqual(Object.keys(was).sort());
    const actual: { house: string; direction: string; count: number; code: string; severity: string; subject: string; reason: string }[] = [];
    const unexplainedDetails: unknown[] = [];
    const loadChanges: string[] = [];
    for (const house of houses) {
      const source = sourceOf(house.old)!;
      const back = shapeIdOf(source);
      const building = buildingOfDoc(source.doc);
      const now = hvacFindings(house.old);
      const random = RANDOM_IDS.has(house.label);
      const subjectOf = (i: Issue) => random ? "" : family(i.id) === "hvac.placement.register-spacing" ? [...i.elementIds].sort().join("+") : i.elementIds[0] ?? "";
      const key = (i: Issue) => `${family(i.id)}\t${i.severity}\t${subjectOf(i)}`;
      const group = (issues: Issue[]) => {
        const out = new Map<string, Issue[]>();
        for (const i of issues) (out.get(key(i)) ?? out.set(key(i), []).get(key(i))!).push(i);
        return out;
      };
      const a = group(was[house.label]!), b = group(now);
      const placementOf = new Map(building.placement.placements.map((p) => [back(p.fitting), p]));
      const roomOf = (id: string) => building.rooms.find((r) => r.part === "own" && back(r.space) === id);
      const loadOf = (id: string) => building.hvac.rooms.find((r) => back(r.room) === id);
      const designOld = (id: string) => oldLoads[house.label]!.rooms.find((r) => r.roomId === id)?.cfm;
      const designNew = (id: string) => { const l = loadOf(id); return l ? l.cooling / 1000 / WATTS_PER_CFM : undefined; };
      const reasonOf = (direction: "GAINED" | "LOST", code: string, subject: string): string | null => {
        if (random) return "unstable-ids";
        if (code === "hvac.placement.ceiling" && direction === "LOST") {
          const p = placementOf.get(subject);
          return p && p.support === "ceiling" && p.supported === true ? "compiled-ceiling" : null;
        }
        if (!ROOM_CODES.has(code)) return null;
        const room = roomOf(subject);
        if (direction === "GAINED" && code === "hvac.room.no-supply") {
          if (!room) return null;
          if (house.old.elements[subject] === undefined) return "enclosed-face";
          // an old room: its register stands somewhere else in the building
          const old = house.old.elements[subject];
          const inside = Object.values(house.old.elements).filter(isHvacRegister).filter((r) => r.registerType.startsWith("supply") && r.levelId === old!.levelId && "polygon" in old! && pointInPolygon(r.position, (old as { polygon: { x: number; y: number }[] }).polygon));
          // every supply register the old room counted is served by another space of the building
          const elsewhere = inside.length > 0 && inside.every((r) => {
            const p = placementOf.get(r.id);
            return !!p && p.room !== null && back(p.room) !== subject && building.rooms.some((x) => x.part === "own" && x.space === p.room);
          });
          return elsewhere ? "register-in-void" : null;
        }
        if (direction === "LOST") {
          if (!room) return "no-enclosed-room";
          if (code === "hvac.room.low-cfm") { const o = designOld(subject), n = designNew(subject); return o !== undefined && n !== undefined && n < o ? "room-load" : null; }
          return null;
        }
        if (code === "hvac.room.low-cfm") { const o = designOld(subject), n = designNew(subject); return o !== undefined && n !== undefined && n > o ? "room-load" : null; }
        return null;
      };
      for (const k of new Set([...a.keys(), ...b.keys()])) {
        const delta = (b.get(k)?.length ?? 0) - (a.get(k)?.length ?? 0);
        if (!delta) continue;
        const [code, severity, subject] = k.split("\t") as [string, string, string];
        const direction = delta > 0 ? "GAINED" : "LOST";
        actual.push({ house: house.label, direction, count: Math.abs(delta), code, severity, subject, reason: reasonOf(direction, code, subject) ?? "UNEXPLAINED" });
      }
      // a finding both have, said differently
      for (const [k, olds] of a) {
        const news = b.get(k);
        if (!news || news.length !== 1 || olds.length !== 1 || random) continue;
        const o = olds[0]!, n = news[0]!, code = family(o.id), subject = o.elementIds[0] ?? "";
        const fields = (["code", "severity", "title", "message", "suggestion", "elementIds", "levelId", "fix"] as const).filter((f) => canonicalText(f === "elementIds" ? [...o[f]].sort() : o[f] ?? null) !== canonicalText(f === "elementIds" ? [...n[f]].sort() : n[f] ?? null));
        if (!fields.length) continue;
        let ok = false;
        const room = roomOf(subject);
        if (code === "hvac.room.low-cfm") {
          const registersAreRoomsOwn = n.elementIds.slice(1).every((id) => { const p = placementOf.get(id); return p?.room !== null && p !== undefined && back(p.room!) === subject; });
          ok = fields.every((f) => ["message", "elementIds", "fix"].includes(f)) && registersAreRoomsOwn && (designOld(subject) !== designNew(subject) || fields.includes("elementIds"));
        } else if (code === "hvac.equipment.oversized" || code === "hvac.equipment.undersized") {
          ok = fields.length === 1 && fields[0] === "message" && building.hvac.cooling / 1000 !== oldLoads[house.label]!.coolingW;
        } else if (SELF_FIXES.has(code) && fields.length === 1 && fields[0] === "fix" && o.fix && n.fix && o.fix.type === n.fix.type) {
          // the fix puts the thing at the room's first corner, and the compiled room's first corner is the face of the wall, not the drawn corner
          const po = o.fix.payload as Record<string, unknown>, pn = n.fix.payload as Record<string, unknown>;
          const rest = (p: Record<string, unknown>) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== "position" && k !== "cfmDesign").sort());
          const first = room?.ring[0];
          const atCorner = !!first && canonicalText((pn["position"] as { x: number; y: number })) === canonicalText({ x: first.x / 10, y: first.y / 10 });
          const cfmOk = code !== "hvac.room.no-supply" || pn["cfmDesign"] === Math.round(designNew(subject) ?? 100);
          ok = canonicalText(rest(po)) === canonicalText(rest(pn)) && (atCorner || code === "hvac.level.no-return") && cfmOk;
        }
        if (!ok) unexplainedDetails.push({ house: house.label, code, subject, fields, before: Object.fromEntries(fields.map((f) => [f, o[f] ?? null])), after: Object.fromEntries(fields.map((f) => [f, n[f] ?? null])) });
      }
      // a room whose load differs from the old one differs in what it is worked from
      for (const r of oldLoads[house.label]!.rooms) {
        const l = loadOf(r.roomId);
        if (!l) continue;
        const cooling = l.cooling / 1000;
        if (Math.abs(cooling - r.coolingW) <= 0.02 * Math.max(r.coolingW, 1)) continue;
        const differs = (was: number, now: number) => Math.abs(now - was) > 0.02 * Math.max(was, 0.01);
        const inputs = differs(r.areaM2, l.area / 10000) || differs(r.exteriorWallM, l.exteriorWall / 1000) || differs(r.windowM2, l.window / 10000);
        if (!inputs) loadChanges.push(`${house.label}\t${r.roomId}`);
      }
    }
    if (process.env["HEARTH_WRITE_FIXTURES"]) writeFileSync(new URL("../fixtures/hvac-differences.json", import.meta.url), JSON.stringify(actual.sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))), null, 1) + "\n");
    expect(loadChanges, "a room load that differs with the same inputs").toEqual([]);
    expect(unexplainedDetails).toEqual([]);
    expect(actual.filter((r) => r.reason === "UNEXPLAINED")).toEqual([]);
    for (const row of explained) expect(REASONS[row.reason] ?? (row.reason === "unstable-ids" ? "x" : undefined), JSON.stringify(row)).toBeTruthy();
    const inventory = (rows: typeof actual) => rows.map((r) => `${r.house}\t${r.direction}\t${r.count}\t${r.code}\t${r.severity}\t${r.subject}\t${r.reason}`).sort();
    expect(inventory(actual)).toEqual(inventory(explained as typeof actual));
  }, 300_000);
});

/**
 * Old findings against the building's, for finishes and furniture: on the real houses and on houses with finishes chosen against the grain (`finish-stress.ts`, since the real houses give the old check
 * nothing to say). Severity, primary subject and multiplicity are kept, and every finding that appears or goes has an exact inventory entry (`fixtures/finishes-differences.json`) whose reason is
 * checked against the building's facts.
 */
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { canonicalText, wholeWallPlan } from "@hearth/compiler";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { resolveWallFaceRoom, wallFaceSpans } from "@hearth/engine/src/systems/finishes/resolve";
import { wallFaceSpansIn } from "@hearth/engine/finishes";
import type { WallElement } from "@hearth/engine/src/core/model/elements";
import { pointInPolygon } from "@hearth/engine/services";
import { realHouses } from "@hearth/compiler/testing";
import { STRESSES, stressed } from "./finish-stress";
import { buildingOfDoc, finishesFindings, furnishingsFindings, shapeIdOf, sourceOf } from "./index";
import frozen from "../fixtures/finishes-findings.json";
import explained from "../fixtures/finishes-differences.json";

const REASONS: Record<string, string> = {
  "face-room": "The building's rooms, which the walls close, look onto a face that the old drawn outlines did not reach (or the other way): which room a face looks into, and so whether it is outside, differs.",
  "no-enclosed-room": "The old shape's named room has no compiled room of its own, so it owes nothing.",
  "enclosed-face": "A piece of furniture the old drawing put outside every room stands in a wall-enclosed face of the building.",
  "wall-not-outside": "The old drawing called the wall an outside wall; no part of it that the finish covers is one of the building's outside walls (it has a space on both sides, or on neither).",
  "shower-outside-room": "A shower the old drawing put inside the room stands outside the compiled room's outline, which stops at the finished face of the walls, so the face is not beside a shower of that room.",
  "piece-faces-outside": "A piece of the wall is an outside wall and no room is on its face, where the old drawing judged the whole wall by one vote and found a room on that face. The finish is on the piece, and the piece is outside.",
  "host-not-modelled": "The thing the finish is on did not come across to the building (a room without walls, a roof the building has no form for, a door the walls do not carry).",
};
const family = (i: Issue) => i.code ?? i.id.split(".").slice(0, 2).join(".");

describe("finishes and furniture findings of the building against the old shape's", () => {
  it("accounts for every difference on the real houses and the stressed ones", () => {
    const was = frozen as unknown as Record<string, { finishes: Issue[]; furnishings: Issue[] }>;
    const actual: { house: string; direction: string; count: number; code: string; severity: string; subject: string; reason: string }[] = [];
    const details: unknown[] = [];
    let seen = 0;
    for (const house of realHouses()) {
      for (const variant of [null, ...STRESSES]) {
        const label = variant ? `${house.label}|${variant}` : house.label;
        const old = variant ? stressed(house.old, variant) : house.old;
        const source = sourceOf(old)!;
        const back = shapeIdOf(source);
        const building = buildingOfDoc(source.doc);
        const plan = wholeWallPlan(building, source.doc);
        const runOf = (oldWall: string) => [...plan.walls].find((w) => back(w.id) === oldWall);
        const now = { finishes: finishesFindings(old), furnishings: variant ? [] : furnishingsFindings(old) };
        const hostKnown = (id: string) => [source.ids.rooms, source.ids.roofs, source.ids.openings, source.ids.walls, source.ids.fixtures, source.ids.furnishings].some((m) => (m as Map<string, unknown>).has(id));
        for (const system of ["finishes", "furnishings"] as const) {
          const subjectOf = (i: Issue) => i.elementIds.find((e) => !e.startsWith("fin.")) ?? i.elementIds[0] ?? "";
          const tail = (i: Issue) => {
            const parts = i.id.split(".");
            return family(i) === "finishes.wall.wet-zone" ? parts[parts.length - 1]! : family(i) === "finishes.wall.exterior" || family(i) === "finishes.placement" ? parts[parts.length - 1]! : "";
          };
          const key = (i: Issue) => `${family(i)}\t${i.severity}\t${subjectOf(i)}\t${tail(i)}`;
          const group = (issues: Issue[]) => {
            const out = new Map<string, Issue[]>();
            for (const i of issues) (out.get(key(i)) ?? out.set(key(i), []).get(key(i))!).push(i);
            return out;
          };
          const a = group(was[label]![system]), b = group(now[system]);
          seen += was[label]![system].length;
          const reasonOf = (direction: string, code: string, subject: string, detail: string, issueId: string): string | null => {
            if (system === "furnishings") return direction === "LOST" && code === "furnishings.outside-room" && building.furniture.some((f) => back(f.furniture) === subject) ? "enclosed-face" : null;
            if (code === "finishes.floor.not-waterproof" || code === "finishes.floor.slippery") return direction === "LOST" && !building.rooms.some((r) => r.part === "own" && back(r.space) === subject) ? "no-enclosed-room" : null;
            if (code === "finishes.placement" && !hostKnown(subject)) return direction === "LOST" ? "host-not-modelled" : null;
            const wall = runOf(subject);
            if (!wall) return direction === "LOST" ? "host-not-modelled" : null;
            const wallSide = code === "finishes.wall.wet-zone" ? issueId.split(".").slice(-2)[0]! : detail;
            if (wallSide !== "left" && wallSide !== "right") return null;
            // the rooms the stretches of the face look into, the old drawing's and the building's
            const oldWall = old.elements[subject] as WallElement;
            const rooms = (spans: { roomId: string | null }[], map: (id: string) => string) => [...new Set(spans.map((x) => (x.roomId === null ? "-" : map(x.roomId))))].sort().join(",");
            if (rooms(wallFaceSpans(old, oldWall, wallSide), (id) => id) !== rooms(wallFaceSpansIn(plan.roomsOn(wall.levelId).filter((r) => !r.tags?.includes("envelope:open-to-sky")), wall, wallSide), back)) return "face-room";
            // a piece of the wall faces outside where the old drawing, which judged the wall whole by one vote, found a room on that face
            if (direction === "GAINED" && (code === "finishes.placement" || code === "finishes.wall.exterior") && resolveWallFaceRoom(old, subject, wallSide) !== null && building.finishes.chosen.some((f) => f.of === "walls" && back(f.host) === subject && f.surface === wallSide && f.outside)) return "piece-faces-outside";
            // the old drawing called the wall an outside wall; no piece of it that the finish covers is one of the building's
            const pieces = building.walls.filter((w) => back(w.wall) === subject);
            if (oldWall.wallRole === "external" && direction === "LOST" && !pieces.some((w) => building.outside.includes(w.wall))) return "wall-not-outside";
            // a shower the old drawing put in the room stands outside the compiled room's outline
            if (code === "finishes.wall.wet-zone" && direction === "LOST") {
              const roomId = [...source.ids.rooms].find(([, now]) => back(now) === issueId.split(".").slice(-1)[0])?.[0] ?? issueId.split(".").slice(-1)[0]!;
              const oldRoom = old.elements[roomId] as { polygon: { x: number; y: number }[] } | undefined;
              const own = building.rooms.find((r) => r.part === "own" && back(r.space) === roomId);
              const ring = own?.ring.map((q) => ({ x: q.x / 10, y: q.y / 10 }));
              const showers = Object.values(old.elements).filter((e) => e.kind === "plumbing.fixture" && ["shower", "bathtub"].includes((e as { fixtureType: string }).fixtureType)) as unknown as { position: { x: number; y: number } }[];
              if (oldRoom && ring && showers.some((f) => pointInPolygon(f.position, oldRoom.polygon) && !pointInPolygon(f.position, ring))) return "shower-outside-room";
            }
            return null;
          };
          for (const k of new Set([...a.keys(), ...b.keys()])) {
            const delta = (b.get(k)?.length ?? 0) - (a.get(k)?.length ?? 0);
            if (!delta) continue;
            const [code, severity, subject, detail] = k.split("\t") as [string, string, string, string];
            const direction = delta > 0 ? "GAINED" : "LOST";
            const sample = (delta > 0 ? b : a).get(k)![0]!;
            actual.push({ house: label, direction, count: Math.abs(delta), code, severity, subject: `${subject}${detail ? "|" + detail : ""}`, reason: reasonOf(direction, code, subject, detail, sample.id) ?? "UNEXPLAINED" });
          }
          // a finding both have, said differently
          for (const [k, olds] of a) {
            const news = b.get(k);
            if (!news || news.length !== 1 || olds.length !== 1) continue;
            const o = olds[0]!, n = news[0]!;
            const fields = (["code", "severity", "title", "message", "suggestion", "elementIds", "levelId", "roomId", "fix"] as const).filter((f) => canonicalText(f === "elementIds" ? [...o[f]].sort() : o[f] ?? null) !== canonicalText(f === "elementIds" ? [...n[f]].sort() : n[f] ?? null));
            if (fields.length) details.push({ label, k, fields, before: Object.fromEntries(fields.map((f) => [f, o[f] ?? null])), after: Object.fromEntries(fields.map((f) => [f, n[f] ?? null])) });
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(400);
    if (process.env["HEARTH_WRITE_FIXTURES"]) writeFileSync(new URL("../fixtures/finishes-differences.json", import.meta.url), JSON.stringify(actual.sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))), null, 1) + "\n");
    expect(actual.filter((r) => r.reason === "UNEXPLAINED")).toEqual([]);
    for (const row of explained) expect(REASONS[row.reason], JSON.stringify(row)).toBeTruthy();
    const inventory = (rows: typeof actual) => rows.map((r) => `${r.house}\t${r.direction}\t${r.count}\t${r.code}\t${r.severity}\t${r.subject}\t${r.reason}`).sort();
    expect(inventory(actual)).toEqual(inventory(explained as typeof actual));
    expect(details).toEqual([]);
  }, 300_000);
});

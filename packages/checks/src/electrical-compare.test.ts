/** Old findings against the building's, preserving severity, primary subject and multiplicity. Every changed finding has an exact inventory entry and a reason checked against its physical facts. */
import { describe, expect, it } from "vitest";
import { canonicalText } from "@hearth/compiler";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { realHouses } from "@hearth/compiler/testing";
import { electricalFindings, sourceOf, shapeIdOf, buildingOfDoc } from "./index";
import frozen from "../fixtures/electrical-findings.json";
import explained from "../fixtures/electrical-differences.json";
import explainedDetails from "../fixtures/electrical-detail-differences.json";

const REASONS: Record<string, string> = {
  "enclosed-face": "An additional wall-enclosed face now has its own lighting, entry-switch and coverage duties.",
  "compiled-ceiling": "The compiler's actual stair/void opening replaces the independently inferred old ceiling hole.",
  "physical-wall": "The tiny house's panel is 400 mm from the named wall: a wall hint cannot supply physical support.",
  "physical-side-gfci": "A wall-centreline receptacle serves the side it faces. An outward-facing receptacle owes exterior shock protection.",
  "no-enclosed-room": "The independent old named region has no own compiled room: it collapsed onto another physical face, has no enclosure, or is the open terrace.",
  "physical-wall-coverage": "Coverage follows the clear face and physical wall overlap, counting receptacles on their served side rather than both sides of a shared boundary.",
  "physical-entry-face": "The wall-derived room perimeter and fitting's served side change which entry has a nearby switch.",
};

describe("electrical findings of the building against the old shape's", () => {
  it("accounts for every difference on the bench, samples and fixture houses", () => {
    const actual: string[] = [];
    const detailDiffs: unknown[] = [];
    const was = frozen as unknown as Record<string, Issue[]>;
    const houses = realHouses();
    expect(houses.map(h => h.label).sort()).toEqual(Object.keys(was).sort());
    const family = (id: string) => id.split(".").slice(0, 3).join(".");
    for (const house of houses) {
      const source = sourceOf(house.old);
      expect(source, house.label).not.toBeNull();
      if (!source) throw new Error(`${house.label}: no building`);
      const back = shapeIdOf(source);
      const key = (id: string, ids: string[], severity: string) => `${family(id)}\t${severity}\t${family(id) === "electrical.co.level" ? "" : ids[0] ?? ""}`;
      const now = electricalFindings(house.old);
      const newKeys = now.map(i => key(i.id, i.elementIds, i.severity));
      // The shared service walk is deliberately unchanged until its own port.
      const oldKeys = was[house.label]!.filter(i => !i.id.startsWith("electrical.wire.route")).map(i => key(i.id, i.elementIds, i.severity));
      const count = (keys: string[]) => {
        const out = new Map<string, number>();
        for (const key of keys) out.set(key, (out.get(key) ?? 0) + 1);
        return out;
      };
      const a = count(oldKeys), b = count(newKeys);
      for (const key of new Set([...a.keys(), ...b.keys()])) {
        const delta = (b.get(key) ?? 0) - (a.get(key) ?? 0);
        if (delta) actual.push(`${house.label}\t${delta > 0 ? "GAINED" : "LOST"}\t${Math.abs(delta)}\t${key}`);
      }
      for (const old of was[house.label]!.filter(i => !i.id.startsWith("electrical.wire.route") && family(i.id) !== "electrical.co.level")) {
        const matches = now.filter(i => key(i.id, i.elementIds, i.severity) === key(old.id, old.elementIds, old.severity));
        if (matches.length !== 1) continue;
        const next = matches[0]!;
        const fields = ["code", "systemId", "severity", "title", "message", "suggestion", "elementIds", "levelId", "fix"] as const;
        const differences = fields.filter(f => canonicalText(f === "elementIds" ? [...(old[f] ?? [])].sort() : old[f] ?? null) !== canonicalText(f === "elementIds" ? [...(next[f] ?? [])].sort() : next[f] ?? null));
        if (differences.length) detailDiffs.push({
          house: house.label, code: family(old.id), subject: old.elementIds[0], fields: differences,
          before: Object.fromEntries(differences.map(f => [f, f === "elementIds" ? [...old.elementIds].sort() : old[f] ?? null])),
          after: Object.fromEntries(differences.map(f => [f, f === "elementIds" ? [...next.elementIds].sort() : next[f] ?? null])), reason: "physical-entry-face"
        });
      }
      const building = buildingOfDoc(source.doc);
      for (const row of explained.filter(r => r.house === house.label)) {
        expect(REASONS[row.reason], JSON.stringify(row)).toBeTruthy();
        const room = building.rooms.find(r => r.part === "own" && back(r.space) === row.subject);
        const placement = building.placement.placements.find(p => back(p.fitting) === row.subject);
        if (row.reason === "enclosed-face") {
          expect(room, JSON.stringify(row)).toBeDefined();
          expect(house.old.elements[row.subject]).toBeUndefined();
        } else if (row.reason === "no-enclosed-room") {
          expect(room, JSON.stringify(row)).toBeUndefined();
        } else if (row.reason === "compiled-ceiling") {
          expect(placement, JSON.stringify(row)).toMatchObject({ support: "ceiling", supported: true });
        } else if (row.reason === "physical-wall") {
          expect(placement, JSON.stringify(row)).toMatchObject({ support: "wall", supported: false, wall: null });
        } else if (row.reason === "physical-side-gfci") {
          expect(placement, JSON.stringify(row)).toMatchObject({ room: null });
          expect(placement?.wall && building.outside.includes(placement.wall), JSON.stringify(row)).toBe(true);
        } else if (row.reason === "physical-wall-coverage") {
          expect(room, JSON.stringify(row)).toBeDefined();
          expect(building.electrical.spacing.some(s => back(s.room) === row.subject && s.gaps.length > 0), JSON.stringify(row)).toBe(true);
        } else if (row.reason === "physical-entry-face") {
          expect(room, JSON.stringify(row)).toBeDefined();
        }
      }
    }
    const inventory = explained.map(r => `${r.house}\t${r.direction}\t${r.count}\t${r.code}\t${r.severity}\t${r.subject}`);
    expect(actual.sort()).toEqual(inventory.sort());
    expect(detailDiffs).toEqual(explainedDetails);
  }, 300_000);
});

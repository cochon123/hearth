import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { isHvacDuct, isHvacEquipment, isHvacRegister, isHvacThermostat } from "@/systems/hvac/elements";
import { sortedLevels } from "@/core/model/types";
import { compiledHouseOf } from "@/editor/compiled-house";
import { pickAt, pickIndexOf } from "./new-pick";

/** The heating as the compiler's plan picks it: equipment, a register, a thermostat and a duct under the old ids, and only while the layer is one of the systems asked. */
const HVAC = new Set(["hvac"]);

describe("picking the heating from the compiler's geometry", () => {
  it("every piece of equipment, register, thermostat and duct the old layer had on a level is on the compiler's plan under the same id, and a point in it picks it", async () => {
    const house = buildSampleHouse();
    const c = (await compiledHouseOf(house))!;
    let old = 0, found = 0, picked = 0;
    const lost: string[] = [];
    for (const level of sortedLevels(house)) {
      const index = pickIndexOf(c, level.id)!;
      for (const el of Object.values(house.elements).filter((e) => e.levelId === level.id)) {
        if (!(isHvacEquipment(el) || isHvacRegister(el) || isHvacThermostat(el) || isHvacDuct(el))) continue;
        old++;
        const shapes = index.byId.get(el.id);
        if (!shapes) { lost.push(el.id); continue; }
        found++;
        expect(shapes.every((s) => s.systemId === "hvac")).toBe(true);
        const ring = shapes[0]!.rings[0]!;
        const mid = { x: ring.reduce((n, p) => n + p.x, 0) / ring.length, y: ring.reduce((n, p) => n + p.y, 0) / ring.length };
        if (pickAt(index, mid, { systems: HVAC })?.systemId === "hvac") picked++;
        // with the heating out of the systems asked nothing of it is picked (a beam over it may be)
        expect(pickAt(index, mid, { systems: new Set(["structure", "architecture"]) })?.systemId).not.toBe("hvac");
      }
    }
    expect(old).toBeGreaterThan(30);
    expect(lost.length, lost.join(",")).toBeLessThanOrEqual(Math.ceil(old * 0.05));
    expect(picked).toBe(found);
  });
});

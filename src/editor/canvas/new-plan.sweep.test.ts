import { describe, expect, it } from "vitest";
import { realHouses } from "@hearth/compiler/testing";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import { planOfLevel } from "./new-plan";
import { made, newFigures } from "./new-plan.support";

// The plan states the size of the house, on the real houses of the compiler's test set: the sample house and the same house stacked ten high are in `new-plan.test.ts`, which stays in the everyday tier.
const houses: [string, () => HouseModel][] = ["sample:default", "sample:not-a-square", "bench:b02-family", "bench:b11-farmhouse"].map((label): [string, () => HouseModel] => [label, () => realHouses().find((h) => h.label === label)!.old]);

describe("the plan states the size of the house, on real houses", () => {
  for (const [name, make] of houses) {
    it(`${name}: on every storey the overall size on the plan's strings and in the solid it cuts are one`, async () => {
      const house = make();
      const c = await made(house);
      let storeys = 0;
      for (const level of sortedLevels(house)) {
        const plan = planOfLevel(c, level.id);
        if (!plan || !plan.drawing.prims.some((p) => p.layer === "cut")) continue;
        storeys++;
        const now = newFigures(plan.drawing);
        // the new plan states the size of what it cuts, in both directions
        expect(now.figures, `${level.id}: new strings carry the width ${now.width}`).toContain(now.width);
        expect(now.figures, `${level.id}: new strings carry the depth ${now.depth}`).toContain(now.depth);
      }
      expect(storeys).toBeGreaterThan(0);
    }, 60_000);
  }
});

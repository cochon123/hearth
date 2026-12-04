import { describe, expect, it } from "vitest";
import type { QuantityLine } from "@/core/quantities";
import { defaultUnitCost, formatMoney, priceBuildSheet, unitCostFor, USD_RATES } from "./aggregate";

const walls: QuantityLine = {
  id: "arch.qty.walls.ext.area",
  systemId: "architecture",
  kind: "wall",
  label: "Exterior walls",
  quantity: 10,
  unit: "m²",
  unitCostUsd: 280,
  elementIds: ["w1"],
};

const doors: QuantityLine = {
  id: "arch.qty.doors.single",
  systemId: "architecture",
  kind: "door",
  label: "Interior door",
  quantity: 2,
  unit: "ea",
  unitCostUsd: 650,
  elementIds: ["d1", "d2"],
};

const beams: QuantityLine = {
  id: "struct.qty.beams",
  systemId: "structure",
  kind: "beam",
  label: "Beams",
  quantity: 4,
  unit: "m",
  elementIds: ["b1"],
};

describe("build sheet aggregation", () => {
  it("uses catalogue unit costs and applies a 10% contingency", () => {
    const roll = priceBuildSheet([walls, doors], {}, 10);
    expect(defaultUnitCost(walls)).toBe(280);
    expect(roll.subtotal).toBe(10 * 280 + 2 * 650);
    expect(roll.contingency).toBe(roll.subtotal * 0.1);
    expect(roll.grandTotal).toBe(roll.subtotal + roll.contingency);
  });

  it("applies unit-cost overrides keyed by line id", () => {
    const roll = priceBuildSheet([walls, doors], { "arch.qty.walls.ext.area": 100 }, 0);
    expect(unitCostFor(walls, { "arch.qty.walls.ext.area": 100 })).toBe(100);
    expect(roll.priced[0]?.overridden).toBe(true);
    expect(roll.subtotal).toBe(10 * 100 + 2 * 650);
    expect(roll.contingency).toBe(0);
    expect(roll.grandTotal).toBe(roll.subtotal);
  });

  it("groups by system and category", () => {
    const roll = priceBuildSheet([walls, beams], {}, 10);
    expect(roll.systems.map((s) => s.systemId)).toEqual(["architecture", "structure"]);
    expect(roll.systems[0]?.categories[0]?.kind).toBe("wall");
    const expected = 10 * 280 + 4 * 85;
    expect(roll.subtotal).toBe(expected);
    expect(roll.grandTotal).toBe(Math.round((expected + expected * 0.1) * 100) / 100);
  });

  it("prices each line at its own catalogue price, never a generic fallback", () => {
    const fridge: QuantityLine = {
      id: "furn.qty.refrigerator",
      systemId: "furnishings",
      kind: "furnishings.object",
      label: "Refrigerator",
      quantity: 1,
      unit: "ea",
      unitCostUsd: 1200,
      elementIds: ["f1"],
    };
    expect(priceBuildSheet([fridge], {}, 0).subtotal).toBe(1200);
  });

  it("lists reference lines without adding them to the total", () => {
    const loadBearing: QuantityLine = {
      id: "struct.qty.lb-walls",
      systemId: "structure",
      kind: "wall",
      label: "Load-bearing walls",
      quantity: 40,
      unit: "m",
      priced: false,
      elementIds: ["w1"],
    };
    const roll = priceBuildSheet([walls, loadBearing], { "struct.qty.lb-walls": 500 }, 0);
    expect(roll.subtotal).toBe(2800);
    const ref = roll.priced.find((p) => p.line.id === "struct.qty.lb-walls");
    expect(ref?.reference).toBe(true);
    expect(ref?.total).toBe(0);
    expect(ref?.overridden).toBe(false);
  });

  it("returns zeros for an empty quantity list", () => {
    const roll = priceBuildSheet([], { "arch.qty.doors": 999 }, 10);
    expect(roll.grandTotal).toBe(0);
    expect(roll.systems).toHaveLength(0);
  });
});

describe("build sheet money", () => {
  const materialEstimate: QuantityLine = {
    id: "plumb.qty.cost",
    systemId: "plumbing",
    kind: "cost",
    label: "Plumbing material (est.)",
    quantity: 1200,
    unit: "USD",
    elementIds: [],
  };

  it("counts a system's own material estimate once, not per dollar", () => {
    expect(priceBuildSheet([materialEstimate], {}, 0).subtotal).toBe(1200);
  });

  it("prices in the house's currency", () => {
    const roll = priceBuildSheet([walls], {}, 0, { currency: "eur" });
    expect(roll.currency).toBe("EUR");
    expect(roll.subtotal).toBe(10 * Math.round(280 * USD_RATES.EUR! * 100) / 100);
    expect(formatMoney(roll.subtotal, roll.currency)).toContain("€");
  });

  it("keeps overrides as typed and unknown money in US dollars", () => {
    expect(priceBuildSheet([walls], { "arch.qty.walls.ext.area": 100 }, 0, { currency: "EUR" }).subtotal).toBe(1000);
    expect(priceBuildSheet([walls], {}, 0, { currency: "XYZ" }).currency).toBe("USD");
  });
});

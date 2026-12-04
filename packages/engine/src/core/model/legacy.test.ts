import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { parseHouseModel } from "./schema";

describe("opening older houses", () => {
  it("reads a room kind Hearth no longer has as the nearest current one", () => {
    const house = createEmptyHouse() as unknown as { levels: { id: string }[]; elements: Record<string, unknown> };
    const levelId = house.levels[0]!.id;
    const polygon = [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }];
    house.elements.porch = { id: "porch", kind: "room", systemId: "architecture", levelId, name: "Covered Entry Porch", roomType: "outdoor", polygon };
    house.elements.den = { id: "den", kind: "room", systemId: "architecture", levelId, name: "Den", roomType: "snug", polygon };
    const model = parseHouseModel(JSON.parse(JSON.stringify(house)));
    const porch = model.elements.porch as { roomType: string; tags?: string[] };
    expect(porch.roomType).toBe("other");
    expect(porch.tags).toContain("envelope:open-to-sky");
    expect((model.elements.den as { roomType: string; tags?: string[] }).roomType).toBe("other");
    expect((model.elements.den as { tags?: string[] }).tags).toBeUndefined();
  });
});

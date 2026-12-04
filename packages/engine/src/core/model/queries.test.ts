import { describe, expect, it } from "vitest";
import { modelBounds } from "@/core/model/queries";
import { createEmptyHouse } from "@/core/samples/empty";
import { createSampleHouse } from "@/core/samples/two-storey";
import { reduceCore } from "@/core/commands/reducer";
import type { HouseElement } from "@/core/model/elements";

describe("modelBounds", () => {
  it("includes architecture walls of the sample house", () => {
    const b = modelBounds(createSampleHouse());
    expect(b).not.toBeNull();
    expect(b!.minX).toBe(0);
    expect(b!.minY).toBe(0);
    expect(b!.maxX).toBe(12000);
    expect(b!.maxY).toBe(8500);
  });

  it("can bound a single level", () => {
    const house = createSampleHouse();
    const ground = house.levels[0]!.id;
    const b = modelBounds(house, ground);
    expect(b).not.toBeNull();
    expect(b!.minX).toBe(0);
    expect(b!.maxX).toBe(12000);
  });

  it("includes generic position, points, a/b, and polygon fields", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = empty;
    model = reduceCore(model, {
      type: "element.add",
      payload: {
        element: {
          id: "fix",
          kind: "plumbing.fixture",
          systemId: "plumbing",
          levelId,
          position: { x: -200, y: 50 },
        } as HouseElement,
      },
    });
    model = reduceCore(model, {
      type: "element.add",
      payload: {
        element: {
          id: "run",
          kind: "plumbing.run",
          systemId: "plumbing",
          levelId,
          points: [
            { x: 10, y: 10 },
            { x: 9000, y: 10 },
          ],
        } as HouseElement,
      },
    });
    model = reduceCore(model, {
      type: "element.add",
      payload: {
        element: {
          id: "beam",
          kind: "beam",
          systemId: "structure",
          levelId,
          a: { x: 0, y: 0 },
          b: { x: 100, y: 12000 },
          widthMm: 45,
          depthMm: 200,
          material: "timber",
        } as HouseElement,
      },
    });
    model = reduceCore(model, {
      type: "element.add",
      payload: {
        element: {
          id: "room",
          kind: "room",
          systemId: "architecture",
          levelId,
          name: "R",
          roomType: "other",
          polygon: [
            { x: 0, y: 0 },
            { x: 300, y: 0 },
            { x: 300, y: 400 },
            { x: 0, y: 400 },
          ],
        } as HouseElement,
      },
    });
    const b = modelBounds(model);
    expect(b).toEqual({ minX: -200, minY: 0, maxX: 9000, maxY: 12000 });
  });

  it("ignores circuits with no geometry", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduceCore(empty, {
      type: "element.add",
      payload: {
        element: {
          id: "circ",
          kind: "electrical.circuit",
          systemId: "electrical",
          levelId,
          panelId: "p",
        } as HouseElement,
      },
    });
    expect(modelBounds(model)).toBeNull();
  });
});

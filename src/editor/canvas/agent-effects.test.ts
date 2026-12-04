import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { modelBounds } from "@/core/model/queries";
import { AGENT_HIGHLIGHT_TTL_MS } from "@/editor/store";
import { fitOptionsForCanvas, fitViewport } from "@/editor/canvas/fit-viewport";
import { planAgentDurations } from "@/systems/plan-paint";
import {
  AGENT_EFFECT_CSS,
  cubicOut,
  focusBounds,
  highlightStillActive,
  highlightsToMap,
  lerpViewport,
  nextTombstones,
  pruneTombstones,
  viewportForFocus,
} from "./agent-effects";

describe("agent canvas effects", () => {
  it("records tombstones for removed ids and drops them after the fade", () => {
    const house = createSampleHouse();
    const wall = house.elements.gf_ext_n!;
    const previous = house.elements;
    const current = { ...house.elements };
    delete current.gf_ext_n;
    const now = 1_000_000;
    const next = nextTombstones(previous, current, [], now, 260);
    expect(next).toHaveLength(1);
    expect(next[0]?.id).toBe("gf_ext_n");
    expect(next[0]?.element).toBe(wall);
    expect(pruneTombstones(next, now + 259)).toHaveLength(1);
    expect(pruneTombstones(next, now + 260)).toHaveLength(0);
  });

  it("captures the host wall when a door is removed", () => {
    const house = createSampleHouse();
    const current = { ...house.elements };
    delete current.gf_door_front;
    const tombs = nextTombstones(house.elements, current, [], 50, 260);
    expect(tombs[0]?.id).toBe("gf_door_front");
    expect(tombs[0]?.host?.id).toBe("gf_ext_s");
  });

  it("skips tombstones when fade duration is 0", () => {
    const house = createSampleHouse();
    const current = { ...house.elements };
    delete current.gf_ext_n;
    const next = nextTombstones(house.elements, current, [], Date.now(), 0);
    expect(next).toEqual([]);
  });

  it("keeps attention highlights and expires added ones", () => {
    const now = 5_000;
    expect(
      highlightStillActive({ kind: "attention", atMs: now - 10_000 }, now),
    ).toBe(true);
    expect(highlightStillActive({ kind: "added", atMs: now - 200 }, now)).toBe(true);
    expect(
      highlightStillActive({ kind: "added", atMs: now - AGENT_HIGHLIGHT_TTL_MS.added }, now),
    ).toBe(false);
  });

  it("prefers select over added when mapping highlights", () => {
    const map = highlightsToMap(
      [
        { id: "a", kind: "added", atMs: 10 },
        { id: "a", kind: "select", atMs: 11 },
        { id: "b", kind: "changed", atMs: 10 },
      ],
      20,
    );
    expect(map.get("a")).toBe("select");
    expect(map.get("b")).toBe("changed");
  });

  it("fits focus bounds for ids, a level, and the whole house", () => {
    const house = createSampleHouse();
    const all = focusBounds(house, { all: true });
    const ground = focusBounds(house, { levelId: "lvl_ground" });
    const kitchen = focusBounds(house, { ids: ["gf_room_kitchen"] });
    const missing = focusBounds(house, { ids: ["nope"] });
    expect(all).toEqual(modelBounds(house));
    expect(ground).toEqual(modelBounds(house, "lvl_ground"));
    expect(kitchen).not.toBeNull();
    expect(kitchen!.minX).toBeGreaterThanOrEqual(7200);
    expect(kitchen!.maxX).toBeLessThanOrEqual(11800);
    expect(missing).toEqual(modelBounds(house));
  });

  it("zooms the viewport to the focused ids using fit-viewport", () => {
    const house = createSampleHouse();
    const whole = fitViewport(house, 1100, 800, fitOptionsForCanvas());
    const kitchen = viewportForFocus(
      house,
      1100,
      800,
      { ids: ["gf_room_kitchen"] },
      fitOptionsForCanvas(),
    );
    expect(kitchen.scale).toBeGreaterThan(whole.scale);
    expect(Number.isFinite(kitchen.panX)).toBe(true);
    expect(Number.isFinite(kitchen.panY)).toBe(true);
  });

  it("pans east to include a room that sits off the sample house", () => {
    const house = createSampleHouse();
    const far = {
      ...house,
      elements: {
        ...house.elements,
        gf_room_bedroom_2: {
          ...house.elements.gf_room_kitchen!,
          id: "gf_room_bedroom_2",
          name: "Bedroom 2",
          roomType: "bedroom" as const,
          polygon: [
            { x: 20000, y: 200 },
            { x: 24000, y: 200 },
            { x: 24000, y: 4200 },
            { x: 20000, y: 4200 },
          ],
        },
      },
    };
    const kitchenOnly = viewportForFocus(
      far,
      1100,
      800,
      { ids: ["gf_room_kitchen"] },
      fitOptionsForCanvas(),
    );
    const both = viewportForFocus(
      far,
      1100,
      800,
      { ids: ["gf_room_kitchen", "gf_room_bedroom_2"] },
      fitOptionsForCanvas(),
    );
    const boxed = focusBounds(far, { ids: ["gf_room_kitchen", "gf_room_bedroom_2"] });
    expect(boxed?.maxX).toBeGreaterThanOrEqual(24000);
    expect(both.scale).toBeLessThan(kitchenOnly.scale);
  });

  it("eases the camera with cubic-out and never overshoots", () => {
    expect(cubicOut(0)).toBe(0);
    expect(cubicOut(1)).toBe(1);
    expect(cubicOut(0.5)).toBeLessThan(0.9);
    const from = { panX: 0, panY: 0, scale: 0.02 };
    const to = { panX: 100, panY: 40, scale: 0.08 };
    const mid = lerpViewport(from, to, 0.5);
    expect(mid.panX).toBeGreaterThan(from.panX);
    expect(mid.panX).toBeLessThan(to.panX);
    expect(lerpViewport(from, to, 1)).toEqual(to);
  });

  it("zeros motion durations when the person prefers less motion", () => {
    expect(planAgentDurations(true)).toEqual({ draw: 0, fade: 0, camera: 0, camera3d: 0 });
    expect(planAgentDurations(false).draw).toBe(420);
    expect(planAgentDurations(false).fade).toBe(260);
    expect(planAgentDurations(false).camera).toBe(350);
    expect(AGENT_EFFECT_CSS).toContain("steps(6)");
  });
});

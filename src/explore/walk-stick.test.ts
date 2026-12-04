import { describe, expect, it } from "vitest";
import { LOOK } from "./render/look";
import { inStickZone, readStick, releaseStick, walkStick, type WalkStick } from "./walk-stick";

const tuning = { radiusPx: 50, deadZone: 0.1, runPast: 1.3 };
const fresh = (): WalkStick => ({ ...walkStick });

describe("walk stick", () => {
  it("stands still near the middle", () => {
    const stick = readStick(3, -4, tuning, fresh());
    expect(stick.forward).toBe(0);
    expect(stick.turn).toBe(0);
    expect(stick.knobX).toBe(3);
  });

  it("walks forward when pushed up and keeps the knob inside the ring", () => {
    const stick = readStick(0, -60, tuning, fresh());
    expect(stick.forward).toBe(1);
    expect(stick.turn).toBe(0);
    expect(stick.knobY).toBe(-50);
    expect(stick.run).toBe(false);
  });

  it("turns left when pushed left, and only gently while mostly walking", () => {
    expect(readStick(-50, 0, tuning, fresh()).turn).toBeCloseTo(1);
    expect(readStick(50, 0, tuning, fresh()).turn).toBeCloseTo(-1);
    const drift = readStick(-10, -49, tuning, fresh());
    expect(drift.forward).toBeGreaterThan(0.95);
    expect(drift.turn).toBeLessThan(0.05);
  });

  it("runs when pulled well past the ring going forward, not backward", () => {
    expect(readStick(0, -70, tuning, fresh()).run).toBe(true);
    expect(readStick(0, 70, tuning, fresh()).run).toBe(false);
  });

  it("lets go back to rest", () => {
    const stick = readStick(0, -70, tuning, fresh());
    stick.held = true;
    releaseStick(stick);
    expect(stick).toMatchObject({ held: false, knobX: 0, knobY: 0, forward: 0, turn: 0, run: false });
  });

  describe("where a thumb lands on it", () => {
    const zone = LOOK.walk.stick.zone;
    // Where the resting stick is drawn: its ring's centre, from the lower right corner.
    const rest = { right: 64, bottom: 94 };

    it("answers in the lower right corner of an upright phone, around the resting stick", () => {
      const [width, height] = [390, 844];
      expect(inStickZone(width - rest.right, height - rest.bottom, width, height, zone)).toBe(true);
      // The ring's far top-left edge, raised by the first-visit line under it.
      expect(inStickZone(width - rest.right - 52, height - rest.bottom - 52 - 60, width, height, zone)).toBe(true);
      // The rest of the right half looks around.
      expect(inStickZone(width - 20, height * 0.5, width, height, zone)).toBe(false);
      expect(inStickZone(width * 0.5, height - 40, width, height, zone)).toBe(false);
    });

    it("leaves a phone on its side room to look around", () => {
      const [width, height] = [844, 390];
      expect(inStickZone(width - rest.right, height - rest.bottom, width, height, zone)).toBe(true);
      expect(inStickZone(width - rest.right - 52, height - rest.bottom - 52 - 40, width, height, zone)).toBe(true);
      expect(inStickZone(width - 20, height * 0.4, width, height, zone)).toBe(false);
      expect(inStickZone(width * 0.6, height - 40, width, height, zone)).toBe(false);
    });

    it("stays the same size in pixels on a tablet", () => {
      const [width, height] = [1024, 1366];
      expect(inStickZone(width - zone.widthPx + 1, height - zone.heightPx + 1, width, height, zone)).toBe(true);
      expect(inStickZone(width - zone.widthPx - 1, height - 40, width, height, zone)).toBe(false);
      expect(inStickZone(width - 40, height - zone.heightPx - 1, width, height, zone)).toBe(false);
    });
  });
});

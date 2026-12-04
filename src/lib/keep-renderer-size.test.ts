import { describe, expect, it } from "vitest";
import { realignRenderer } from "./keep-renderer-size";

function renderer(width: number, height: number) {
  const calls: Array<[number, number, boolean | undefined]> = [];
  return {
    calls,
    getSize(target: { set(x: number, y: number): unknown }) {
      target.set(width, height);
      return target as never;
    },
    setSize(w: number, h: number, style?: boolean) {
      calls.push([w, h, style]);
      width = w;
      height = h;
    },
  };
}

describe("realignRenderer", () => {
  it("leaves a renderer that is at the measured size alone", () => {
    const gl = renderer(815.375, 705);
    expect(realignRenderer(gl, { width: 815.375, height: 705 })).toBe(false);
    expect(gl.calls).toEqual([]);
  });

  it("puts a renderer the composer left at an older size back on the measured one, canvas style included", () => {
    const gl = renderer(865.8125, 705);
    expect(realignRenderer(gl, { width: 815.375, height: 705 })).toBe(true);
    expect(gl.calls).toEqual([[815.375, 705, true]]);
    expect(realignRenderer(gl, { width: 815.375, height: 705 })).toBe(false);
  });

  it("notices a height that is off too", () => {
    const gl = renderer(815.375, 640);
    expect(realignRenderer(gl, { width: 815.375, height: 705 })).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { typicalOrbitStats } from "./bench-metrics";
import { gpuFromContext } from "./gpu-info";

describe("typicalOrbitStats", () => {
  it("returns the median draw-call sample, not the cheapest tick", () => {
    expect(
      typicalOrbitStats([
        { calls: 90, triangles: 1 },
        { calls: 280, triangles: 9 },
        { calls: 400, triangles: 9 },
      ]),
    ).toEqual({ calls: 280, triangles: 9, maxCalls: 400 });
  });

  it("returns null when no frames were measured", () => {
    expect(typicalOrbitStats([])).toBeNull();
  });
});

describe("gpuFromContext", () => {
  it("reads the unmasked renderer from the given GL context", () => {
    const gl = {
      getExtension(name: string) {
        if (name !== "WEBGL_debug_renderer_info") return null;
        return { UNMASKED_RENDERER_WEBGL: 0x9246, UNMASKED_VENDOR_WEBGL: 0x9245 };
      },
      getParameter(pname: number) {
        if (pname === 0x9246) return "NVIDIA GeForce RTX 4070";
        if (pname === 0x9245) return "NVIDIA Corporation";
        return null;
      },
    };
    expect(gpuFromContext(gl as unknown as WebGLRenderingContext)).toEqual({
      renderer: "NVIDIA GeForce RTX 4070",
      vendor: "NVIDIA Corporation",
    });
  });

  it("returns nulls when there is no context", () => {
    expect(gpuFromContext(null)).toEqual({ renderer: null, vendor: null });
  });
});

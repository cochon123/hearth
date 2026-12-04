import { afterEach, expect, it, vi } from "vitest";
import { lookPreview } from "./preview";
import { generateTexture } from "./generators";
import { rememberTexture } from "./session";

afterEach(() => vi.unstubAllGlobals());

// A wall-clock bound: it holds when nothing else is running and fails under load, so it is in the full tier, run alone (docs/test-tiers.md).
it("renders a 96 px picker preview from ready texture bytes in under a second", async () => {
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }), putImageData: vi.fn() }),
    toDataURL: vi.fn(() => "data:image/png;base64,crop"),
  };
  vi.stubGlobal("document", { createElement: () => canvas });
  rememberTexture(generateTexture("paint-matte", 128));
  const start = performance.now();
  expect(await lookPreview("paint-matte", "#529ce0")).toBe("data:image/png;base64,crop");
  const ms = performance.now() - start;
  console.info(`Ready 96px picker preview: ${ms.toFixed(1)}ms`);
  expect(ms).toBeLessThan(1000);
});

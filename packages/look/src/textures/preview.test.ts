import { afterEach, describe, expect, it, vi } from "vitest";
import { lookPreview } from "./preview";
import { generateTexture } from "./generators";
import { rememberTexture } from "./session";

afterEach(() => vi.unstubAllGlobals());
describe("picker previews", () => {
  it("renders a shaded, tinted crop quickly from ready texture bytes and caches it", async () => {
    const put = vi.fn();
    const encode = vi.fn(() => "data:image/png;base64,crop");
    const canvas = {
      width: 0, height: 0,
      getContext: () => ({
        createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
        putImageData: put,
      }),
      toDataURL: encode,
    };
    vi.stubGlobal("document", { createElement: () => canvas });
    rememberTexture(generateTexture("paint-matte", 128));
    expect(await lookPreview("paint-matte", "#529ce0")).toBe("data:image/png;base64,crop");
    expect(canvas.width).toBe(96);
    const bytes = put.mock.calls[0]![0].data as Uint8ClampedArray;
    expect(bytes[0]).toBeLessThan(bytes[1]!); expect(bytes[1]).toBeLessThan(bytes[2]!); expect(bytes[3]).toBe(255);
    await lookPreview("paint-matte", "#529CE0"); expect(encode).toHaveBeenCalledOnce();
    // (how quickly it renders is a timing, asserted in preview.performance.test.ts)
  });

  it("returns null in a headless host or when no drawing context is available", async () => {
    expect(await lookPreview("water")).toBeNull();
    rememberTexture(generateTexture("water",128));
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    expect(await lookPreview("water")).toBeNull();
  });
});

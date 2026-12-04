import { describe, expect, it } from "vitest";
import { bytesOfDataUrl, captureViewPart, shouldCaptureView } from "./explore-view";

const JPEG = `data:image/jpeg;base64,${btoa("x".repeat(30))}`;

describe("shouldCaptureView", () => {
  it("only walks the view into a message while exploring and switched on", () => {
    expect(shouldCaptureView("explore", true)).toBe(true);
    expect(shouldCaptureView("explore", false)).toBe(false);
    expect(shouldCaptureView("three", true)).toBe(false);
    expect(shouldCaptureView("plan", true)).toBe(false);
  });
});

describe("bytesOfDataUrl", () => {
  it("measures the picture behind the base64 text", () => {
    expect(bytesOfDataUrl(JPEG)).toBe(30);
    expect(bytesOfDataUrl(`data:image/jpeg;base64,${btoa("ab")}`)).toBe(2);
    expect(bytesOfDataUrl("not a data url")).toBe(0);
  });
});

describe("captureViewPart", () => {
  it("wraps the picture as an image part named Your view", async () => {
    const part = await captureViewPart(async (edge) => {
      expect(edge).toBe(1024);
      return JPEG;
    });
    expect(part).toEqual({ type: "image", name: "Your view", mime: "image/jpeg", dataUrl: JPEG, bytes: 30 });
  });

  it("sends without it when nothing is drawn", async () => {
    expect(await captureViewPart(async () => null)).toBeNull();
    expect(await captureViewPart(async () => "data:image/png;base64,AAAA")).toBeNull();
  });

  it("does not wait on a slow capture", async () => {
    // (how long it takes not to wait is a timing, asserted in explore-view.performance.test.ts)
    const slow = new Promise<string>((resolve) => setTimeout(() => resolve(JPEG), 400));
    expect(await captureViewPart(() => slow, 30)).toBeNull();
  });

  it("sends without it when the capture throws", async () => {
    expect(
      await captureViewPart(async () => {
        throw new Error("lost context");
      }),
    ).toBeNull();
  });
});

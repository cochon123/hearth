import { expect, it } from "vitest";
import { captureViewPart } from "./explore-view";

const JPEG = `data:image/jpeg;base64,${btoa("x".repeat(30))}`;

// A wall-clock bound: it holds when nothing else is running and fails under load, so it is in the full tier, run alone (docs/test-tiers.md).
it("gives up on a slow capture after its own wait, not after the capture", async () => {
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve(JPEG), 400));
  const started = Date.now();
  expect(await captureViewPart(() => slow, 30)).toBeNull();
  expect(Date.now() - started).toBeLessThan(250);
});

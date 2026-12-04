// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { window.localStorage.clear(); vi.resetModules(); });

it("opens a remembered cinematic picture as beautiful, keeping the rest", async () => {
  window.localStorage.setItem("hearth.explore.prefs.v1", JSON.stringify({ quality: "cinematic", timeOfDay: 9, exposure: 0.5 }));
  vi.resetModules();
  const { useExploreStore } = await import("./store");
  expect(useExploreStore.getState()).toMatchObject({ quality: "beautiful", timeOfDay: 9, exposure: 0.5 });
});

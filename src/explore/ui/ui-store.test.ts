// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

const KEY = "hearth.explore.ui.v1";
const fresh = async () => {
  vi.resetModules();
  return (await import("./ui-store")).useExploreUiStore;
};

afterEach(() => { window.localStorage.clear(); vi.resetModules(); });

it("remembers the map's size apart on a phone and a wider view, between visits", async () => {
  let store = await fresh();
  expect(store.getState().minimapSize).toEqual({ narrow: null, wide: null });
  store.getState().setMinimapSize({ width: 260.4, height: 190 });
  store.getState().setNarrow(true);
  store.getState().setMinimapSize({ width: 220, height: 170 });
  expect(store.getState().minimapSize).toEqual({ wide: { width: 260, height: 190 }, narrow: { width: 220, height: 170 } });
  expect(JSON.parse(window.localStorage.getItem(KEY)!)).toMatchObject({ minimapOpen: true, minimapSize: { wide: { width: 260, height: 190 } } });

  store = await fresh();
  expect(store.getState().minimapSize).toEqual({ wide: { width: 260, height: 190 }, narrow: { width: 220, height: 170 } });
  // Opening and closing the map keeps the size.
  store.getState().setMinimapOpen(false);
  expect(JSON.parse(window.localStorage.getItem(KEY)!).minimapSize.narrow).toEqual({ width: 220, height: 170 });
});

it("ignores a stored size that makes no sense, and keeps the rest", async () => {
  window.localStorage.setItem(KEY, JSON.stringify({ minimapOpen: false, minimapSize: { wide: { width: -3, height: 100 }, narrow: { width: "big", height: 2 } } }));
  let store = await fresh();
  expect(store.getState()).toMatchObject({ minimapOpen: false, minimapSize: { wide: null, narrow: null } });
  window.localStorage.setItem(KEY, JSON.stringify({ minimapOpen: true, minimapSize: 7 }));
  store = await fresh();
  expect(store.getState()).toMatchObject({ minimapOpen: true, minimapSize: { wide: null, narrow: null } });
});

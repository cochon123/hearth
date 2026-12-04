import { describe, expect, it } from "vitest";
import { allowQuietFallback, noteQuietFallback, takeQuietFallbacks } from "./quiet-fallbacks";

describe("quiet fallbacks", () => {
  it("are told once, and forgotten when taken", () => {
    noteQuietFallback("room-reader");
    noteQuietFallback("room-reader");
    noteQuietFallback("model-not-loaded");
    expect(takeQuietFallbacks().sort()).toEqual(["model-not-loaded", "room-reader"]);
    expect(takeQuietFallbacks()).toEqual([]);
  });

  it("are not told of when the test asked for one on purpose, and the asking lasts one test", () => {
    allowQuietFallback("model-not-loaded");
    noteQuietFallback("model-not-loaded");
    noteQuietFallback("ledger-building");
    expect(takeQuietFallbacks()).toEqual(["ledger-building"]);
    noteQuietFallback("model-not-loaded");
    expect(takeQuietFallbacks()).toEqual(["model-not-loaded"]);
  });
});

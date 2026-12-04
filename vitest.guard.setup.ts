/**
 * A test that went through a quiet fallback by accident fails (packages/engine/src/core/quiet-fallbacks.ts says which there are). Without this, a test of the studio that never loaded the model passes with
 * the studio holding an empty house and a notice nobody reads, and a sample house built without the checks has 304 elements where the app's has 339: the test is then about another house than the app's.
 *
 * The engine's own tests are written for the empty slots (`vitest.isolation.mts`), so they are not asked. A test that goes through one on purpose says so: `allowQuietFallback("model-not-loaded")`.
 */
import { afterEach, expect } from "vitest";
import { takeQuietFallbacks } from "./packages/engine/src/core/quiet-fallbacks";

const engine = /[\\/]packages[\\/]engine[\\/]/.test(expect.getState().testPath ?? "");

afterEach(() => {
  const went = takeQuietFallbacks();
  if (engine || went.length === 0) return;
  throw new Error(
    `The test went through a fallback that only happens when part of the program was not loaded: ${went.join(", ")}. ` +
      `Import "@/editor/studio-ready.fixtures" (a test of the studio) or "@hearth/checks" (a test that checks a house) first, or call allowQuietFallback(...) if the test is about the fallback.`,
  );
});

/**
 * The few places where something quietly does less because a part of the program was not loaded: the studio refuses to open a house (the model is not loaded), the room reader answers nothing (the checks
 * package is not loaded, and a sample house is built with 304 elements, not 339), the ledger's ids are not translated, the studio reaches for the house service without a test having said which one (the real one cannot connect in a test). Each is right in a program that has not loaded the part yet, and each says so here.
 * A test ends by asking (`takeQuietFallbacks`, `vitest.guard.setup.ts`): a test that went through one without meaning to fails, instead of passing on a house that was never opened.
 */
export type QuietFallback = "model-not-loaded" | "room-reader" | "ledger-building" | "house-link-default";

const seen = new Set<QuietFallback>();
const allowed = new Set<QuietFallback>();

export function noteQuietFallback(name: QuietFallback): void {
  seen.add(name);
}

/** For a test that goes through a fallback on purpose. */
export function allowQuietFallback(name: QuietFallback): void {
  allowed.add(name);
}

/** What was gone through since the last call and was not allowed; forgets both. */
export function takeQuietFallbacks(): QuietFallback[] {
  const out = [...seen].filter((name) => !allowed.has(name));
  seen.clear();
  allowed.clear();
  return out;
}

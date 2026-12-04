/**
 * The plan check needs the compiler (`@hearth/checks` gives the engine its architecture reader, and the reader reads the compiled building), which is a large part of what the studio
 * weighs and is not needed to draw the first screen. The store loads it after the shell has painted: `ensureChecks()` starts the load, and until it is done `checksLoaded()` is false and
 * the store holds its findings back instead of computing them from nothing.
 */
let loaded = false;
let loading: Promise<void> | undefined;

export const checksLoaded = (): boolean => loaded;

/** Called by `./checks` itself once the reader is in place, so that anything that imports it directly (the tests, the analysis worker) is counted as loaded too. */
export function markChecksLoaded(): void {
  loaded = true;
}

export function ensureChecks(): Promise<void> {
  return (loading ??= import("./checks").then(() => undefined));
}

/**
 * Every test of the studio's screens waits on the screen for something to appear (`findBy…`, `waitFor`). The wait ends the moment the thing is there, so a long limit costs a passing test nothing; the
 * default, one second, is a failing test on a machine with three runs on it at once (hearth-heavy). The limit is for a test that waits for something that never comes.
 */
import { configure } from "@testing-library/react";
import { afterAll, vi } from "vitest";

configure({ asyncUtilTimeout: 15_000 });

// The studio loads parts of itself a moment after it paints (its checks, for one). A file that ends while one is loading would have it fail against a torn-down environment: an unhandled error that fails the
// run with every test passing. A file ends when what it started has finished loading.
afterAll(async () => {
  await vi.dynamicImportSettled();
});

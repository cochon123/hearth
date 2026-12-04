/**
 * Which test files get a worker of their own.
 *
 * Test files share a worker (`isolate: false` in the `node` project): a file no longer starts from a fresh set of modules, which is where most of a run's time and CPU went (every file loaded the model
 * again). What a file may not share its worker with is a file that depends on which modules are already loaded, or on the state they hold. Four kinds do, and all four are found here by reading the file,
 * not listed by hand, so a new one is isolated without anyone remembering to add it:
 *
 *  - a file that mocks a module (`vi.mock`, `vi.doMock`): the mock only reaches the modules the file loads after it, so a module an earlier file in the worker already loaded stays the real one.
 *  - the engine's own tests (`packages/engine/`): the engine has a slot for the model's history and for the compiler's building, empty until something loads the model (`src/editor/studio-ready.fixtures.ts`),
 *    and the engine's tests are written for the empty slot: a worker that ran one file with the slot filled gives the next engine file a different house.
 *  - a file that picks its own environment (`// @vitest-environment jsdom` on a `.ts` file): the environment's globals (`window`, `document`) stay on the worker for the next file, which a file written for node then meets
 *    (a `window` without `addEventListener` made two files fail in a full run, in the order it happened to pick).
 *  - a file that uses the studio's store (`useEditorStore`, `@/editor/store`): the store is one object for the whole worker, with a check that may still be running, a house, a history and open turns, and a
 *    file that leaves it so (a test that holds a check open and ends) hangs the next file's first `loadModel`.
 *
 * What the shared project is given is the same for every file in it: the checks are loaded (`vitest.node.setup.ts`), so a sample house is the app's 339 elements whatever order the files run in (without them it has 304:
 * the engine's room reader answers nothing, quietly). Where something else would answer quietly when a part was not loaded, it says so (`packages/engine/src/core/quiet-fallbacks.ts`) and a test that went
 * through one fails (`vitest.guard.setup.ts`), so a new such place is found by the guard and is not a thing to remember here.
 *
 * What a test leaves in the globals and in the environment is put back after each test (`unstubGlobals`, `unstubEnvs`, `restoreMocks` in `vitest.config.mts`).
 */
import { globSync, readFileSync } from "node:fs";

const MOCKS = /\bvi\.(?:mock|doMock)\(/;
const STUDIO_STORE = /\buseEditorStore\b|["']@\/editor\/store["']|["']\.\/store["']|studio-ready\.fixtures/;
const OWN_ENVIRONMENT = /@vitest-environment\b/;
const ENGINE = /^packages[\\/]engine[\\/]/;

/** The test files matching `include` (and not `exclude`) that need a worker of their own, as paths from the repository root. */
export function filesThatRunAlone(include: readonly string[], exclude: readonly string[] = []): string[] {
  const left = new Set(globSync([...exclude]));
  return globSync([...include], { exclude: (name) => name.split(/[\\/]/).includes("node_modules") })
    .filter((path) => {
      if (left.has(path)) return false;
      if (ENGINE.test(path)) return true;
      const text = readFileSync(path, "utf8");
      return MOCKS.test(text) || STUDIO_STORE.test(text) || OWN_ENVIRONMENT.test(text);
    })
    .sort();
}

/**
 * Whether the app's 3D view draws the house from the new architecture (the compiler's building, drawn by `packages/scene`) instead of the old renderer in `src/three`.
 * Step 5 of the rebuild (docs/rebuild/PLAN.md).
 *
 * On in development, off in every other build (a production build, and the test runs). Override in development only (the build is checked first, `developmentSetting`): `HEARTH_NEW_EXTERIOR=1|0` where there is a process environment, and the
 * `hearth.newExterior` key (`"1"` or `"0"`) in a browser. Kept free of imports so that asking costs nothing, and with it off, nothing of the new path is loaded.
 */
import { developmentSetting } from "./dev-setting";

export const NEW_EXTERIOR_ENV = "HEARTH_NEW_EXTERIOR";
export const NEW_EXTERIOR_KEY = "hearth.newExterior";

export function newExteriorEnabled(): boolean {
  return developmentSetting(NEW_EXTERIOR_ENV, NEW_EXTERIOR_KEY);
}

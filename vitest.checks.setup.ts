/**
 * The architecture check reads the compiler's building, and the engine only has a slot for it (packages/engine/src/core/building-checks.ts). A package that runs its tests on its own, and checks a
 * house, loads the checks package here so the slot is filled, as the app does.
 */
import "@hearth/checks";

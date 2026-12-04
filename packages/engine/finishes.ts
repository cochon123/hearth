/** Public measured-finishes entry point: where a wall face looks, what is laid on it where nothing is chosen, and the catalogue numbers placement and water checks use. No house loader, renderer, or checks. */
export * from "./src/systems/finishes/finish-core";
export { FINISH_MATERIALS, type FinishMaterial, type FinishPlacement } from "./src/systems/finishes/catalog";
export { BACKSPLASH_REACH_MM, CEILING_WHITE, SHOWER_FACE_REACH_MM, SHOWER_PROTECT_MM, isWetRoom, defaultFloorMaterial } from "./src/systems/finishes/defaults";
export { placementsFor, surfaceWord, type FinishHostKind } from "./src/systems/finishes/hosts";
export { finishesForSurface, partWord } from "./src/systems/finishes/parts";
export { wallLeftNormal, type FinishSurface, type WallSide } from "./src/systems/finishes/types";

import type { SystemDomain } from "@/systems/domain";

/** The build sheet owns no elements: it rolls up every other system's quantities. */
export const buildSheetDomain: SystemDomain<"build-sheet"> = {
  id: "build-sheet",
  label: "Build sheet",
  description: "Quantities rolled up from every system into a priced bill of materials.",
  elementKinds: [],
  validate: () => [],
};

import type { SystemDomain } from "@/systems/domain";
import { structureCommands } from "./commands";
import { describeStructureCommands } from "./describe";
import { buildingFindings } from "@/core/building-checks";

export const structureDomain: SystemDomain<"structure"> = {
  id: "structure",
  label: "Structure",
  description: "Load-bearing walls, beams, and posts.",
  elementKinds: ["beam", "post"],
  // The findings are read off the compiler's building (`@hearth/checks` gives the reader).
  validate: buildingFindings("structure"),
  commands: structureCommands,
  describeCommands: describeStructureCommands,
};

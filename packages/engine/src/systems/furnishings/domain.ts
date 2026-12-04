import type { SystemDomain } from "@/systems/domain";
import "./elements";
import { furnishingsCommands } from "./commands";
import { describeFurnishingsCommands } from "./describe";
import { seedFurnishings } from "./seed";
import { buildingFindings } from "@/core/building-checks";

export const furnishingsDomain: SystemDomain<"furnishings"> = {
  id: "furnishings",
  label: "Furnishings",
  description: "Sofas, beds, tables, cabinets, and the everyday pieces of a home.",
  elementKinds: ["furnishings.object"],
  // The findings are read off the compiler's building (`@hearth/checks` gives the reader).
  validate: buildingFindings("furnishings"),
  commands: furnishingsCommands,
  seed: seedFurnishings,
  describeCommands: describeFurnishingsCommands,
};

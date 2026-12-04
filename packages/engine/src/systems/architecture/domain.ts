import type { SystemDomain } from "@/systems/domain";
import { buildingFindings } from "@/core/building-checks";
import { architectureCommands } from "./commands";
import { describeArchitectureCommands } from "./describe";

export const architectureDomain: SystemDomain<"architecture"> = {
  id: "architecture",
  label: "Architecture",
  description: "Walls, rooms, doors, windows, and the roof outline.",
  elementKinds: ["wall", "door", "window", "room", "roof"],
  // Read off the compiler's building: `@hearth/checks` gives the reader (core/building-checks.ts).
  validate: buildingFindings("architecture"),
  commands: architectureCommands,
  describeCommands: describeArchitectureCommands,
};

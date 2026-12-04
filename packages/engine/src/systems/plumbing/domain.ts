import type { SystemDomain } from "@/systems/domain";
import "./elements";
import { plumbingCommands } from "./commands";
import { describePlumbingCommands } from "./describe";
import { seedPlumbing } from "./seed";
import { buildingFindings } from "@/core/building-checks";

export const plumbingDomain: SystemDomain<"plumbing"> = {
  id: "plumbing",
  label: "Plumbing",
  description: "Fixtures, supply, waste, vents, and soil stacks.",
  elementKinds: ["plumbing.fixture", "plumbing.run", "plumbing.stack"],
  // The findings, the pipes' runs through the shell among them, are read off the compiler's building (`@hearth/checks` gives the reader).
  validate: buildingFindings("plumbing"),
  commands: plumbingCommands,
  seed: seedPlumbing,
  describeCommands: describePlumbingCommands,
};

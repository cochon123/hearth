import type { SystemDomain } from "@/systems/domain";
import "./elements";
import { finishesCommands } from "./commands";
import { describeFinishesCommands } from "./describe";
import { buildingFindings } from "@/core/building-checks";

export const finishesDomain: SystemDomain<"finishes"> = {
  id: "finishes",
  label: "Finishes",
  description: "Floors, walls, ceilings, and the outside of the house.",
  elementKinds: ["finishes.finish"],
  // The findings are read off the compiler's building (`@hearth/checks` gives the reader).
  validate: buildingFindings("finishes"),
  commands: finishesCommands,
  describeCommands: describeFinishesCommands,
};

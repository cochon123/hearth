import type { SystemDomain } from "@/systems/domain";
import "./elements";
import { hvacCommands } from "./commands";
import { describeHvacCommands } from "./describe";
import { seedHvac } from "./seed";
import { buildingFindings } from "@/core/building-checks";

export const hvacDomain: SystemDomain<"hvac"> = {
  id: "hvac",
  label: "HVAC",
  description: "Forced-air ducts, mini-splits, loads, and zoning.",
  elementKinds: [
    "hvac.equipment",
    "hvac.register",
    "hvac.duct",
    "hvac.thermostat",
    "hvac.zone",
  ],
  // The findings, the ducts' runs through the shell among them, are read off the compiler's building (`@hearth/checks` gives the reader).
  validate: buildingFindings("hvac"),
  commands: hvacCommands,
  seed: seedHvac,
  describeCommands: describeHvacCommands,
};

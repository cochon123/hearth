import type { SystemDomain } from "@/systems/domain";
import "./elements";
import { electricalCommands } from "./commands";
import { describeElectricalCommands } from "./describe";
import { seedElectrical } from "./seed";
import { buildingFindings } from "@/core/building-checks";

export const electricalDomain: SystemDomain<"electrical"> = {
  id: "electrical",
  label: "Electrical",
  description: "Power, lighting, life safety, and the panel schedule.",
  elementKinds: ["electrical.panel", "electrical.circuit", "electrical.device", "electrical.wire-run"],
  // The findings, the cables' runs through the shell among them, are read off the compiler's building (`@hearth/checks` gives the reader).
  validate: buildingFindings("electrical"),
  commands: electricalCommands,
  seed: seedElectrical,
  describeCommands: describeElectricalCommands,
};

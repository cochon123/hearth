import type { ElectricalDeviceType } from "@/systems/electrical/elements";

export const electricalUi = {
  deviceType: "receptacle" as ElectricalDeviceType,
  circuitId: null as string | null,
};

export function setElectricalDeviceType(type: ElectricalDeviceType): void {
  electricalUi.deviceType = type;
}

export function setElectricalCircuitId(id: string | null): void {
  electricalUi.circuitId = id;
}

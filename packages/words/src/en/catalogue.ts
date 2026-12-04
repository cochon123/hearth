/**
 * What a service item is called where nobody named it: the plain display labels of the electrical, heating and plumbing catalogues (`catalog.ts` of `packages/engine/src/systems/electrical`, `hvac` and `plumbing`), moved here whole.
 * The keys are the catalogues' own type ids. A fixture with no entry is called by its catalogue entry's label.
 */
import type { ElectricalDeviceType } from "@hearth/engine/src/systems/electrical/elements";
import type { HvacDuctType, HvacEquipmentType, HvacRegisterType } from "@hearth/engine/src/systems/hvac/elements";
import type { FixtureType, RunType } from "@hearth/engine/src/systems/plumbing/types";

interface CatalogueWords {
  readonly electrical: { readonly device: Record<ElectricalDeviceType, string>; readonly panel: string; readonly cable: string };
  readonly hvac: { readonly register: Record<HvacRegisterType, string>; readonly duct: Record<HvacDuctType, string>; readonly equipment: Record<HvacEquipmentType, string>; readonly thermostat: string };
  readonly plumbing: { readonly fixture: Partial<Record<FixtureType, string>>; readonly stack: string; readonly run: Record<RunType, string> };
}

export default {
  electrical: {
    device: {
      "receptacle": "Outlet",
      "gfci-receptacle": "Wet-area outlet",
      "receptacle-20a": "Heavy-duty outlet",
      "usb-receptacle": "Outlet with USB ports",
      "switch": "Light switch",
      "three-way-switch": "Two-way light switch",
      "dimmer": "Dimmer switch",
      "ceiling-light": "Ceiling light",
      "recessed-light": "Recessed light",
      "pendant": "Hanging light",
      "wall-sconce": "Wall light",
      "fan": "Ceiling fan",
      "smoke-detector": "Smoke alarm",
      "co-detector": "Carbon monoxide alarm",
      "doorbell": "Doorbell",
      "thermostat": "Thermostat",
      "exterior-light": "Outdoor light",
      "range-outlet": "Range outlet",
      "dryer-outlet": "Dryer outlet",
      "ev-charger": "Electric car charger",
      "disconnect": "Main shut-off switch",
    },
    panel: "Electrical panel",
    cable: "Cable",
  },
  hvac: {
    register: {
      "supply-floor": "Floor supply vent",
      "supply-ceiling": "Ceiling supply vent",
      "supply-wall": "Wall supply vent",
      "return-wall": "Wall return vent",
      "return-ceiling": "Ceiling return vent",
    },
    duct: {
      "supply-trunk": "Main supply duct",
      "supply-branch": "Supply duct",
      "return": "Return duct",
    },
    equipment: {
      "air-handler": "Air handler",
      "furnace": "Furnace",
      "heat-pump-outdoor": "Outdoor heat pump",
      "mini-split-indoor": "Indoor heat pump unit",
      "mini-split-outdoor": "Outdoor heat pump unit",
      "erv": "Fresh-air ventilator",
      "exhaust-fan": "Exhaust fan",
      "range-hood": "Range hood",
    },
    thermostat: "Thermostat",
  },
  plumbing: {
    fixture: {
      "lavatory": "Bathroom sink",
      "hose-bib": "Outdoor tap",
    },
    stack: "Vertical drain pipe",
    run: {
      "supply-hot": "Hot water pipe",
      "supply-cold": "Cold water pipe",
      "drain": "Drain pipe",
      "vent": "Vent pipe",
    },
  },
} as const satisfies CatalogueWords;

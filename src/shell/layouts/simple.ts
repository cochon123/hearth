import { EVERY_ACTION, type ActionId } from "@/shell/actions";
import type { Layout } from "@/shell/layout";
import { DeliverControl } from "@/shell/parts/DeliverControl";
import { HEARTH_BRAND } from "@/shell/parts/hearth-brand";
import { SharedFrame } from "./frame";

/**
 * What Architect offers and Simple does not: file formats, sending to CAD programs, the layers and the drawing tools (in the command bar and by their letters), changing the house by hand on the
 * plan and in 3D, split view, choosing the AI's model and care, and the house's technical settings.
 */
const LEFT_OUT: readonly ActionId[] = [
  "command.export-json",
  "command.import-json",
  "command.export-svg",
  "command.export-dxf",
  "command.send-freecad",
  "command.send-revit",
  "command.switch-layer",
  "command.system-intents",
  "export.dxf",
  "export.freecad",
  "export.revit",
  "menu.inspect",
  "menu.hide",
  "menu.duplicate",
  "menu.delete",
  "edit.box-select",
  "edit.move",
  "edit.delete",
  "edit.hide",
  "edit.duplicate",
  "tool.keys",
  "view.split",
  "ai.choose-model",
  "ai.switch-at-capacity",
  "settings.model",
  "settings.care",
  "settings.top-care",
  "settings.practice",
  "settings.building",
];

/**
 * Simple: for someone looking at a house and asking for changes in plain words. It sends a house out from the deliver menu, in plain words; looks at it in plan, 3D and the walkthrough; picks a
 * part to ask about it, and changes the house only by asking; and keeps the chat quiet until there is a house to talk about.
 */
export const simpleLayout: Layout = {
  id: "simple",
  Frame: SharedFrame,
  arrangement: {
    viewWords: "always",
    layerStrip: false,
    planTools: false,
    planCheck: "findings-summary",
    inspector: false,
    viewChip: false,
    modelPickers: false,
    xrayOptions: false,
    hiddenPartsIn3d: "low",
  },
  slots: { brand: HEARTH_BRAND, primary: DeliverControl },
  actions: new Set([...EVERY_ACTION].filter((id) => !LEFT_OUT.includes(id))),
  profile: {
    views: ["plan", "three", "explore"],
    controlLabels: "always",
    camera: "bounded",
    ground: "lawn",
    walkLook: "drag",
    planWriting: "plain-when-narrow",
    layers: "what-the-turn-touched",
    timeline: "plain",
    attachView: "always",
    backFromWalk: "three",
    // A blank start waits on its quiet first screen; a sample, an opened or brought-in house, and any saved work open with the conversation.
    // A sample house already has a plan, so it shows at once; a blank start, and a house the person opens again, keep the plan as they last left it.
    showHouseOnStart: ({ projectKind }) => projectKind === "sample",
    revealChatOnStart: ({ hasSavedWork, projectKind }) =>
      hasSavedWork || projectKind === "sample" || projectKind === "opened" || projectKind === "imported",
  },
  tools: null,
};

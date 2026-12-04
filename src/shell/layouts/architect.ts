import { EVERY_ACTION, type ActionId } from "@/shell/actions";
import type { Layout } from "@/shell/layout";
import { DeliverControl } from "@/shell/parts/DeliverControl";
import { HEARTH_BRAND } from "@/shell/parts/hearth-brand";
import { createToolStore } from "@/shell/tool-state";
import { SharedFrame } from "./frame";

/** Simple's plain words for saving and opening a copy; Architect says what the file is. */
const LEFT_OUT: readonly ActionId[] = ["command.save-copy", "command.open-copy"];

/** Architect: the company's working tool. Every layer, the drawing tools, split view, the full plan check, file formats, and the AI's model and care. */
export const architectLayout = {
  id: "architect",
  Frame: SharedFrame,
  arrangement: {
    viewWords: "fold",
    layerStrip: true,
    planTools: true,
    planCheck: "plan-check",
    inspector: true,
    viewChip: true,
    modelPickers: true,
    xrayOptions: true,
    hiddenPartsIn3d: "raised",
  },
  slots: { brand: HEARTH_BRAND, primary: DeliverControl },
  actions: new Set([...EVERY_ACTION].filter((id) => !LEFT_OUT.includes(id))),
  profile: {
    views: ["plan", "three", "split", "explore"],
    controlLabels: "fold",
    camera: "free",
    ground: "grid",
    walkLook: "capture",
    planWriting: "full",
    layers: "chosen",
    timeline: "full",
    attachView: "chosen",
    backFromWalk: "previous",
    // A sample house already has a plan, so it shows at once; a blank start, and a house the person opens again, keep the plan as they last left it.
    showHouseOnStart: ({ projectKind }) => projectKind === "sample",
    revealChatOnStart: () => true,
  },
  tools: createToolStore(),
} satisfies Layout;

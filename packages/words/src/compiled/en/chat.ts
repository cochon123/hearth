// Compiled from src/en/chat.ts by scripts/compile.ts. Do not edit: change the source table and run `pnpm --filter @hearth/words compile`.
import type { CompiledMessage, Leaves } from "../../types";
import type source from "../../en/chat";

const table: Readonly<Record<Leaves<typeof source>, CompiledMessage>> = {
  "composer.message": "Message Hearth",
  "composer.selected": [["count"]," selected"],
  "composer.removeSelection": "Remove selection",
  "composer.viewImage": ["View ",["name"]],
  "composer.remove": ["Remove ",["name"]],
  "composer.adding": "Adding attachment…",
  "composer.attach": "Add an attachment",
  "composer.connecting": "Connecting to your AI…",
  "composer.needsAi": "Hearth needs an AI to draw with you.",
  "composer.rehearsal": "Rehearsal",
  "composer.restoreSaved": "Restore saved",
  "timeline.hidePicture": [["step"],". Hide picture"],
  "timeline.showPictureOnPlan": [["step"],". Show picture and highlight on the plan"],
  "timeline.showPicture": [["step"],". Show picture"],
  "timeline.hideSteps": [["summary"],". Hide steps"],
  "timeline.showSteps": [["summary"],". Show steps"],
};

export default table;

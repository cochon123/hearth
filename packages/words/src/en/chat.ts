/**
 * The conversation's own words: the message box and the timeline's rows. They load with the chat, after the first screen.
 */
export default {
  /** The message box. */
  composer: {
    message: "Message Hearth",
    selected: "{count} selected",
    removeSelection: "Remove selection",
    viewImage: "View {name}",
    remove: "Remove {name}",
    adding: "Adding attachment…",
    attach: "Add an attachment",
    /** Where controls print their words: attaching, and taking a picked part or a file off the message. */
    connecting: "Connecting to your AI…",
    needsAi: "Hearth needs an AI to draw with you.",
    rehearsal: "Rehearsal",
    restoreSaved: "Restore saved",
  },
  /** The conversation's rows. */
  timeline: {
    hidePicture: "{step}. Hide picture",
    showPictureOnPlan: "{step}. Show picture and highlight on the plan",
    showPicture: "{step}. Show picture",
    hideSteps: "{summary}. Hide steps",
    showSteps: "{summary}. Show steps",
  },
} as const;

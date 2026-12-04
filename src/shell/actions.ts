/**
 * What a person can do that one layout offers and another may not (docs/rebuild/step6-layouts.md, 2.1). Every surface that lists actions shows its layout's own: the command bar, the deliver menu,
 * the house menu, the right-click menu on a part, the keys and the shortcut list, and the settings rows. A surface asks `useActions().has(id)`; nothing asks which layout is active.
 *
 * An id names a thing done on one surface, so a layout can offer it there and not elsewhere: Simple shares a Hearth copy from the deliver menu, not from the house menu.
 */
export const ACTIONS = [
  // The command bar. Saving and opening a copy have plain words (`save-copy`, `open-copy`) and file words (`export-json`, `import-json`): a layout offers one of each.
  "command.undo",
  "command.redo",
  "command.fit",
  "command.save-copy",
  "command.export-json",
  "command.open-copy",
  "command.import-json",
  "command.export-svg",
  "command.export-dxf",
  "command.send-freecad",
  "command.send-revit",
  "command.print",
  "command.switch-layer",
  "command.go-to-floor",
  "command.system-intents",
  // The deliver menu.
  "export.hearth",
  "export.svg",
  "export.dxf",
  "export.csv",
  "export.print",
  "export.freecad",
  "export.revit",
  // The right-click menu on a part, on the plan and in 3D.
  "menu.inspect",
  "menu.ask",
  "menu.hide",
  "menu.duplicate",
  "menu.delete",
  // Changing the house by hand, on the plan and in 3D: Shift and a drag from empty plan space to pick what a box holds, dragging what is picked, the Delete key, the H key that hides it, and
  // Mod+D that copies it (with its line in the shortcut list).
  "edit.box-select",
  "edit.move",
  "edit.delete",
  "edit.hide",
  "edit.duplicate",
  // The drawing tools' letters, on the plan.
  "tool.keys",
  // Plan and 3D side by side.
  "view.split",
  // The houses and their conversations beside the conversation (a drawer on a phone), the bar's button and the key that show them.
  "view.library",
  // The AI: choosing its model and care, and switching model when one is at capacity.
  "ai.choose-model",
  "ai.switch-at-capacity",
  // The first screen: choosing Simple or Architect.
  "start.choose-layout",
  // Settings rows.
  "settings.layout",
  "settings.backup",
  "settings.model",
  "settings.care",
  "settings.top-care",
  "settings.practice",
  // The house's technical rows: climate, building rules, and the lot through to the engineer's check and the building approval. The AI sets them from words in any layout.
  "settings.building",
] as const;

export type ActionId = (typeof ACTIONS)[number];

export type Actions = ReadonlySet<ActionId>;

/** Every action there is. */
export const EVERY_ACTION: Actions = new Set(ACTIONS);

export function isActionId(value: string): value is ActionId {
  return (ACTIONS as readonly string[]).includes(value);
}

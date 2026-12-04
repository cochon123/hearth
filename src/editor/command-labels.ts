import { shell } from "@hearth/words";
import type { Command } from "@/core/commands/types";

/**
 * What an edit is called where nothing named it (a tool that commits a command without a label): the words the undo button shows. A person never sees a command's own name, so every command has plain
 * words in the `shell` table, and one that is not listed is "Change the house".
 */
export function plainCommandLabel(commands: readonly Pick<Command, "type">[]): string {
  const first = commands[0]?.type;
  return (first && shell.get(`command.${first}`)) || shell.t("command.other");
}

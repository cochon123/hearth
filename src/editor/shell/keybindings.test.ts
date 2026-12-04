import { describe, expect, it } from "vitest";
import { resolveShellCommand, SHELL_SHORTCUTS, type ShellCommand } from "./keybindings";

const KEY_NAMES: Record<string, string> = { Esc: "Escape", Delete: "Delete" };

/** Settings lists these keys; pressing them must run the command it names. */
describe("shortcut list", () => {
  for (const [command, info] of Object.entries(SHELL_SHORTCUTS) as Array<[ShellCommand, (typeof SHELL_SHORTCUTS)[ShellCommand]]>) {
    it(`${info.title} matches what the keys do`, () => {
      const key = info.keys[info.keys.length - 1]!;
      const event = {
        key: KEY_NAMES[key] ?? key.toLowerCase(),
        metaKey: false,
        ctrlKey: info.keys.includes("mod"),
        shiftKey: info.keys.includes("Shift"),
        altKey: info.keys.includes("Alt"),
      };
      const resolved = resolveShellCommand(event, {
        typing: false,
        composerFocused: command === "turn.stop",
        canvasFocused: command.startsWith("view."),
        turnRunning: command === "turn.stop",
        platform: "Linux",
      });
      expect(resolved).toBe(command);
    });
  }
});

describe("Escape", () => {
  const idle = { typing: false, composerFocused: false, canvasFocused: false, turnRunning: false, platform: "Linux" };
  const esc = { key: "Escape", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

  it("clears the studio when nothing is open", () => {
    expect(resolveShellCommand(esc, idle)).toBe("escape.clear");
  });

  it("belongs to an open menu or dialog, so it can close itself", () => {
    expect(resolveShellCommand(esc, { ...idle, overlayOpen: true })).toBeNull();
  });
});

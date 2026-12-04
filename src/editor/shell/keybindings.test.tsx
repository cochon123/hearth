import { describe, expect, it } from "vitest";
import { resolveShellCommand, type KeybindingContext, type ShortcutEventLike } from "./keybindings";

function event(overrides: Partial<ShortcutEventLike> = {}): ShortcutEventLike {
  return {
    key: "b",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  };
}

const idle: KeybindingContext = {
  typing: false,
  composerFocused: false,
  canvasFocused: false,
  turnRunning: false,
  platform: "MacIntel",
};

describe("shell keybindings", () => {
  it.each([
    {
      name: "mod+b sidebar",
      event: event({ key: "b", metaKey: true }),
      context: idle,
      command: "sidebar.toggle",
    },
    {
      name: "mod+alt+b plan",
      event: event({ key: "b", metaKey: true, altKey: true }),
      context: idle,
      command: "canvas.toggle",
    },
    {
      name: "mod+shift+c expand",
      event: event({ key: "c", metaKey: true, shiftKey: true }),
      context: idle,
      command: "canvas.expand",
    },
    {
      name: "mod+n new conversation",
      event: event({ key: "n", metaKey: true }),
      context: idle,
      command: "thread.new",
    },
    {
      name: "mod+shift+m model",
      event: event({ key: "m", metaKey: true, shiftKey: true }),
      context: idle,
      command: "model.toggle",
    },
    {
      name: "mod+shift+e effort",
      event: event({ key: "e", metaKey: true, shiftKey: true }),
      context: idle,
      command: "effort.toggle",
    },
    {
      name: "mod+k search",
      event: event({ key: "k", metaKey: true }),
      context: idle,
      command: "palette.toggle",
    },
    {
      name: "ctrl+b sidebar on linux",
      event: event({ key: "b", ctrlKey: true }),
      context: { ...idle, platform: "Linux x86_64" },
      command: "sidebar.toggle",
    },
    {
      name: "Esc stops a running turn in the composer",
      event: event({ key: "Escape" }),
      context: { ...idle, composerFocused: true, turnRunning: true },
      command: "turn.stop",
    },
    {
      name: "Esc clears when the turn is idle",
      event: event({ key: "Escape" }),
      context: { ...idle, composerFocused: true, turnRunning: false },
      command: "escape.clear",
    },
    {
      name: "1 plan when the plan is focused",
      event: event({ key: "1" }),
      context: { ...idle, canvasFocused: true },
      command: "view.plan",
    },
    {
      name: "2 three-d when the plan is focused",
      event: event({ key: "2" }),
      context: { ...idle, canvasFocused: true },
      command: "view.three",
    },
    {
      name: "3 split when the plan is focused",
      event: event({ key: "3" }),
      context: { ...idle, canvasFocused: true },
      command: "view.split",
    },
    {
      name: "0 fit when the plan is focused",
      event: event({ key: "0" }),
      context: { ...idle, canvasFocused: true },
      command: "view.fit",
    },
    {
      name: "Shift+F fit when the plan is focused",
      event: event({ key: "f", shiftKey: true }),
      context: { ...idle, canvasFocused: true },
      command: "view.fit",
    },
    {
      name: "mod+z undo",
      event: event({ key: "z", metaKey: true }),
      context: idle,
      command: "history.undo",
    },
    {
      name: "mod+shift+z redo",
      event: event({ key: "z", metaKey: true, shiftKey: true }),
      context: idle,
      command: "history.redo",
    },
  ])("$name", ({ event: ev, context, command }) => {
    expect(resolveShellCommand(ev, context)).toBe(command);
  });

  it("does not switch views from the composer", () => {
    expect(
      resolveShellCommand(event({ key: "1" }), {
        ...idle,
        typing: true,
        composerFocused: true,
      }),
    ).toBeNull();
  });

  it("still toggles the sidebar while typing", () => {
    expect(
      resolveShellCommand(event({ key: "b", metaKey: true }), {
        ...idle,
        typing: true,
        composerFocused: true,
      }),
    ).toBe("sidebar.toggle");
  });

  it("does not treat 1 as a view change without plan focus", () => {
    expect(resolveShellCommand(event({ key: "1" }), idle)).toBeNull();
  });
});

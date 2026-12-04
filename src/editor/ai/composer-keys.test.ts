import { describe, expect, it } from "vitest";
import { composerEnterAction, composerShortcutAction, isComposerComposing } from "./composer-keys";

describe("composer enter", () => {
  it("sends on Enter", () => {
    expect(composerEnterAction({ key: "Enter", shiftKey: false })).toBe("send");
  });

  it("inserts a newline on Shift+Enter", () => {
    expect(composerEnterAction({ key: "Enter", shiftKey: true })).toBe("newline");
  });

  it("ignores IME composition", () => {
    expect(composerEnterAction({ key: "Enter", shiftKey: false, isComposing: true })).toBe("ignore");
    expect(composerEnterAction({ key: "Enter", shiftKey: false, keyCode: 229 })).toBe("ignore");
    expect(
      composerEnterAction({
        key: "Enter",
        shiftKey: false,
        nativeEvent: { isComposing: true },
      }),
    ).toBe("ignore");
    expect(
      composerEnterAction({
        key: "Enter",
        shiftKey: false,
        nativeEvent: { keyCode: 229 },
      }),
    ).toBe("ignore");
  });

  it("ignores other keys", () => {
    expect(composerEnterAction({ key: "a", shiftKey: false })).toBe("ignore");
    expect(composerEnterAction({ key: "Tab", shiftKey: false })).toBe("ignore");
  });
});

describe("composer shortcuts", () => {
  it("opens the model picker with mod+shift+m", () => {
    expect(composerShortcutAction({ key: "m", shiftKey: true, metaKey: true })).toBe("model");
    expect(composerShortcutAction({ key: "M", shiftKey: true, ctrlKey: true })).toBe("model");
  });

  it("opens the effort picker with mod+shift+e", () => {
    expect(composerShortcutAction({ key: "e", shiftKey: true, metaKey: true })).toBe("effort");
  });

  it("stashes with mod+s", () => {
    expect(composerShortcutAction({ key: "s", shiftKey: false, metaKey: true })).toBe("stash");
    expect(composerShortcutAction({ key: "s", shiftKey: true, metaKey: true })).toBe(null);
  });

  it("walks history on ArrowUp when empty", () => {
    expect(composerShortcutAction({ key: "ArrowUp", shiftKey: false, isEmpty: true })).toBe(
      "history-back",
    );
    expect(composerShortcutAction({ key: "ArrowUp", shiftKey: false, isEmpty: false })).toBe(null);
    expect(
      composerShortcutAction({ key: "ArrowDown", shiftKey: false, browsingHistory: true }),
    ).toBe("history-forward");
  });

  it("ignores shortcuts during IME", () => {
    expect(
      composerShortcutAction({ key: "m", shiftKey: true, metaKey: true, isComposing: true }),
    ).toBe(null);
    expect(isComposerComposing({ isComposing: true })).toBe(true);
  });
});

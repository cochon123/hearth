import { describe, expect, it } from "vitest";
import { parseExperiencePrefs } from "./preferences";
import { nextTheme } from "./theme";

describe("experience preferences", () => {
  it("falls back to system beginner prefs", () => {
    expect(parseExperiencePrefs(null)).toEqual({
      v: 1,
      mode: "beginner",
      theme: "system",
      onboardingComplete: false,
      chatRevealed: false,
      recents: [],
    });
  });

  it("keeps a known architect dark profile", () => {
    const parsed = parseExperiencePrefs({
      mode: "architect",
      theme: "dark",
      onboardingComplete: true,
      projectName: "Lodge",
      projectPath: "/tmp/lodge",
      projectKind: "opened",
      chatRevealed: true,
    });
    expect(parsed.mode).toBe("architect");
    expect(parsed.theme).toBe("dark");
    expect(parsed.projectName).toBe("Lodge");
    expect(parsed.projectKind).toBe("opened");
    expect(parsed.chatRevealed).toBe(true);
    expect(parsed.recents).toEqual([]);
  });

  it("keeps a recents list of houses", () => {
    const parsed = parseExperiencePrefs({
      recents: [
        { name: "Cabin", path: "/tmp/cabin", kind: "opened", houseId: "h1" },
        { name: "Shop", path: null, kind: "scratch" },
      ],
    });
    expect(parsed.recents).toEqual([
      { name: "Cabin", path: "/tmp/cabin", kind: "opened", houseId: "h1" },
      { name: "Shop", path: null, kind: "scratch" },
    ]);
  });

  it("ignores unknown mode and theme values", () => {
    const parsed = parseExperiencePrefs({ mode: "wizard", theme: "solarized" });
    expect(parsed.mode).toBe("beginner");
    expect(parsed.theme).toBe("system");
  });

  it("toggles theme", () => {
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("light");
  });
});

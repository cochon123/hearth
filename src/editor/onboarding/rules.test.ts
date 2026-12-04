import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPERIENCE_MODE,
  onboardingSteps,
  projectNameError,
  sanitizeProjectName,
} from "./rules";
import { layoutFor } from "@/shell/layouts";

describe("onboarding mode rules", () => {
  it("starts everyone in Simple, signed in or not", () => {
    expect(DEFAULT_EXPERIENCE_MODE).toBe("beginner");
  });

  it("skips project creation when returning saved work", () => {
    expect(onboardingSteps({ hasSavedWork: true, aiSupplied: false })).toEqual(["experience", "codex"]);
    expect(onboardingSteps({ hasSavedWork: false, aiSupplied: false })).toEqual(["experience", "codex", "project"]);
  });

  it("asks for no sign-in where the AI comes with the place", () => {
    expect(onboardingSteps({ hasSavedWork: false, aiSupplied: true })).toEqual(["experience", "project"]);
    expect(onboardingSteps({ hasSavedWork: true, aiSupplied: true })).toEqual(["experience"]);
  });

  it("reveals the canvas for returning work, sample, and architect", () => {
    const reveal = (mode: "beginner" | "architect", start: Parameters<ReturnType<typeof layoutFor>["profile"]["revealChatOnStart"]>[0]) => layoutFor(mode).profile.revealChatOnStart(start);
    expect(reveal("architect", { hasSavedWork: false })).toBe(true);
    expect(reveal("beginner", { hasSavedWork: true })).toBe(true);
    expect(reveal("beginner", { hasSavedWork: false, projectKind: "sample" })).toBe(true);
    expect(reveal("beginner", { hasSavedWork: false, projectKind: "scratch" })).toBe(false);
  });

  it("sanitizes project names", () => {
    expect(sanitizeProjectName("  Cabin  ")).toBe("Cabin");
    expect(sanitizeProjectName("   ")).toBe("Untitled house");
    expect(projectNameError("")).toBe("Give the house a name.");
    expect(projectNameError("Lodge")).toBeNull();
  });

});

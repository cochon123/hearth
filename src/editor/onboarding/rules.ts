import type { ExperienceMode } from "@/editor/experience/types";

export type OnboardingStep = "experience" | "codex" | "project";

/**
 * Everyone starts in Simple. Being signed in to an AI says nothing about how
 * much someone knows about houses; Architect is one click away.
 */
export const DEFAULT_EXPERIENCE_MODE: ExperienceMode = "beginner";

/**
 * Returning saved work never goes through project creation. The AI step is there only where the Platform needs someone to sign in: where the AI comes with the place, there is none. The choice
 * of Simple or Architect is there only where the layout offers it (`chooseLayout`): a company's page has one layout, and with its plan already open nothing is left to ask.
 */
export function onboardingSteps(input: { hasSavedWork: boolean; aiSupplied: boolean; chooseLayout?: boolean }): OnboardingStep[] {
  const choose: OnboardingStep[] = input.chooseLayout === false ? [] : ["experience"];
  const ai: OnboardingStep[] = input.aiSupplied ? [] : ["codex"];
  if (input.hasSavedWork) return [...choose, ...ai];
  return [...choose, ...ai, "project"];
}

export function sanitizeProjectName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  return name.length > 0 ? name.slice(0, 80) : "Untitled house";
}

export function projectNameError(raw: string): string | null {
  if (raw.trim().length === 0) return "Give the house a name.";
  return null;
}

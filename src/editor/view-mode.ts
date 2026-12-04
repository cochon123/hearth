import { shell } from "@hearth/words";

export type ViewMode = "plan" | "three" | "split" | "explore";

export const VIEW_MODES: readonly ViewMode[] = ["plan", "three", "split", "explore"];

/** Each view's name, from the `shell` table in the language spoken when it is read. */
export const VIEW_MODE_LABEL: Readonly<Record<ViewMode, string>> = {
  get plan() {
    return shell.t("view.plan");
  },
  get three() {
    return shell.t("view.three");
  },
  get split() {
    return shell.t("view.split");
  },
  get explore() {
    return shell.t("view.explore");
  },
};

export function isViewMode(value: unknown): value is ViewMode {
  return typeof value === "string" && (VIEW_MODES as readonly string[]).includes(value);
}

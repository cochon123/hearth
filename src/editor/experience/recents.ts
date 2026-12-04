import type { ExperienceProject, ProjectKind } from "./types";

const MAX_RECENT_HOUSES = 20;

export function experienceProjectId(
  project: Pick<ExperienceProject, "path" | "houseId" | "name">,
): string {
  // Identity is the house/library id. Path is legacy (pre-library folders) and
  // only used when no id exists.
  return project.houseId || project.path || project.name;
}

/**
 * Single canonical project key used by the experience store, the panel store,
 * thread stamps, and perf tooling.
 *
 * Previously `panel-store.ts` resolved `path || name || houseId` while this
 * module resolved `path || houseId || name`, so the same house had two
 * different ids and thread->project switches silently missed.
 */
export function resolveProjectId(input: {
  projectPath?: string | null;
  projectName?: string | null;
  houseId?: string | null;
}): string {
  return input.houseId || input.projectPath || input.projectName || "scratch";
}

export function sameExperienceProject(
  a: Pick<ExperienceProject, "path" | "houseId" | "name">,
  b: Pick<ExperienceProject, "path" | "houseId" | "name">,
): boolean {
  if (a.houseId && b.houseId) return a.houseId === b.houseId;
  if (a.path && b.path && !a.houseId && !b.houseId) return a.path === b.path;
  return experienceProjectId(a) === experienceProjectId(b);
}

export function upsertRecentHouse(
  recents: ExperienceProject[],
  project: ExperienceProject | null | undefined,
  limit = MAX_RECENT_HOUSES,
): ExperienceProject[] {
  if (!project?.name.trim()) return recents.slice(0, limit);
  const next = [
    project,
    ...recents.filter((row) => !sameExperienceProject(row, project)),
  ];
  return next.slice(0, limit);
}

export function parseRecentHouses(raw: unknown): ExperienceProject[] {
  if (!Array.isArray(raw)) return [];
  const recents: ExperienceProject[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.name !== "string" || !o.name.trim()) continue;
    const kind: ProjectKind =
      o.kind === "scratch" || o.kind === "sample" || o.kind === "opened" || o.kind === "imported"
        ? o.kind
        : "opened";
    recents.push({
      name: o.name.trim(),
      path: typeof o.path === "string" && o.path.trim() ? o.path : null,
      kind,
      houseId: typeof o.houseId === "string" && o.houseId.trim() ? o.houseId : undefined,
    });
  }
  return recents.slice(0, MAX_RECENT_HOUSES);
}

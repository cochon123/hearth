import fs from "node:fs";
import path from "node:path";
import type { RecentProjectRef } from "@/desktop/bridge";

const RECENT_PROJECT_FILE = "native-project.json";
const MAX_RECENT_PROJECTS = 20;

interface RecentProjectsState {
  recents: RecentProjectRef[];
  activePath: string | null;
}

function recentProjectFilePath(userDataDir: string): string {
  return path.join(userDataDir, RECENT_PROJECT_FILE);
}

/** Accept only an absolute path written by the native session — never renderer input. */
function parseAbsolutePath(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  if (value.includes("\0")) return null;
  if (!path.isAbsolute(value)) return null;
  const resolved = path.resolve(value);
  if (!path.isAbsolute(resolved)) return null;
  return resolved;
}

function parseRecentRef(raw: unknown): RecentProjectRef | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { name?: unknown; path?: unknown };
  const projectPath = parseAbsolutePath(o.path);
  if (!projectPath) return null;
  const name =
    typeof o.name === "string" && o.name.trim() ? o.name.trim() : path.basename(projectPath);
  return { name, path: projectPath };
}

export function parseRecentProjectsState(raw: unknown): RecentProjectsState {
  if (!raw || typeof raw !== "object") return { recents: [], activePath: null };
  const o = raw as { recents?: unknown; path?: unknown; activePath?: unknown };
  const recents: RecentProjectRef[] = [];
  if (Array.isArray(o.recents)) {
    for (const entry of o.recents) {
      const ref = parseRecentRef(entry);
      if (ref && !recents.some((row) => row.path === ref.path)) recents.push(ref);
    }
  }
  const activePath = parseAbsolutePath(o.activePath) ?? parseAbsolutePath(o.path);
  if (activePath && !recents.some((row) => row.path === activePath)) {
    recents.unshift({ name: path.basename(activePath), path: activePath });
  }
  const hasActiveField = raw && typeof raw === "object" && ("activePath" in raw || "path" in raw);
  return {
    recents: recents.slice(0, MAX_RECENT_PROJECTS),
    activePath:
      activePath && recents.some((row) => row.path === activePath)
        ? activePath
        : hasActiveField
          ? null
          : recents[0]?.path ?? null,
  };
}

export function rememberRecentProject(
  state: RecentProjectsState,
  project: RecentProjectRef | null,
): RecentProjectsState {
  if (!project) return { recents: state.recents, activePath: state.activePath };
  const resolved = parseAbsolutePath(project.path);
  if (!resolved) return state;
  const next: RecentProjectRef = {
    name: project.name.trim() || path.basename(resolved),
    path: resolved,
  };
  return {
    recents: [next, ...state.recents.filter((row) => row.path !== resolved)].slice(
      0,
      MAX_RECENT_PROJECTS,
    ),
    activePath: resolved,
  };
}

export function writeRecentProjects(userDataDir: string, state: RecentProjectsState): void {
  const file = recentProjectFilePath(userDataDir);
  try {
    if (state.recents.length === 0 && !state.activePath) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.writeFileSync(
      file,
      `${JSON.stringify({ v: 1, recents: state.recents, activePath: state.activePath }, null, 2)}\n`,
      { mode: 0o600 },
    );
  } catch {
    /* best-effort */
  }
}

export function readRecentProjects(userDataDir: string): RecentProjectsState {
  try {
    const raw = fs.readFileSync(recentProjectFilePath(userDataDir), "utf8");
    return parseRecentProjectsState(JSON.parse(raw));
  } catch {
    return { recents: [], activePath: null };
  }
}

export function writeRecentProjectPath(userDataDir: string, projectPath: string | null): void {
  if (!projectPath) {
    const current = readRecentProjects(userDataDir);
    writeRecentProjects(userDataDir, { recents: current.recents, activePath: null });
    return;
  }
  const resolved = parseAbsolutePath(projectPath);
  if (!resolved) return;
  const current = readRecentProjects(userDataDir);
  const existing = current.recents.find((row) => row.path === resolved);
  writeRecentProjects(
    userDataDir,
    rememberRecentProject(current, {
      name: existing?.name || path.basename(resolved),
      path: resolved,
    }),
  );
}

export function readRecentProjectPath(userDataDir: string): string | null {
  return readRecentProjects(userDataDir).activePath;
}

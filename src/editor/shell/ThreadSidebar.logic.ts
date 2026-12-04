import type { ShellProject, ShellThread } from "./types";

export function searchSidebarConversations(
  threads: readonly ShellThread[],
  query: string,
): ShellThread[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...threads];
  return threads.filter(
    (thread) =>
      thread.title.toLowerCase().includes(q) || thread.projectName.toLowerCase().includes(q),
  );
}

export function emptyConversationCopy(input: {
  searching: boolean;
  visibleCount: number;
  totalCount: number;
}): string {
  if (input.visibleCount > 0) return "";
  if (input.searching) return "No matches";
  if (input.totalCount === 0) return "No conversations yet";
  return "No matches";
}

export interface ConversationGroup {
  projectId: string;
  projectName: string;
  threads: ShellThread[];
}

/**
 * The conversations of each house together: the house with the newest conversation first, and each house's own
 * conversations newest first. The list reads in this order, and so does the keyboard. Houses with no conversation yet
 * come after, in the order given, so every house can be opened from the list.
 */
export function groupConversationsByHouse(
  threads: readonly ShellThread[],
  houses: readonly ShellProject[] = [],
): ConversationGroup[] {
  const byHouse = new Map<string, ConversationGroup>();
  for (const thread of threads) {
    const group = byHouse.get(thread.projectId);
    if (group) group.threads.push(thread);
    else byHouse.set(thread.projectId, { projectId: thread.projectId, projectName: thread.projectName, threads: [thread] });
  }
  const groups = [...byHouse.values()];
  for (const group of groups) group.threads.sort((a, b) => b.updatedAt - a.updatedAt);
  groups.sort((a, b) => b.threads[0]!.updatedAt - a.threads[0]!.updatedAt);
  for (const house of houses) {
    if (!byHouse.has(house.id)) groups.push({ projectId: house.id, projectName: house.name, threads: [] });
  }
  return groups;
}

/** The houses a search finds by name, so a house with no conversation yet can still be found. */
export function searchSidebarHouses(houses: readonly ShellProject[], query: string): ShellProject[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...houses];
  return houses.filter((house) => house.name.toLowerCase().includes(q));
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago, in one short style for every row: "now", "5m", "3h", "4d", "3w", "2mo", "1y". A date next to
 * "4d" made the column mix two ways of reading time.
 */
export function compactAge(atMs: number, now = Date.now()): string {
  const delta = Math.max(0, now - atMs);
  if (delta < MINUTE) return "now";
  if (delta < HOUR) return `${Math.floor(delta / MINUTE)}m`;
  if (delta < DAY) return `${Math.floor(delta / HOUR)}h`;
  const days = Math.floor(delta / DAY);
  if (days < 7) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}


/** Prefixed, URL-safe identifiers. Stable for sample data; random at runtime. */

// An id made at random is not the same on the second go. A turn that works on a branch of the house is begun again from its own commands (a reload, a repair), and a wall the AI added without naming it
// must come back with the id its window was put on: `recordIds` says which ids a piece of work made, and `replayIds` hands them out again, in the same order.
let recording: string[] | null = null;
let replaying: string[] | null = null;

/** Run `work`, and say which ids it made with `createId` (in order). */
export function recordIds<T>(work: () => T): { value: T; ids: string[] } {
  const outer = recording;
  const ids: string[] = [];
  recording = ids;
  try {
    return { value: work(), ids };
  } finally {
    recording = outer;
  }
}

/** Run `work` so that `createId` hands out these ids first, in order (then makes new ones, as it always did). */
export function replayIds<T>(ids: readonly string[], work: () => T): T {
  const outer = replaying;
  replaying = [...ids];
  try {
    return work();
  } finally {
    replaying = outer;
  }
}

export function createId(prefix: string): string {
  const given = replaying?.shift();
  if (given !== undefined) {
    recording?.push(given);
    return given;
  }
  const made = freshId(prefix);
  recording?.push(made);
  return made;
}

function freshId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rand}`;
}

export function isId(value: string): boolean {
  return /^[a-z][a-z0-9_]*_[a-z0-9]+$/i.test(value);
}

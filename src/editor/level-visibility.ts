type LevelDrawState = {
  visible: boolean;
  opacity: number;
  showRoofs: boolean;
};

/**
 * A floor tab shows only that storey: lids off, other floors hidden.
 * All shows the complete house.
 */
export function levelDrawState(
  showAllLevels: boolean,
  levelOrder: number,
  activeOrder: number,
): LevelDrawState {
  if (showAllLevels) return { visible: true, opacity: 1, showRoofs: true };
  if (levelOrder !== activeOrder) return { visible: false, opacity: 0, showRoofs: false };
  return { visible: true, opacity: 1, showRoofs: false };
}

/**
 * The storey to show for a focus on `ids`: the one on screen while it holds
 * any of them, else the storey holding most of them. Null keeps the current one.
 */
export function storeyForFocus(
  elements: Readonly<Record<string, { levelId?: string } | undefined>>,
  levelIds: readonly string[],
  ids: readonly string[],
  activeLevelId: string,
): string | null {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const levelId = elements[id]?.levelId;
    if (!levelId || !levelIds.includes(levelId)) continue;
    if (levelId === activeLevelId) return null;
    counts.set(levelId, (counts.get(levelId) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const levelId of levelIds) {
    if ((counts.get(levelId) ?? 0) > (best ? counts.get(best)! : 0)) best = levelId;
  }
  return best;
}

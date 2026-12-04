/**
 * Who moves the view. The design partner shows its work by moving the plan,
 * the 3D camera and the walkthrough, but not while the person is looking
 * around themselves: their own touch keeps the view for a minute. Sending a
 * message hands it back at once, since they now want to see the answer.
 */

/** How long the person's own looking keeps the design partner from moving the view. */
export const VIEW_HOLD_MS = 60_000;

let touchedAt = Number.NEGATIVE_INFINITY;
/** Fingers, pens and buttons down on the view: a held walking stick sends no events, yet is still looking. */
const pressed = new Set<number>();

export function noteViewTouched(nowMs = Date.now()): void {
  touchedAt = nowMs;
}

/** A pointer went down on the view (or came up): the minute runs from letting go. */
export function noteViewPressed(pointerId: number, down: boolean, nowMs = Date.now()): void {
  if (down) pressed.add(pointerId);
  else pressed.delete(pointerId);
  touchedAt = nowMs;
}

export function handViewBack(): void {
  touchedAt = Number.NEGATIVE_INFINITY;
  pressed.clear();
}

/** When the person last touched the view, epoch ms. */
export function viewTouchedAt(): number {
  return pressed.size > 0 ? Number.POSITIVE_INFINITY : touchedAt;
}

/** Whether the design partner may move the view now. */
export function viewFollowsAgent(nowMs = Date.now()): boolean {
  return pressed.size === 0 && nowMs - touchedAt >= VIEW_HOLD_MS;
}


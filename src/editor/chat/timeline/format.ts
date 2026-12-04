import { formatWhen, formatWhenFull } from "@hearth/words";
import { BROWSER_FORMAT_LOCALE } from "@/words/studio-formats";

/** Wall-clock instants are milliseconds since 1970. Fixture offsets are not. */
export const WALL_CLOCK_MIN_MS = 1_000_000_000_000;

export function isWallClockMs(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= WALL_CLOCK_MIN_MS;
}
/** A design pass longer than this is a bad clock, not time spent. */
const MAX_SANE_DURATION_MS = 48 * 60 * 60 * 1000;

/** Clock-style elapsed labels: "0:12", "3:05", "1:02:09". Empty when the clock is not real. */

export function formatElapsedClock(startedAtMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) return "0:00";
  // A live clock (now is today) cannot start at a fixture offset or at the epoch.
  if (nowMs >= WALL_CLOCK_MIN_MS && startedAtMs < WALL_CLOCK_MIN_MS) return "";
  const elapsed = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  if (elapsed > MAX_SANE_DURATION_MS / 1000) return "";
  return formatSeconds(elapsed);
}

/** Short spoken duration: "12 sec", "3 min 44 sec", "1 hr 2 min". Empty when it is not a real elapsed time. */
export function formatWorkedDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return "0 sec";
  if (durationMs > MAX_SANE_DURATION_MS) return "";
  const seconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
  if (minutes > 0) return rest > 0 ? `${minutes} min ${rest} sec` : `${minutes} min`;
  return `${rest} sec`;
}

function formatSeconds(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(rest)}`;
  }
  return `${minutes}:${pad(rest)}`;
}

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

/** Today `11:42 AM`; yesterday `yesterday at 11:42 AM`; older `9/12 11:42 AM`. */
export function formatDayAwareClock(atMs: number, nowMs = Date.now()): string {
  return formatWhen(atMs, { now: nowMs, locale: BROWSER_FORMAT_LOCALE });
}

/** Long-form hover label, e.g. `2:46 PM, 16th September 2026`. */
export function formatClockTooltip(atMs: number): string {
  return formatWhenFull(atMs, { locale: BROWSER_FORMAT_LOCALE });
}

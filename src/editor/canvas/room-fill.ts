import type { RoomType } from "@/core/model/defaults";

/** The tint of a room's floor by its type, and of a selected one, in the plan's own colours (CSS variables of the plan theme). */
export const ROOM_FILL: Record<RoomType, string> = {
  living: "color-mix(in srgb, var(--plan-accent) 16%, transparent)",
  dining: "color-mix(in srgb, var(--plan-accent) 14%, transparent)",
  kitchen: "color-mix(in srgb, var(--plan-accent) 18%, transparent)",
  bedroom: "color-mix(in srgb, var(--plan-label) 10%, transparent)",
  bathroom: "color-mix(in srgb, var(--plan-window) 16%, transparent)",
  powder: "color-mix(in srgb, var(--plan-window) 14%, transparent)",
  laundry: "color-mix(in srgb, var(--plan-window) 12%, transparent)",
  study: "color-mix(in srgb, var(--plan-label) 9%, transparent)",
  office: "color-mix(in srgb, var(--plan-label) 9%, transparent)",
  hall: "color-mix(in srgb, var(--plan-label) 8%, transparent)",
  stair: "color-mix(in srgb, var(--plan-label) 9%, transparent)",
  elevator: "color-mix(in srgb, var(--plan-accent) 16%, transparent)",
  lobby: "color-mix(in srgb, var(--plan-label) 8%, transparent)",
  garage: "color-mix(in srgb, var(--plan-wall-stroke) 12%, transparent)",
  pantry: "color-mix(in srgb, var(--plan-accent) 12%, transparent)",
  closet: "color-mix(in srgb, var(--plan-label) 7%, transparent)",
  other: "color-mix(in srgb, var(--plan-accent) 10%, transparent)",
};

export const ROOM_FILL_SELECTED: Record<RoomType, string> = {
  living: "color-mix(in srgb, var(--plan-accent) 26%, transparent)",
  dining: "color-mix(in srgb, var(--plan-accent) 24%, transparent)",
  kitchen: "color-mix(in srgb, var(--plan-accent) 28%, transparent)",
  bedroom: "color-mix(in srgb, var(--plan-label) 16%, transparent)",
  bathroom: "color-mix(in srgb, var(--plan-window) 24%, transparent)",
  powder: "color-mix(in srgb, var(--plan-window) 22%, transparent)",
  laundry: "color-mix(in srgb, var(--plan-window) 20%, transparent)",
  study: "color-mix(in srgb, var(--plan-label) 14%, transparent)",
  office: "color-mix(in srgb, var(--plan-label) 14%, transparent)",
  hall: "color-mix(in srgb, var(--plan-accent) 14%, transparent)",
  stair: "color-mix(in srgb, var(--plan-accent) 14%, transparent)",
  elevator: "color-mix(in srgb, var(--plan-accent) 22%, transparent)",
  lobby: "color-mix(in srgb, var(--plan-accent) 14%, transparent)",
  garage: "color-mix(in srgb, var(--plan-wall-stroke) 18%, transparent)",
  pantry: "color-mix(in srgb, var(--plan-accent) 20%, transparent)",
  closet: "color-mix(in srgb, var(--plan-accent) 12%, transparent)",
  other: "color-mix(in srgb, var(--plan-accent) 18%, transparent)",
};

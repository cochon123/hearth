/**
 * Small helpers for writing bench checks. Everything takes the house model
 * (millimetres) or the reply text and returns plain values, so a check reads
 * like the sentence it tests.
 */
import { roomAreaMm2 } from "@/core/model/queries"
import { pointInPolygon } from "@/core/geometry/polygons"
import { checkProgramContract, type ProgramRequirement } from "./program-contract"
import type { HouseElement, RoomElement } from "@/core/model/elements"
import type { HouseModel } from "@/core/model/types"
import type { Check, CheckContext, CheckOutcome } from "./types"

export type { ProgramRequirement }

// ------------------------------------------------------------- elements

export function elements(model: HouseModel, kind?: string): HouseElement[] {
  const all = Object.values(model.elements)
  return kind ? all.filter((el) => el.kind === kind) : all
}

export function rooms(model: HouseModel): RoomElement[] {
  return elements(model, "room") as RoomElement[]
}

export function roomsOfType(model: HouseModel, roomType: string): RoomElement[] {
  return rooms(model).filter((room) => room.roomType === roomType)
}

/** Rooms whose name matches (case-insensitive substring or regex). */
export function roomsNamed(model: HouseModel, name: string | RegExp): RoomElement[] {
  return rooms(model).filter((room) => matches(room.name, name))
}

/** Any element whose name matches (case-insensitive substring or regex). */
export function named(model: HouseModel, name: string | RegExp, kind?: string): HouseElement[] {
  return elements(model, kind).filter((el) => matches(el.name, name))
}

/** Generic field reader for system elements (fixtureType, objectType, ...). */
export function field<T = unknown>(el: HouseElement | undefined, key: string): T | undefined {
  return el ? ((el as unknown as Record<string, unknown>)[key] as T | undefined) : undefined
}

export function byField(model: HouseModel, kind: string, key: string, value: unknown): HouseElement[] {
  return elements(model, kind).filter((el) => field(el, key) === value)
}

export function tagged(model: HouseModel, tag: string): HouseElement[] {
  return elements(model).filter((el) => (field<string[]>(el, "tags") ?? []).includes(tag))
}

export function areaM2(room: RoomElement): number {
  return roomAreaMm2(room) / 1_000_000
}

export function totalRoomAreaM2(model: HouseModel, filter?: (room: RoomElement) => boolean): number {
  return rooms(model).filter(filter ?? (() => true)).reduce((sum, room) => sum + areaM2(room), 0)
}

/** Elements of `kind` whose position or polygon centre sits inside the room. */
export function inRoom(model: HouseModel, room: RoomElement, kind?: string): HouseElement[] {
  return elements(model, kind).filter((el) => {
    if (el.id === room.id || el.levelId !== room.levelId) return false
    const p = positionOf(el)
    return p ? pointInPolygon(p, room.polygon) : false
  })
}

export function positionOf(el: HouseElement): { x: number; y: number } | undefined {
  const rec = el as unknown as Record<string, unknown>
  const pos = (rec.position ?? rec.at ?? rec.center) as { x: number; y: number } | undefined
  if (pos && typeof pos.x === "number") return pos
  const polygon = rec.polygon as { x: number; y: number }[] | undefined
  if (polygon?.length) {
    return {
      x: polygon.reduce((s, p) => s + p.x, 0) / polygon.length,
      y: polygon.reduce((s, p) => s + p.y, 0) / polygon.length,
    }
  }
  const a = rec.a as { x: number; y: number } | undefined
  const b = rec.b as { x: number; y: number } | undefined
  if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  return undefined
}

export function program(model: HouseModel, requirements: ProgramRequirement[]): string[] {
  return checkProgramContract(model, requirements)
}

// ---------------------------------------------------------------- diffs

/** Elements present in both houses whose JSON differs. */
export function changedBetween(a: HouseModel, b: HouseModel): string[] {
  return Object.keys(b.elements).filter(
    (id) => a.elements[id] && JSON.stringify(a.elements[id]) !== JSON.stringify(b.elements[id]),
  )
}

/** True when every element outside `allowed` is untouched (not changed or removed). */
export function untouchedExcept(ctx: CheckContext, allowed: (el: HouseElement) => boolean): CheckOutcome {
  const touched = [...ctx.diff.changedIds, ...ctx.diff.removedIds].filter((id) => {
    const el = ctx.initial.elements[id]
    return el && !allowed(el)
  })
  return {
    pass: touched.length === 0,
    detail: touched.length ? `touched unrelated: ${touched.slice(0, 8).map((id) => describe(ctx.initial, id)).join(", ")}` : undefined,
  }
}

export function describe(model: HouseModel, id: string): string {
  const el = model.elements[id]
  return el ? `${el.kind}${el.name ? ` "${el.name}"` : ""} (${id})` : id
}

// ---------------------------------------------------------------- reply

/** Numbers that appear in the text, with "," as thousands or decimal separator handled loosely. */
export function numbersIn(text: string): number[] {
  return [...text.matchAll(/-?\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(",", ".")))
}

/** Reply mentions a number within `tolerance` (absolute) of `value`. */
export function mentionsNumber(text: string, value: number, tolerance: number): boolean {
  return numbersIn(text).some((n) => Math.abs(n - value) <= tolerance)
}

export function mentions(text: string, ...patterns: (string | RegExp)[]): boolean {
  return patterns.some((p) => matches(text, p))
}

/** The reply admits a limit plainly instead of pretending. */
export const LIMITATION_WORDS = /\b(can(?:'|’)?t|cannot|unable|not (?:yet )?(?:able|possible|available|supported|modell?ed)|isn(?:'|’)t (?:possible|available|supported|modell?ed)|no way to|(?:doesn|don)(?:'|’)t (?:support|have|model|offer|include)|(?:couldn|wasn|weren|isn|aren)(?:'|’)t (?:able|possible|fit|room)|could ?n(?:o|')t|not able to|wasn(?:'|’)t able|there(?:'|’)s no|there is no|limitation|limited|approximat|stand-in|placeholder|instead)\b/i

export function admitsLimit(text: string): boolean {
  return LIMITATION_WORDS.test(text)
}

/** Words the person must never see (AGENTS.md). */
export const CODING_WORDS = /\b(diff|terminal|worktree|repo(?:sitory)?|json|schema|tool ?calls?|files?|commands?|function call|api|typescript|house_[a-z_]+|[a-z]+_[a-z]+_[a-z_]+)\b/i

/** Checker jargon a builder's client should not have to read. */
export const CHECKER_WORDS = /\b(blocking|findings?|validat(?:e|ed|ion|or)|plan check|repair targets?|(?:\d+|no) (?:errors?|warnings?))\b/i

export function checkerWordHits(text: string): string[] {
  return [...new Set([...text.matchAll(new RegExp(CHECKER_WORDS.source, "gi"))].map((m) => m[0].toLowerCase()))]
}

export function codingWordHits(text: string): string[] {
  return [...new Set([...text.matchAll(new RegExp(CODING_WORDS.source, "gi"))].map((m) => m[0].toLowerCase()))]
}

// --------------------------------------------------------------- checks

/** Shorthand for a check. */
export function check(id: string, label: string, run: Check["run"], weight?: number): Check {
  return { id, label, run, weight }
}

/**
 * The outcome the person asked for. When it is missing, the task score is
 * zero. A check that already decided `requestFulfilled` (an honest refusal)
 * keeps that decision. Preservation checks stay ordinary checks.
 */
export function askedFor(id: string, label: string, run: Check["run"], weight?: number): Check {
  return check(id, label, async (ctx) => {
    const raw = await run(ctx)
    const out = typeof raw === "boolean" ? { pass: raw } : raw
    if (out.requestFulfilled !== undefined) return out
    return { ...out, requestFulfilled: out.pass }
  }, weight)
}

/** A check from a program contract (same requirement kinds as eval/briefs.json). */
export function programCheck(id: string, label: string, requirements: ProgramRequirement[], weight?: number): Check {
  return check(id, label, (ctx) => {
    const missing = program(ctx.final, requirements)
    return { pass: missing.length === 0, detail: missing.join("; ") || undefined }
  }, weight)
}

export function calledTool(ctx: CheckContext, name: string | RegExp): boolean {
  return ctx.toolCalls.some((call) => matches(call.tool, name))
}

function matches(text: string | undefined, pattern: string | RegExp): boolean {
  if (!text) return false
  return typeof pattern === "string" ? text.toLowerCase().includes(pattern.toLowerCase()) : pattern.test(text)
}

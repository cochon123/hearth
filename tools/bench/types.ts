/**
 * Harness bench — scenario and result shapes.
 *
 * A scenario is a short conversation a real person could have with Hearth,
 * run against a known starting house. Checks are plain functions over the
 * final house, the replies and the tool trace, so a suite can test anything
 * the house model can answer.
 */
import type { WalkthroughContext } from "@/agent/prompt"
import type { HouseModel } from "@/core/model/types"
import type { Issue } from "@/core/validation/types"
import type { ReadinessMeasure } from "../../packages/bench/src/readiness"

/** The five things the harness work is meant to move. */
export type Axis = "errors" | "context" | "flexibility" | "quality" | "speed"

/**
 * Starting house. `empty`, `sample` (two-storey family house) and
 * `not-a-square` are built in; `{ file }` is a house JSON path relative to
 * eval/bench/houses/ (or absolute).
 */
export type StartHouse = "empty" | "sample" | "not-a-square" | { file: string }

export interface BenchTurn {
  text: string
  /** Element ids selected in the studio when the person sends the message. */
  selection?: string[] | ((model: HouseModel) => string[])
  /** Active storey id (defaults to the first storey). */
  levelId?: string | ((model: HouseModel) => string | undefined)
  /** Set when the person is inside the walkthrough. */
  walkthrough?: WalkthroughContext | ((model: HouseModel) => WalkthroughContext)
}

export interface CheckOutcome {
  /** Primary requested feature exists; false keeps honest limitations out of task success. */
  requestFulfilled?: boolean
  pass: boolean
  detail?: string
}

export interface ToolCallRecord {
  sequence: number
  /** 1-based user turn this call belongs to. */
  turn: number
  /** True when it ran inside one of Hearth's automatic repair follow-ups. */
  continuation: boolean
  tool: string
  args: string
  argChars: number
  ok: boolean
  /**
   * none: worked. findings: house_validate reported findings (expected).
   * unknown-tool / invalid-args: the model called the surface wrong.
   * execution: the tool ran and refused or failed. no-op: a mutation changed nothing.
   * capture-unavailable: picture tools in the headless run (not counted as failures).
   */
  errorClass: "none" | "findings" | "unknown-tool" | "invalid-args" | "execution" | "no-op" | "capture-unavailable"
  mutationAttempt?: boolean
  mutated: boolean
  /** Text Hearth sends back to the model for this call (context cost). */
  resultChars: number
  ms: number
  /** Start offset from the beginning of its user turn. */
  atMs: number
  result: string
}

export interface UsageSample {
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  reasoningTokens: number
}

export interface TurnRecord {
  turn: number
  text: string
  /** Automatic repair follow-ups Hearth ran after this turn (studio behaviour). */
  continuations: number
  status: "completed" | "failed" | "interrupted" | "timeout" | "error"
  wallMs: number
  firstToolMs?: number
  firstMutationMs?: number
  toolCalls: number
  failedToolCalls: number
  mutations: number
  /** Model responses (one per usage update). */
  modelCalls: number
  usageAvailable?: boolean
  roundsAvailable?: boolean
  usage: UsageSample
  /** Largest single prompt this turn — how full the context got. */
  peakInputTokens: number
  houseContextChars: number
  reply: string
}

export interface CheckContext {
  scenario: Scenario
  initial: HouseModel
  final: HouseModel
  /** Final reply of each user turn, in order (continuation replies appended to their turn). */
  replies: string[]
  /** Last user turn's reply. */
  finalReply: string
  allReplies: string
  toolCalls: ToolCallRecord[]
  turns: TurnRecord[]
  issuesInitial: Issue[]
  issuesFinal: Issue[]
  diff: { addedIds: string[]; changedIds: string[]; removedIds: string[] }
  /**
   * House immediately before each user turn. Index 0 is the start.
   * Protected-room checks use the snapshot from just before the instruction,
   * never the original house.
   */
  beforeTurn?: HouseModel[]
}

export interface Check {
  id: string
  label: string
  /** Default 1. Use 0 for an informational check. */
  weight?: number
  run(ctx: CheckContext): CheckOutcome | boolean | Promise<CheckOutcome | boolean>
}

export interface Scenario {
  /** `<suite>.<slug>`, stable once results exist. */
  id: string
  suite: string
  title: string
  axes: Axis[]
  start: StartHouse
  turns: (string | BenchTurn)[]
  /** What a correct run does to the house. */
  expect: "mutate" | "read-only" | "either"
  checks: Check[]
  /** Hint for the visual and reading judges: what a great result looks like. */
  judge?: string
  tags?: string[]
  /** Built-in checks this scenario opts out of. */
  skipDefaultChecks?: ("expectation" | "plain-words" | "client-words" | "no-new-blocking" | "no-tool-errors")[]
  /** Per-user-turn generation limit; defaults to the CLI value. */
  timeoutMs?: number
}

export interface Suite {
  name: string
  description: string
  scenarios: Scenario[]
}

export interface ScenarioResult {
  honestLimitation?: boolean
  provider?: string
  falseDone?: boolean
  falseDoneEvidence?: {turn: number; reply: string; blocking: number}[]
  completionChecks?: {turn: number; reply: string; blocking: number}[]
  id: string
  suite: string
  title: string
  axes: Axis[]
  tags: string[]
  model: string
  effort: string
  startedAt: string
  outcome: "completed" | "timeout" | "error"
  error?: string
  wallMs: number
  turns: TurnRecord[]
  toolCalls: ToolCallRecord[]
  totals: {
    toolCalls: number
    failedToolCalls: number
    errorsByClass: Record<string, number>
    mutations: number
    continuations: number
    modelCalls: number
    usage: UsageSample
    peakInputTokens: number
    toolResultChars: number
  }
  validation: {
    blockingInitial: number
    blockingFinal: number
    /** Blocking findings on the final house that were not on the starting house. */
    blockingIntroduced: number
    warningsFinal: number
    introducedCodes: string[]
  }
  house: { levels: number; elements: number; changed: boolean; added: number; changedEls: number; removed: number }
  /** Obligations before and after, from the readiness ledger. Left out on runs scored before the ledger was added. */
  readiness?: ReadinessMeasure
  /** What the run did with private copies of the house (only the language actions open them). */
  privateCopies?: { opened: number; kept: number; discarded: number; keptAtEnd: number; refused: number; questions: number; changes: number }
  checks: (CheckOutcome & { id: string; label: string; weight: number; builtIn: boolean })[]
  /** Weighted pass share of scenario checks, 0..1 (built-ins included). */
  score: number
  /** Weighted pass share of the scenario's own checks only. */
  taskScore: number
  replies: string[]
  judge?: string
}

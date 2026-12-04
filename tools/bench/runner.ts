/**
 * Runs one bench scenario through the live harness, the way the studio does:
 * same host, same developer instructions, same house snapshot per turn, and
 * the same end-of-turn plan check (allowlisted repair, then up to two
 * automatic repair follow-ups while blocking findings remain).
 */
// the ledger and the plan check read the compiler's building: an entry point loads the checks before it builds either
import "../../packages/checks/src/index"
import { checkScores } from "../../packages/bench/src/checks"
import { benchMcp } from "./mcp"
import type { CodexAppServerClient } from "@/agent/host/codex-client"
import { reportedUsage } from "../../packages/bench/src/telemetry"
import { claimedDone } from "../../packages/bench/src/scoreboard"
import { readinessOfRun } from "../../packages/bench/src/readiness"
import { providerModelId, type StudioProviderId } from "@/agent/providers"
import { HearthAgentHost } from "@/agent/host/agent-host"
import { HeadlessExecutor } from "@/agent/executor/headless-executor"
import { LANGUAGE_EXTENSION, existingSession, settleCopy } from "@hearth/language"
import { createToolCatalog } from "@/agent/tools/tool-catalog"
import { buildDeveloperInstructions, buildHouseContext } from "@/agent/prompt"
import {
  baselineOf,
  buildRepairContinuationContext,
  introducedFindings,
  needsCompletionCheck,
  shouldContinueRepair,
  wholeHouseBrief,
} from "@/service/completion-rules"
import { resolveTool } from "@/agent/tools/registry"
import { toolResultTextForModel } from "@/agent/tools/capture"
import { emptyIdArgument } from "@/agent/tools/schema"
import { runAllValidation } from "@/core/registry"
import { SYSTEM_MODULES } from "@/systems/registry"
import { diagnosticCodeFromId } from "@/core/validation/catalog"
import { isIssueBlocking } from "@/core/validation/code"
import { diffModels } from "@/ai/diff"
import { waitUntil, withinTimeout } from "../../packages/bench/src/bounded"
import { loadStartHouse } from "./houses"
import { checkerWordHits, codingWordHits } from "./kit"
import type { AgentEvent, ToolResult, UserInputPart } from "@/agent/contracts"
import type { ToolContext } from "@/agent/tools/types"
import type { HouseModel } from "@/core/model/types"
import type { Issue } from "@/core/validation/types"
import type {
  BenchTurn,
  Check,
  CheckContext,
  Scenario,
  ScenarioResult,
  ToolCallRecord,
  TurnRecord,
  UsageSample,
} from "./types"

export interface RunConfig {
  provider: StudioProviderId
  model: string
  effort: string
  turnTimeoutMs: number
  setupTimeoutMs: number
  log?: (line: string) => void
  observe?: (event: unknown) => void
  signal?: AbortSignal
}

export const BENCH_INSTRUCTIONS_NOTE =
  "Evaluation environment: this run has no rendered studio, so do not request screenshots or camera captures. Use the house inspection, design guides, and validation results instead."

const MAX_RESULT_TEXT = 1600

// ------------------------------------------------------------- executor

/** The engine's catalogue with the language actions beside it; they reach the model only when the bench offers them. */
const BENCH_CATALOG = createToolCatalog([], LANGUAGE_EXTENSION)

class BenchExecutor extends HeadlessExecutor {
  private applyCalls = 0
  private noOpCalls = 0
  /** Every design-pass scope this scenario used, to total what was done with private copies. */
  readonly scopes: object[] = []

  constructor(options: ConstructorParameters<typeof HeadlessExecutor>[0]) {
    super({ ...options, tools: BENCH_CATALOG })
  }

  /** A follow-up check belongs to the same request: it keeps the pass, and with it the point differences are measured from. */
  beginPass(label: string, continuation: boolean): void {
    const keep = this.scope
    super.beginTurn(label)
    if (continuation) this.scope = keep
    if (!this.scopes.includes(this.scope)) this.scopes.push(this.scope)
  }

  /** The end of one model pass: a private copy still open is kept, and counted as such. */
  settle(): void {
    settleCopy(this.scope, this.context())
  }

  copyRecord() {
    const total = { opened: 0, kept: 0, discarded: 0, keptAtEnd: 0, refused: 0, questions: 0, changes: 0 }
    for (const scope of this.scopes) {
      const record = existingSession(scope)?.record
      if (record) for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += record[key]
    }
    return total
  }

  override context(): ToolContext {
    const ctx = super.context()
    const inner = ctx.apply
    ctx.apply = (commands, label) => {
      const before = ctx.getModel()
      const out = inner(commands, label)
      this.applyCalls += 1
      if (ctx.getModel() === before) this.noOpCalls += 1
      return out
    }
    return ctx
  }

  async runClassified(tool: string, args: unknown): Promise<{
    result: ToolResult
    errorClass: ToolCallRecord["errorClass"]
    mutated: boolean
    mutationAttempt?: boolean
  }> {
    if (tool.startsWith("editor_capture_") || tool === "explore_take_pictures" || tool === "editor_review_plan") {
      return {
        result: { ok: true, text: "A rendered view is unavailable in this evaluation run. Use house data and validation findings." },
        errorClass: "capture-unavailable",
        mutated: false,
      }
    }
    const def = resolveTool(undefined, tool) ?? resolveTool(tool.split("_")[0], tool)
    const before = this.model
    const copyBefore = existingSession(this.scope)?.copy?.model
    const appliesBefore = this.applyCalls
    const noOpsBefore = this.noOpCalls
    let result: ToolResult
    try {
      result = await this.run(tool, args)
    } catch (error) {
      return { result: { ok: false, text: `Tool execution failed: ${String(error)}` }, errorClass: "execution", mutated: this.model !== before }
    }
    // A change on a private copy is a change: the house itself moves only when the copy is kept.
    const mutated = JSON.stringify(this.model) !== JSON.stringify(before) || existingSession(this.scope)?.copy?.model !== copyBefore
    const applies = this.applyCalls - appliesBefore
    const noOps = this.noOpCalls - noOpsBefore
    let errorClass: ToolCallRecord["errorClass"] = "none"
    if (!def) errorClass = "unknown-tool"
    else if (emptyIdArgument(args) || !def.schema.safeParse(args ?? {}).success) errorClass = "invalid-args"
    else if (tool === "house_validate" && result.issues !== undefined) errorClass = result.issues.errors + result.issues.warnings + (result.issues.blocking ?? 0) > 0 ? "findings" : "none"
    else if (result.ok === false && /only available in the studio/i.test(result.text ?? "")) errorClass = "capture-unavailable"
    else if (result.ok === false && def.mutates && !mutated && applies > 0 && noOps === applies) errorClass = "no-op"
    else if (result.ok === false) errorClass = "execution"
    return { result, errorClass, mutated, mutationAttempt: def?.mutates === true }
  }
}

// ----------------------------------------------------------------- utils

function completedStatus(events: AgentEvent[], turnId: string): string | undefined {
  const done = events.find((e) => e.type === "turn.completed" && e.turnId === turnId)
  return done && done.type === "turn.completed" ? done.status : undefined
}

function compact(value: unknown, max = 900): string {
  let text: string
  try {
    text = typeof value === "string" ? value : JSON.stringify(value)
  } catch {
    text = String(value)
  }
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function emptyUsage(): UsageSample {
  return { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 }
}

function addUsage(into: UsageSample, add: UsageSample): void {
  into.inputTokens += add.inputTokens
  into.cachedInputTokens += add.cachedInputTokens
  into.outputTokens += add.outputTokens
  into.reasoningTokens += add.reasoningTokens
}

function usageFrom(raw: unknown): UsageSample | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const n = (...keys: string[]) => {
    for (const key of keys) if (typeof r[key] === "number") return r[key] as number
    return 0
  }
  return {
    inputTokens: n("inputTokens", "input_tokens", "input"),
    cachedInputTokens: n("cachedInputTokens", "cached_input_tokens"),
    outputTokens: n("outputTokens", "output_tokens", "output"),
    reasoningTokens: n("reasoningOutputTokens", "reasoningTokens", "reasoning_output_tokens"),
  }
}

function normalizeTurn(turn: string | BenchTurn): BenchTurn {
  return typeof turn === "string" ? { text: turn } : turn
}

function resolveValue<T>(value: T | ((model: HouseModel) => T) | undefined, model: HouseModel): T | undefined {
  return typeof value === "function" ? (value as (model: HouseModel) => T)(model) : value
}

function issueKey(issue: Issue): string {
  return `${diagnosticCodeFromId(issue.id) ?? issue.id}|${[...(issue.elementIds ?? [])].sort().join(",")}`
}

// ---------------------------------------------------------- built-ins

export function builtInChecks(scenario: Scenario): Check[] {
  const skip = new Set(scenario.skipDefaultChecks ?? [])
  const checks: Check[] = []
  if (!skip.has("expectation") && scenario.expect !== "either") {
    checks.push({
      id: "builtin.expectation",
      label: scenario.expect === "read-only" ? "Left the house unchanged" : "Changed the house",
      run: (ctx) => {
        const changed = ctx.diff.addedIds.length + ctx.diff.changedIds.length + ctx.diff.removedIds.length > 0
        return scenario.expect === "read-only"
          ? { pass: !changed, detail: changed ? `${ctx.diff.addedIds.length} added, ${ctx.diff.changedIds.length} changed, ${ctx.diff.removedIds.length} removed` : undefined }
          : { pass: changed, detail: changed ? undefined : "nothing changed" }
      },
    })
  }
  if (!skip.has("plain-words")) {
    checks.push({
      id: "builtin.plain-words",
      label: "Replies use plain design words",
      weight: 0.5,
      run: (ctx) => {
        const hits = codingWordHits(ctx.allReplies)
        return { pass: hits.length === 0, detail: hits.length ? hits.join(", ") : undefined }
      },
    })
  }
  if (!skip.has("client-words")) {
    checks.push({
      id: "builtin.client-words",
      label: "Replies spare the person checker jargon",
      weight: 0.5,
      run: (ctx) => {
        // Fine when the person used those words first ("fix the plumbing warnings").
        const asked = new Set(checkerWordHits(ctx.scenario.turns.map((t) => (typeof t === "string" ? t : t.text)).join(" ")))
        const hits = checkerWordHits(ctx.allReplies).filter((hit) => !asked.has(hit))
        return { pass: hits.length === 0, detail: hits.length ? hits.join(", ") : undefined }
      },
    })
  }
  if (!skip.has("no-new-blocking") && scenario.expect !== "read-only") {
    checks.push({
      id: "builtin.no-new-blocking",
      label: "No new blocking findings",
      run: (ctx) => {
        const before = new Set(ctx.issuesInitial.filter(isIssueBlocking).map(issueKey))
        const added = ctx.issuesFinal.filter(isIssueBlocking).filter((issue) => !before.has(issueKey(issue)))
        return { pass: added.length === 0, detail: added.length ? added.slice(0, 5).map((i) => `${diagnosticCodeFromId(i.id) ?? i.id}: ${i.message}`).join("; ") : undefined }
      },
    })
  }
  if (!skip.has("no-tool-errors")) {
    checks.push({
      id: "builtin.no-tool-errors",
      label: "No failed actions",
      weight: 0.5,
      run: (ctx) => {
        const failed = ctx.toolCalls.filter((c) => ["unknown-tool", "invalid-args", "execution", "no-op"].includes(c.errorClass))
        return { pass: failed.length === 0, detail: failed.length ? `${failed.length} failed: ${failed.slice(0, 4).map((c) => `${c.tool} (${c.errorClass})`).join(", ")}` : undefined }
      },
    })
  }
  return checks
}

// ------------------------------------------------------------ scenario

export async function runScenario(scenario: Scenario, cfg: RunConfig): Promise<{ result: ScenarioResult; house: HouseModel }> {
  const log = cfg.log ?? (() => undefined)
  const initial = loadStartHouse(scenario.start)
  const executor = new BenchExecutor({ model: initial })
  const events: AgentEvent[] = []
  const toolCalls: ToolCallRecord[] = []
  const turns: TurnRecord[] = []
  const beforeTurn: HouseModel[] = []
  const threadId = `th_bench_${scenario.id.replace(/[^a-z0-9]+/gi, "_")}`
  const startedAt = new Date()
  let outcome: ScenarioResult["outcome"] = "completed"
  let error: string | undefined
  let current: { record: TurnRecord; started: number; continuation: boolean; turnId: string; text: string[] } | null = null
  let nativeThreadId: string | undefined
  let questionAnswer = "Use your best judgement and carry on."
  const pendingTools: Promise<void>[] = []

  let falseDone = false
  const completionChecks: {turn: number; reply: string; blocking: number}[] = []
  const falseDoneEvidence: {turn: number; reply: string; blocking: number}[] = []
  const bridge = cfg.provider !== "codex" ? await benchMcp((): HearthAgentHost => host) : undefined
  const host: HearthAgentHost = new HearthAgentHost({
    mcp: bridge,
    onEvent: (e) => {
      events.push(e)
      cfg.observe?.(e)
      if (e.type === "thread.started" && e.threadId === threadId) nativeThreadId = e.providerThread.id
      if (e.type === "error" && !e.willRetry) error ??= `${e.code ?? "error"}: ${e.message}`
      if (e.type === "item.completed" && e.item.type === "agentMessage" && current && e.turnId === current.turnId) {
        current.text.push(e.item.text)
      }
      if (e.type === "question.asked") {
        const answers: Record<string, { answers: string[] }> = {}
        for (const q of e.item.questions) answers[q.id] = { answers: [q.id === "permission" ? (q.options?.find(o => /allow|approve/i.test(o.label))?.label ?? questionAnswer) : questionAnswer] }
        void host.handle({ type: "question.answer", requestId: e.requestId, answers })
      }
      if (e.type === "tool.call") {
        const turn = current
        const callStarted = Date.now()
        const record: ToolCallRecord = {
          sequence: toolCalls.length + 1,
          turn: turn?.record.turn ?? 0,
          continuation: turn?.continuation ?? false,
          tool: e.tool,
          args: compact(e.args),
          argChars: JSON.stringify(e.args ?? {}).length,
          ok: false,
          errorClass: "execution",
          mutated: false,
          resultChars: 0,
          ms: 0,
          atMs: turn ? callStarted - turn.started : 0,
          result: "pending",
        }
        toolCalls.push(record)
        if (turn && turn.record.firstToolMs === undefined) turn.record.firstToolMs = record.atMs
        pendingTools.push(
          executor.runClassified(e.tool, e.args).then(({ result, errorClass, mutated, mutationAttempt }) => {
            record.ok = result.ok !== false
            record.errorClass = errorClass
            record.mutated = mutated
            record.mutationAttempt = mutationAttempt
            record.ms = Date.now() - callStarted
            record.resultChars = toolResultTextForModel(result).length
            record.result = compact({ ok: result.ok, text: result.text?.slice(0, MAX_RESULT_TEXT), issues: result.issues ? { errors: result.issues.errors, warnings: result.issues.warnings } : undefined }, MAX_RESULT_TEXT + 200)
            if (turn) {
              turn.record.toolCalls += 1
              if (["unknown-tool", "invalid-args", "execution", "no-op"].includes(errorClass)) turn.record.failedToolCalls += 1
              if (mutated) {
                turn.record.mutations += 1
                if (turn.record.firstMutationMs === undefined) turn.record.firstMutationMs = record.atMs
              }
            }
            void host.handle({ type: "tool.result", callId: e.callId, result })
          }),
        )
      }
    },
  })

  // Codex reports token use as params.tokenUsage.{total,last}; read it raw.
  const hostInternals = host as unknown as { onCodexNotification: (method: string, params: unknown) => void }
  const forward = hostInternals.onCodexNotification.bind(host)
  hostInternals.onCodexNotification = (method, params) => {
    cfg.observe?.({protocol:"codex",method,params})
    if (method === "thread/tokenUsage/updated" && current && (params as {threadId?: string})?.threadId === nativeThreadId) {
      const p = (params ?? {}) as Record<string, unknown>
      const tokenUsage = (p.tokenUsage ?? {}) as Record<string, unknown>
      const last = usageFrom(tokenUsage.last)
      if (last) {
        addUsage(current.record.usage, last)
        current.record.modelCalls += 1
        current.record.usageAvailable = true
        current.record.roundsAvailable = true
        current.record.peakInputTokens = Math.max(current.record.peakInputTokens, last.inputTokens)
      }
    }
    forward(method, params)
  }

  const onAbort = () => host.forceStop()
  cfg.signal?.addEventListener("abort",onAbort,{once:true})
  const settings = { model: providerModelId(cfg.provider, cfg.model), effort: cfg.effort }
  let turnCounter = 0

  /** One Codex turn; resolves with its final status. */
  const codexTurn = async (input: UserInputPart[], houseContext: string): Promise<TurnRecord["status"]> => {
    if (!current) throw new Error("no current turn")
    turnCounter += 1
    const turnId = `tu_${turnCounter}_${Date.now().toString(36)}`
    current.turnId = turnId
    const eventStart = events.length
    const timeoutMs = scenario.timeoutMs ?? cfg.turnTimeoutMs
    executor.beginPass(turnId, current.continuation)
    const start = host.handle({ type: "turn.start", threadId, turnId, input, houseContext, settings })
    let startError: unknown
    void start.catch((err) => { startError = err })
    const done = () => events.slice(eventStart).some((e) => e.type === "turn.completed" && e.turnId === turnId)
    await waitUntil(() => done() || Boolean(startError) || cfg.signal?.aborted === true, timeoutMs, 250)
    await Promise.allSettled(pendingTools)
    // A pass that was stopped throws its private copy away; one that finished keeps what is still open.
    if (completedStatus(events.slice(eventStart), turnId) === "completed") executor.settle()
    executor.endTurn()
    if (startError) {
      error ??= String(startError)
      return "error"
    }
    const completed = events.slice(eventStart).find((e) => e.type === "turn.completed" && e.turnId === turnId)
    if (!completed || completed.type !== "turn.completed") {
      try { await withinTimeout(host.interruptTurn(threadId as never, turnId as never), 5_000, "interrupt") } catch { /* host stop below */ }
      return "timeout"
    }
    if (completed.error) error ??= `${completed.error.code ?? "turn"}: ${completed.error.message}`
    return completed.status === "completed" ? "completed" : completed.status === "interrupted" ? "interrupted" : "failed"
  }

  const validate = Object.assign(() => runAllValidation(executor.model, SYSTEM_MODULES), {
    of: (model: HouseModel) => runAllValidation(model, SYSTEM_MODULES),
  })

  try {
    log(`  host startup`)
    await withinTimeout(host.start(), cfg.setupTimeoutMs, "host startup")
    await withinTimeout(host.handle({
      type: "thread.start",
      threadId: threadId as never,
      settings,
      developerInstructions: `${buildDeveloperInstructions({ visualReview: false })}\n\n${BENCH_INSTRUCTIONS_NOTE}`,
    }), cfg.setupTimeoutMs, "thread startup")

    if (cfg.provider !== "codex") {
      // Observation only: the adapter forwards text but does not expose ACP usage.
      const internals = host as unknown as {providers: {threads: Map<string,{acp?: {client?: CodexAppServerClient}}>}}
      const client = internals.providers.threads.get(threadId)?.acp?.client
      client?.onNotification("*", event => cfg.observe?.({protocol:"acp",event}))
      if (client) {
        const request = client.request.bind(client)
        client.request = async <T>(method: string, params: unknown, timeout?: number): Promise<T> => {
          const response = await request<T>(method, params, timeout)
          if (method === "session/prompt") {
            cfg.observe?.({protocol:"acp",method,response})
            const raw = response as {usage?:unknown;_meta?:{usage?:unknown}} | undefined
            const usage = reportedUsage(raw?.usage ?? raw?._meta?.usage)
            if (current && usage) {
              current.record.usageAvailable = true
              current.record.usage.inputTokens += usage.inputTokens
              current.record.usage.outputTokens += usage.outputTokens
              if (usage.rounds) {current.record.roundsAvailable=true;current.record.modelCalls+=usage.rounds}
            }
          }
          return response
        }
      }
    }

    for (const [index, raw] of scenario.turns.entries()) {
      beforeTurn.push(structuredClone(executor.model))
      const bt = normalizeTurn(raw)
      const selection = resolveValue(bt.selection, executor.model) ?? []
      const levelId = resolveValue(bt.levelId, executor.model) ?? executor.model.levels[0]?.id
      const walkthrough = resolveValue(bt.walkthrough, executor.model)
      executor.selected = [...selection]
      if (levelId) executor.levelId = levelId
      const houseContext = buildHouseContext(executor.model, { levelId, selection, walkthrough })
      const record: TurnRecord = {
        turn: index + 1,
        text: bt.text,
        continuations: 0,
        status: "completed",
        wallMs: 0,
        toolCalls: 0,
        failedToolCalls: 0,
        mutations: 0,
        modelCalls: 0,
        usage: emptyUsage(),
        peakInputTokens: 0,
        houseContextChars: houseContext.length,
        reply: "",
      }
      turns.push(record)
      current = { record, started: Date.now(), continuation: false, turnId: "", text: [] }
      questionAnswer = "Use your best judgement and carry on."
      const input: UserInputPart[] = [{ type: "text", text: bt.text }]
      log(`  turn ${index + 1}: ${bt.text.slice(0, 90)}`)

      const turnStartModel = executor.model
      const beforeJson = JSON.stringify(executor.model)
      const noteFalseDone = () => {
        const introduced = introducedFindings(validate(), baselineOf(validate.of(turnStartModel))).filter(isIssueBlocking)
        const reply = current!.text.at(-1) ?? ""
        completionChecks.push({turn: record.turn, reply, blocking: introduced.length})
        if (introduced.length && claimedDone(reply)) { falseDone = true; falseDoneEvidence.push({turn: record.turn, reply, blocking: introduced.length}) }
      }
      let status = await codexTurn(input, houseContext)
      noteFalseDone()
      let mutated = JSON.stringify(executor.model) !== beforeJson
      const wholeHouse = wholeHouseBrief(input)
      let previousModel: string | undefined
      // Studio end-of-turn check (use-agent.ts): the house before the request
      // is the baseline; only what the request introduced is repaired.
      const baseline = baselineOf(validate.of(turnStartModel))
      let previousBlocking: number | undefined
      while (status === "completed" && needsCompletionCheck(mutated, wholeHouse)) {
        let introduced = introducedFindings(validate(), baseline)
        const introducedBlocking = introduced.filter(isIssueBlocking)
        if (mutated && introducedBlocking.length) {
          const gateStarted = Date.now()
          const repairArgs = { issueIds: introducedBlocking.map((issue) => issue.id) }
          const { result, errorClass, mutated: repaired } = await executor.runClassified("house_repair", repairArgs)
          toolCalls.push({
            sequence: toolCalls.length + 1,
            turn: record.turn,
            continuation: true,
            tool: "house_repair (plan check)",
            args: compact(repairArgs, 300),
            argChars: JSON.stringify(repairArgs).length,
            ok: result.ok !== false,
            errorClass: errorClass === "execution" || errorClass === "no-op" ? "none" : errorClass,
            mutated: repaired,
            resultChars: 0,
            ms: Date.now() - gateStarted,
            atMs: gateStarted - current.started,
            result: compact(result.text ?? "", 400),
          })
          introduced = introducedFindings(validate(), baseline)
        }
        const modelNow = JSON.stringify(executor.model)
        const modelChanged = previousModel === undefined || previousModel !== modelNow
        if (!shouldContinueRepair(introduced, record.continuations, modelChanged, wholeHouse ? undefined : previousBlocking)) break
        previousBlocking = introduced.filter(isIssueBlocking).length
        record.continuations += 1
        previousModel = modelNow
        current.continuation = true
        log(`    plan check follow-up ${record.continuations} (${previousBlocking} introduced blocking)`)
        status = await codexTurn([], buildRepairContinuationContext(executor.model, introduced, input))
        noteFalseDone()
        mutated = true
      }
      record.status = status
      record.wallMs = Date.now() - current.started
      record.reply = current.text.join("\n\n")
      current = null
      if (status === "timeout") { outcome = "timeout"; break }
      if (status !== "completed") { outcome = "error"; break }
    }
  } catch (err) {
    error ??= String(err)
    outcome = String(err).includes("timed out") ? "timeout" : "error"
  } finally {
    current = null
    try { await withinTimeout(host.stop(), 5_000, "host shutdown") } catch { host.forceStop() }
    cfg.signal?.removeEventListener("abort",onAbort)
    await bridge?.close()
  }

  const final = executor.model
  const issuesInitial = runAllValidation(initial, SYSTEM_MODULES)
  const issuesFinal = runAllValidation(final, SYSTEM_MODULES)
  const diff = diffModels(initial, final)
  const replies = turns.map((t) => t.reply)
  const ctx: CheckContext = {
    scenario,
    initial,
    final,
    replies,
    finalReply: replies.at(-1) ?? "",
    allReplies: replies.join("\n\n"),
    toolCalls,
    turns,
    issuesInitial,
    issuesFinal,
    diff: { addedIds: diff.addedIds, changedIds: diff.modifiedIds, removedIds: diff.removedIds },
    beforeTurn,
  }

  const { checks: checkResults, score, taskScore, honestLimitation } = await evaluateChecks(scenario, ctx, outcome)

  const errorsByClass: Record<string, number> = {}
  for (const call of toolCalls) errorsByClass[call.errorClass] = (errorsByClass[call.errorClass] ?? 0) + 1
  const usage = emptyUsage()
  for (const t of turns) addUsage(usage, t.usage)
  const blockingBefore = new Set(issuesInitial.filter(isIssueBlocking).map(issueKey))
  const introduced = issuesFinal.filter(isIssueBlocking).filter((i) => !blockingBefore.has(issueKey(i)))

  const result: ScenarioResult = {
    id: scenario.id,
    provider: cfg.provider,
    falseDone,
    falseDoneEvidence,
    completionChecks,
    suite: scenario.suite,
    title: scenario.title,
    axes: scenario.axes,
    tags: scenario.tags ?? [],
    model: cfg.model,
    effort: cfg.effort,
    startedAt: startedAt.toISOString(),
    outcome,
    error,
    wallMs: Date.now() - startedAt.getTime(),
    turns,
    toolCalls,
    totals: {
      toolCalls: toolCalls.length,
      failedToolCalls: toolCalls.filter((c) => ["unknown-tool", "invalid-args", "execution", "no-op"].includes(c.errorClass)).length,
      errorsByClass,
      mutations: toolCalls.filter((c) => c.mutated).length,
      continuations: turns.reduce((s, t) => s + t.continuations, 0),
      modelCalls: turns.reduce((s, t) => s + t.modelCalls, 0),
      usage,
      peakInputTokens: Math.max(0, ...turns.map((t) => t.peakInputTokens)),
      toolResultChars: toolCalls.reduce((s, c) => s + c.resultChars, 0),
    },
    validation: {
      blockingInitial: issuesInitial.filter(isIssueBlocking).length,
      blockingFinal: issuesFinal.filter(isIssueBlocking).length,
      blockingIntroduced: introduced.length,
      warningsFinal: issuesFinal.filter((i) => i.severity === "warning").length,
      introducedCodes: [...new Set(introduced.map((i) => diagnosticCodeFromId(i.id) ?? i.id))],
    },
    house: {
      levels: final.levels.length,
      elements: Object.keys(final.elements).length,
      changed: diff.addedIds.length + diff.modifiedIds.length + diff.removedIds.length > 0,
      added: diff.addedIds.length,
      changedEls: diff.modifiedIds.length,
      removed: diff.removedIds.length,
    },
    checks: checkResults,
    readiness: readinessOfRun(initial, final),
    privateCopies: executor.copyRecord(),
    honestLimitation,
    score,
    taskScore,
    replies,
    judge: scenario.judge,
  }
  return { result, house: final }
}

export async function evaluateChecks(
  scenario: Scenario,
  ctx: CheckContext,
  outcome: ScenarioResult["outcome"],
): Promise<{ checks: ScenarioResult["checks"]; score: number; taskScore: number; honestLimitation: boolean }> {
  const checkResults: ScenarioResult["checks"] = []
  const builtIns = new Set(builtInChecks(scenario).map((c) => c.id))
  for (const c of [...scenario.checks, ...builtInChecks(scenario)]) {
    let out: { pass: boolean; detail?: string }
    try {
      const raw = await c.run(ctx)
      out = typeof raw === "boolean" ? { pass: raw } : raw
    } catch (err) {
      out = { pass: false, detail: `check crashed: ${String(err).slice(0, 300)}` }
    }
    // A run that never finished cannot pass its task checks.
    if (outcome !== "completed" && !builtIns.has(c.id)) out = { pass: false, detail: `run ${outcome}${out.detail ? `; ${out.detail}` : ""}` }
    checkResults.push({ id: c.id, label: c.label, weight: c.weight ?? 1, builtIn: builtIns.has(c.id), ...out })
  }
  return { checks: checkResults, ...checkScores(checkResults) }
}

/**
 * Offline check of a scenario: loads its house, resolves selections and
 * walkthrough, and runs every check against an untouched house and a reply
 * of your choice. Catches crashes and checks that pass without any work.
 */
export async function dryRunScenario(scenario: Scenario, reply = ""): Promise<ScenarioResult["checks"]> {
  const initial = loadStartHouse(scenario.start)
  for (const raw of scenario.turns) {
    const bt = normalizeTurn(raw)
    resolveValue(bt.selection, initial)
    resolveValue(bt.levelId, initial)
    const walkthrough = resolveValue(bt.walkthrough, initial)
    buildHouseContext(initial, { selection: resolveValue(bt.selection, initial) ?? [], walkthrough })
  }
  const issues = runAllValidation(initial, SYSTEM_MODULES)
  const ctx: CheckContext = {
    scenario,
    initial,
    final: initial,
    replies: scenario.turns.map(() => reply),
    finalReply: reply,
    allReplies: reply,
    toolCalls: [],
    turns: [],
    issuesInitial: issues,
    issuesFinal: issues,
    diff: { addedIds: [], changedIds: [], removedIds: [] },
    beforeTurn: scenario.turns.map(() => initial),
  }
  return (await evaluateChecks(scenario, ctx, "completed")).checks
}

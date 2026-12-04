// Adapted from T3 Code (MIT, licenses/T3-Code.txt): `packages/contracts/src/orchestrationV2.ts`
// (OrchestrationV2ProviderCapabilities and the groups under it) and `docs/orchestration-v2/provider-capability-system.md`,
// T3 commit 0bc9b57b930b551352c75fb05bf534e4cb1052db. Plain TypeScript, no Effect. Kept: sessions, threads, turns, streaming,
// tools, planning, context, identity. Left out, because a Hearth turn touches a house and not a working tree: approvals for
// shell and file changes, checkpoints, subagents, MCP apps. See docs/rebuild/t3-copied-files.md.
/**
 * What a provider can do, said once by its adapter and read by the loop, so behaviour follows from capability and never from
 * a provider's name. Every feature says what it does when the capability is missing (`steerMode`, `terminalIsInferred`).
 */

/** How far to trust a provider's own ids: `strong` use them, `weak` use them with a count, `none` allocate our own. */
export type RefStrength = "strong" | "weak" | "none";

export interface ProviderCapabilities {
  sessions: {
    supportsModelSwitchInSession: boolean;
    pendingRequestsSurviveRestart: boolean;
  };
  threads: {
    canResumeThread: boolean;
    canRollbackThread: boolean;
    exposesNativeThreadId: boolean;
  };
  turns: {
    exposesNativeTurnId: boolean;
    emitsTurnStarted: boolean;
    emitsTurnCompleted: boolean;
    supportsInterrupt: boolean;
    supportsActiveSteering: boolean;
    /** Some providers take text only: a steer with a picture then restarts the turn instead. */
    activeSteeringAcceptsAttachments: boolean;
    supportsSteeringByInterruptRestart: boolean;
    supportsQueuedMessages: boolean;
    terminalStatusQuality: "strong" | "weak" | "none";
  };
  streaming: {
    streamsAssistantText: boolean;
    streamsReasoning: boolean;
    streamsToolOutput: boolean;
    streamsPlanText: boolean;
    emitsMessageCompleted: boolean;
  };
  tools: {
    exposesToolItemIds: boolean;
    emitsToolStarted: boolean;
    emitsToolCompleted: boolean;
    /** The house tools reach the provider as MCP tools (a server the provider connects to). */
    supportsMcpTools: boolean;
    /** The house tools reach the provider as callbacks it makes through its own protocol (Codex `dynamicTools`). */
    supportsDynamicToolCallbacks: boolean;
  };
  planning: {
    emitsPlanUpdated: boolean;
    supportsStructuredQuestions: boolean;
  };
  context: {
    acceptsDeveloperContext: boolean;
    acceptsSyntheticUserContext: boolean;
    canConsumeHandoffSummaries: boolean;
    supportsDeltaHandoff: boolean;
    maxRecommendedHandoffChars: number | null;
  };
  identity: {
    nativeThreadIds: RefStrength;
    nativeTurnIds: RefStrength;
    nativeItemIds: RefStrength;
    nativeRequestIds: RefStrength;
  };
}

/** Everything off: an adapter says what it can do by overriding this. */
export const NO_CAPABILITIES: ProviderCapabilities = {
  sessions: { supportsModelSwitchInSession: false, pendingRequestsSurviveRestart: false },
  threads: { canResumeThread: false, canRollbackThread: false, exposesNativeThreadId: false },
  turns: {
    exposesNativeTurnId: false,
    emitsTurnStarted: false,
    emitsTurnCompleted: false,
    supportsInterrupt: false,
    supportsActiveSteering: false,
    activeSteeringAcceptsAttachments: false,
    supportsSteeringByInterruptRestart: false,
    supportsQueuedMessages: false,
    terminalStatusQuality: "none",
  },
  streaming: {
    streamsAssistantText: false,
    streamsReasoning: false,
    streamsToolOutput: false,
    streamsPlanText: false,
    emitsMessageCompleted: false,
  },
  tools: {
    exposesToolItemIds: false,
    emitsToolStarted: false,
    emitsToolCompleted: false,
    supportsMcpTools: false,
    supportsDynamicToolCallbacks: false,
  },
  planning: { emitsPlanUpdated: false, supportsStructuredQuestions: false },
  context: {
    acceptsDeveloperContext: false,
    acceptsSyntheticUserContext: false,
    canConsumeHandoffSummaries: false,
    supportsDeltaHandoff: false,
    maxRecommendedHandoffChars: null,
  },
  identity: { nativeThreadIds: "none", nativeTurnIds: "none", nativeItemIds: "none", nativeRequestIds: "none" },
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** `NO_CAPABILITIES` with the given groups' fields replaced. */
export function defineCapabilities(overrides: DeepPartial<ProviderCapabilities>): ProviderCapabilities {
  const base = NO_CAPABILITIES as unknown as Record<string, Record<string, unknown>>;
  const given = overrides as unknown as Record<string, Record<string, unknown> | undefined>;
  const out: Record<string, Record<string, unknown>> = {};
  for (const group of Object.keys(base)) out[group] = { ...base[group], ...(given[group] ?? {}) };
  return out as unknown as ProviderCapabilities;
}

/**
 * How a message sent while a turn runs reaches the AI (T3: `feature-lifecycles.md`, "Steering And Queueing Messages"):
 * in place where the provider can take it, by interrupting and restarting the turn where it can only stop and start, queued
 * for after the turn otherwise, and refused where it cannot even be stopped.
 */
export type SteerMode = "in-place" | "restart" | "queue" | "unsupported";

export function steerMode(capabilities: ProviderCapabilities, message: { hasAttachments: boolean }): SteerMode {
  const { turns } = capabilities;
  if (turns.supportsActiveSteering && (!message.hasAttachments || turns.activeSteeringAcceptsAttachments)) return "in-place";
  if (turns.supportsSteeringByInterruptRestart && turns.supportsInterrupt) return "restart";
  if (turns.supportsQueuedMessages) return "queue";
  return "unsupported";
}

/** Without a trustworthy end-of-turn signal the loop closes the turn itself, from what it saw, and marks the end as inferred. */
export function terminalIsInferred(capabilities: ProviderCapabilities): boolean {
  return capabilities.turns.terminalStatusQuality !== "strong";
}

/** Whether a provider can be handed the summary of what it missed when the person switches back to it (T3 `ContextCapabilities`). */
export function acceptsHandoff(capabilities: ProviderCapabilities): boolean {
  const { context } = capabilities;
  return context.canConsumeHandoffSummaries && (context.acceptsDeveloperContext || context.acceptsSyntheticUserContext);
}

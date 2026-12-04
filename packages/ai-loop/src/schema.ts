import { z } from "zod";
import type { AgentCommand, AgentEvent } from "./contract";
import { PROVIDER_IDS } from "./provider";

const providerId = z.enum(PROVIDER_IDS);
const providerRef = z.object({ provider: providerId, id: z.string() });

const userImagePart = z.object({
  type: z.literal("image"),
  dataUrl: z.string(),
  name: z.string(),
  mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  bytes: z.number(),
  inline: z.boolean().optional(),
});

const userPart = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  userImagePart,
  z.object({ type: z.literal("file"), name: z.string(), path: z.string(), bytes: z.number() }),
  z.object({
    type: z.literal("mention"),
    kind: z.enum(["element", "room", "level", "selection"]),
    ids: z.array(z.string()),
    label: z.string(),
  }),
]);

const toolResult = z.object({
  ok: z.boolean(),
  text: z.string(),
  effect: z
    .object({
      addedIds: z.array(z.string()).optional(),
      changedIds: z.array(z.string()).optional(),
      removedIds: z.array(z.string()).optional(),
      selectedIds: z.array(z.string()).optional(),
      focusIds: z.array(z.string()).optional(),
      levelId: z.string().optional(),
      view: z.enum(["plan", "three", "split", "explore"]).optional(),
      systemId: z.string().optional(),
    })
    .optional(),
  data: z.unknown().optional(),
  changes: z
    .object({
      added: z.array(z.string()).optional(),
      changed: z.array(z.string()).optional(),
      removed: z.array(z.string()).optional(),
      sentence: z.string().optional(),
    })
    .optional(),
  issues: z
    .object({
      errors: z.number(),
      warnings: z.number(),
      sample: z.array(z.string()),
      info: z.number().optional(),
      blocking: z.number().optional(),
      groups: z
        .array(
          z.object({
            code: z.string(),
            severity: z.enum(["error", "warning", "info"]),
            title: z.string(),
            count: z.number(),
            suggestion: z.string().optional(),
            elementIds: z.array(z.string()),
            levelId: z.string().optional(),
            blocking: z.boolean(),
          }),
        )
        .optional(),
    })
    .optional(),
});

const agentItem = z.discriminatedUnion("type", [
  z.object({ type: z.literal("userMessage"), id: z.string(), parts: z.array(userPart) }),
  z.object({
    type: z.literal("agentMessage"),
    id: z.string(),
    text: z.string(),
    phase: z.string().optional(),
  }),
  z.object({
    type: z.literal("reasoning"),
    id: z.string(),
    summary: z.array(z.string()),
    content: z.array(z.string()),
  }),
  z.object({ type: z.literal("plan"), id: z.string(), text: z.string() }),
  z.object({
    type: z.literal("toolCall"),
    id: z.string(),
    callId: z.string(),
    tool: z.string(),
    args: z.unknown(),
    status: z.enum(["running", "done", "failed"]),
    result: toolResult.optional(),
    startedAtMs: z.number(),
    completedAtMs: z.number().optional(),
  }),
  z.object({
    type: z.literal("question"),
    id: z.string(),
    questions: z.array(
      z.object({
        id: z.string(),
        header: z.string(),
        question: z.string(),
        options: z.array(z.object({ label: z.string(), description: z.string().optional() })).optional(),
      }),
    ),
    isBlocking: z.boolean(),
  }),
  z.object({ type: z.literal("other"), id: z.string(), providerType: z.string() }),
]);

const eventShapes = [
  z.object({
    type: z.literal("host.ready"),
    activeTurn: z.object({ threadId: z.string(), turnId: z.string(), houseId: z.string().optional() }).nullable().optional(),
    activeTurns: z.array(z.object({ threadId: z.string(), turnId: z.string(), houseId: z.string().optional() })).optional(),
    account: z.object({
      installed: z.boolean(),
      authenticated: z.boolean(),
      authMethod: z.enum(["chatgpt", "api-key", "none"]),
      message: z.string().optional(),
      partner: z.string().optional(),
      partnerLabel: z.string().optional(),
    }),
    models: z.array(z.object({
      id: z.string(),
      provider: providerId.optional(),
      displayName: z.string(),
      description: z.string(),
      efforts: z.array(z.string()),
      defaultEffort: z.string(),
      supportsImages: z.boolean(),
      isDefault: z.boolean(),
      hidden: z.boolean(),
      isLegacy: z.boolean().optional(),
      badge: z.literal("new").optional(),
      unavailable: z.boolean().optional(),
    })),
    providers: z.array(z.object({
      id: providerId,
      label: z.string(),
      installed: z.boolean(),
      authenticated: z.boolean(),
      status: z.enum(["ready", "setup", "unavailable", "loading"]),
      message: z.string().optional(),
    })).optional(),
    defaultProvider: providerId.optional(),
    version: z.string(),
  }),
  z.object({
    type: z.literal("host.auth.changed"),
    authenticated: z.boolean(),
    authMethod: z.enum(["chatgpt", "api-key", "none"]),
  }),
  z.object({
    type: z.literal("host.login.pending"),
    method: z.enum(["chatgpt", "chatgptDeviceCode"]),
    authUrl: z.string().optional(),
    verificationUrl: z.string().optional(),
    userCode: z.string().optional(),
  }),
  z.object({
    type: z.literal("thread.started"),
    threadId: z.string(),
    providerThread: providerRef,
    model: z.string(),
    effort: z.string(),
  }),
  z.object({ type: z.literal("thread.title"), threadId: z.string(), title: z.string() }),
  z.object({
    type: z.literal("turn.started"),
    threadId: z.string(),
    turnId: z.string(),
    providerTurn: providerRef.optional(),
    houseId: z.string().optional(),
    atMs: z.number(),
  }),
  z.object({
    type: z.literal("turn.completed"),
    threadId: z.string(),
    turnId: z.string(),
    status: z.enum(["inProgress", "completed", "interrupted", "failed"]),
    durationMs: z.number(),
    error: z.object({ message: z.string(), code: z.string().optional() }).optional(),
  }),
  z.object({
    type: z.literal("turn.discarded"),
    threadId: z.string(),
    turnId: z.string(),
    atMs: z.number(),
  }),
  z.object({
    type: z.literal("turn.plan"),
    threadId: z.string(),
    turnId: z.string(),
    steps: z.array(z.object({
      step: z.string(),
      status: z.enum(["pending", "inProgress", "completed"]),
    })),
  }),
  z.object({
    type: z.literal("item.started"),
    threadId: z.string(),
    turnId: z.string(),
    item: agentItem,
    atMs: z.number(),
  }),
  z.object({
    type: z.literal("item.delta"),
    threadId: z.string(),
    turnId: z.string(),
    itemId: z.string(),
    stream: z.enum(["text", "reasoning", "reasoningSummary", "plan"]),
    delta: z.string(),
  }),
  z.object({
    type: z.literal("item.completed"),
    threadId: z.string(),
    turnId: z.string(),
    item: agentItem,
    atMs: z.number(),
  }),
  z.object({
    type: z.literal("tool.call"),
    houseId: z.string().optional(),
    threadId: z.string(),
    turnId: z.string(),
    callId: z.string(),
    itemId: z.string(),
    tool: z.string(),
    args: z.unknown(),
  }),
  z.object({
    type: z.literal("question.asked"),
    threadId: z.string(),
    turnId: z.string(),
    requestId: z.string(),
    item: z.object({
      type: z.literal("question"),
      id: z.string(),
      questions: z.array(
        z.object({
          id: z.string(),
          header: z.string(),
          question: z.string(),
          options: z.array(z.object({ label: z.string(), description: z.string().optional() })).optional(),
        }),
      ),
      isBlocking: z.boolean(),
    }),
  }),
  z.object({
    type: z.literal("usage"),
    threadId: z.string(),
    turnId: z.string(),
    input: z.number(),
    output: z.number(),
    total: z.number(),
    contextWindow: z.number().optional(),
  }),
  z.object({
    type: z.literal("visual.review.completed"),
    requestId: z.string(),
    problems: z.array(z.object({ imageIndex: z.number(), problem: z.string() })),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("error"),
    threadId: z.string().optional(),
    turnId: z.string().optional(),
    message: z.string(),
    code: z.string().optional(),
    willRetry: z.boolean(),
    steerId: z.string().optional(),
  }),
] as const;

const journalSeq = z.number().optional();
const journalEpoch = z.string().optional();
const journalLine = z.object({ seq: z.number(), atMs: z.number(), event: z.lazy((): z.ZodType<AgentEvent> => agentEventSchema) });

export const agentEventSchema: z.ZodType<AgentEvent> = z.discriminatedUnion("type", [
  ...eventShapes.map((shape) => shape.extend({ journalSeq, journalEpoch })),
  z.object({
    type: z.literal("journal.entries"),
    requestId: z.string(),
    threadId: z.string(),
    entries: z.array(journalLine),
    epoch: z.string().nullable(),
    lastSeq: z.number(),
    more: z.boolean(),
    reset: z.boolean(),
    journalSeq,
    journalEpoch,
  }),
] as unknown as Parameters<typeof z.discriminatedUnion>[1]) as unknown as z.ZodType<AgentEvent>;

export const agentCommandSchema: z.ZodType<AgentCommand> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("thread.start"),
    threadId: z.string(),
    settings: z.object({ model: z.string(), effort: z.string(), practice: z.boolean().optional() }),
    developerInstructions: z.string(),
  }),
  z.object({
    type: z.literal("thread.resume"),
    threadId: z.string(),
    providerThread: providerRef,
    settings: z.object({ model: z.string(), effort: z.string(), practice: z.boolean().optional() }),
    developerInstructions: z.string(),
  }),
  z.object({
    type: z.literal("turn.start"),
    threadId: z.string(),
    turnId: z.string(),
    input: z.array(userPart),
    houseContext: z.string(),
    houseId: z.string().optional(),
    settings: z.object({ model: z.string(), effort: z.string(), practice: z.boolean().optional() }),
    rollbackTurnIds: z.array(z.string()).optional(),
    contextImages: z.array(userImagePart).optional(),
  }),
  z.object({
    type: z.literal("thread.rollback"),
    threadId: z.string(),
    turnIds: z.array(z.string()),
  }),
  z.object({
    type: z.literal("turn.steer"),
    threadId: z.string(),
    turnId: z.string().optional(),
    steerId: z.string().optional(),
    input: z.array(userPart),
  }),
  z.object({ type: z.literal("turn.interrupt"), threadId: z.string(), turnId: z.string().optional() }),
  z.object({ type: z.literal("tool.result"), callId: z.string(), result: toolResult }),
  z.object({
    type: z.literal("question.answer"),
    requestId: z.string(),
    answers: z.record(z.string(), z.object({ answers: z.array(z.string()) })),
  }),
  z.object({ type: z.literal("models.list") }),
  z.object({
    type: z.literal("visual.review"),
    requestId: z.string(),
    images: z.array(z.string()),
  }),
  z.object({
    type: z.literal("provider.refresh"),
    provider: providerId,
  }),
  z.object({
    type: z.literal("auth.login"),
    provider: providerId.optional(),
    method: z.enum(["chatgpt", "chatgptDeviceCode"]),
  }),
  z.object({ type: z.literal("auth.logout") }),
  z.object({ type: z.literal("thread.setTitle"), threadId: z.string(), title: z.string() }),
  z.object({ type: z.literal("journal.forget"), threadId: z.string() }),
  z.object({ type: z.literal("journal.read"), requestId: z.string(), threadId: z.string(), afterSeq: z.number(), epoch: z.string().optional(), limit: z.number().optional() }),
]);

type RuntimeNoticeKind =
  | "capacity"
  | "sign-in"
  | "network"
  | "timeout"
  | "limit"
  | "interrupted"
  | "unknown";

interface RuntimeNotice {
  fingerprint: string;
  kind: RuntimeNoticeKind;
  severity: "error" | "warning";
  title: string;
  body: string;
  suggestion: string;
  retryable: boolean;
  repeats: number;
}

const CAPACITY =
  /serveroverloaded|atcapacity|try a different model|overloaded|capacity/i;
const SIGN_IN =
  /not logged in|not authenticated|logged out|unauthorized|missing bearer|sign[- ]?in|login/i;
const LIMIT = /usagelimit|usage limit|quota|rate limit|too many requests/i;
const NETWORK =
  /network|offline|econnrefused|etimedout|fetch failed|failed to fetch|dns|unavailable/i;
const INTERRUPTED = /interrupt|aborted|cancel(led)?|stopped/i;
const STACK_OR_PATH = /(?:\/[\w.-]+){3,}|at \S+ \(|(?:Error|TypeError|RangeError):/i;

function blobOf(message: string, code?: string): string {
  return `${code ?? ""} ${message}`.replace(/[_-]/g, " ").trim();
}

function tidyBody(message: string): string {
  const trimmed = message.replace(/\s+/g, " ").trim();
  if (!trimmed) return "Something got in the way of this step.";
  if (STACK_OR_PATH.test(trimmed) || trimmed.length > 220) {
    return "Something got in the way of this step.";
  }
  return trimmed;
}

export function classifyRuntimeNotice(input: {
  message: string;
  code?: string;
  willRetry?: boolean;
}): RuntimeNotice {
  const blob = blobOf(input.message, input.code);
  const body = tidyBody(input.message);

  if (CAPACITY.test(blob) || input.code === "serverOverloaded") {
    return {
      fingerprint: "capacity",
      kind: "capacity",
      severity: "warning",
      title: "The design partner is busy",
      body: "This model is at capacity right now.",
      suggestion: "Try again in a moment, or switch to another model.",
      retryable: true,
      repeats: 1,
    };
  }
  if (LIMIT.test(blob) || input.code === "usageLimitExceeded") {
    return {
      fingerprint: "limit",
      kind: "limit",
      severity: "warning",
      title: "This session has used its allowance",
      body: "The design partner paused because usage ran out for now.",
      suggestion: "Wait for the window to reset, or pick another model.",
      retryable: false,
      repeats: 1,
    };
  }
  if (SIGN_IN.test(blob) || input.code === "unauthorized") {
    return {
      fingerprint: "sign-in",
      kind: "sign-in",
      severity: "error",
      title: "The design partner is not signed in",
      body: "Hearth needs you signed in before it can keep drawing.",
      suggestion: "Sign in, then try this step again.",
      retryable: false,
      repeats: 1,
    };
  }
  if (input.code === "timeout") {
    return {
      fingerprint: "timeout",
      kind: "timeout",
      severity: "error",
      title: "The design partner didn’t answer",
      body: "No reply came back in time, so Hearth stopped waiting.",
      suggestion: "Retry, or pick another model.",
      retryable: true,
      repeats: 1,
    };
  }
  if (NETWORK.test(blob) || input.code === "network") {
    return {
      fingerprint: "network",
      kind: "network",
      severity: "error",
      title: "Check your internet connection",
      body: "Hearth could not reach the design partner.",
      suggestion: "Reconnect to the internet, then retry.",
      retryable: true,
      repeats: 1,
    };
  }
  if (INTERRUPTED.test(blob) || input.code === "interrupted") {
    return {
      fingerprint: "interrupted",
      kind: "interrupted",
      severity: "warning",
      title: "This step was stopped",
      body: "Nothing more was applied.",
      suggestion: "Ask again if you still want that change.",
      retryable: true,
      repeats: 1,
    };
  }

  const fingerprint = `unknown:${(input.code ?? body).slice(0, 80).toLowerCase()}`;
  return {
    fingerprint,
    kind: "unknown",
    severity: "error",
    title: "This step did not finish",
    body,
    suggestion: input.willRetry ? "Hearth will try once more." : "Retry, or rephrase what you wanted.",
    retryable: true,
    repeats: 1,
  };
}

export function runtimeNoticeRepeatLabel(repeats: number): string | undefined {
  if (repeats < 2) return undefined;
  return `Same snag ×${repeats}`;
}

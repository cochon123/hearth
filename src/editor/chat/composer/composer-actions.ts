export type ComposerActionState = "send" | "stop" | "stop-and-steer" | "waiting";

export function composerActionState(input: {
  running: boolean;
  blockingQuestion: boolean;
  hasSendableContent: boolean;
}): ComposerActionState {
  if (input.blockingQuestion) return "waiting";
  if (input.running) return input.hasSendableContent ? "stop-and-steer" : "stop";
  return "send";
}

/** ChatGPT sign-in, not merely a live local helper socket. */
export function composerIsSignedIn(input: { authenticated: boolean; rehearsal: boolean }): boolean {
  return input.authenticated || input.rehearsal;
}

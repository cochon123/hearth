import { describe, expect, it } from "vitest";
import { composerConnectLabel } from "@/editor/panels/account-copy";
import { composerActionState, composerIsSignedIn } from "./composer-actions";

describe("steer/stop state machine", () => {
  it("sends when idle with content", () => {
    expect(
      composerActionState({ running: false, blockingQuestion: false, hasSendableContent: true }),
    ).toBe("send");
  });

  it("shows stop while running", () => {
    expect(
      composerActionState({ running: true, blockingQuestion: false, hasSendableContent: false }),
    ).toBe("stop");
  });

  it("adds send-to-steer when running with content", () => {
    expect(
      composerActionState({ running: true, blockingQuestion: false, hasSendableContent: true }),
    ).toBe("stop-and-steer");
  });

  it("waits when a question is blocking", () => {
    expect(
      composerActionState({ running: true, blockingQuestion: true, hasSendableContent: true }),
    ).toBe("waiting");
  });
});

describe("composer sign-in", () => {
  it("does not treat a live helper socket as ChatGPT sign-in", () => {
    expect(composerIsSignedIn({ authenticated: false, rehearsal: false })).toBe(false);
    expect(composerIsSignedIn({ authenticated: true, rehearsal: false })).toBe(true);
    expect(composerIsSignedIn({ authenticated: false, rehearsal: true })).toBe(true);
  });

  it("asks to connect a provider until a specific one is selected", () => {
    expect(composerConnectLabel()).toBe("Connect your AI");
    expect(composerConnectLabel("")).toBe("Connect your AI");
    expect(composerConnectLabel("Claude")).toBe("Connect Claude");
  });
});

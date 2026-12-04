import { describe, expect, it } from "vitest";
import { acceptsHandoff, defineCapabilities, NO_CAPABILITIES, steerMode, terminalIsInferred } from "./capabilities";

describe("what a provider can do decides what the loop does, never the provider's name", () => {
  it("says everything is off until an adapter turns it on, and keeps the groups it did not name", () => {
    const caps = defineCapabilities({ turns: { supportsInterrupt: true } });
    expect(caps.turns.supportsInterrupt).toBe(true);
    expect(caps.turns.supportsActiveSteering).toBe(false);
    expect(caps.threads).toEqual(NO_CAPABILITIES.threads);
    expect(NO_CAPABILITIES.turns.supportsInterrupt).toBe(false); // the default is never changed in place
  });

  it("steers in place where the provider can, restarts where it can only stop and start, queues, or refuses", () => {
    const inPlace = defineCapabilities({ turns: { supportsActiveSteering: true, activeSteeringAcceptsAttachments: true } });
    const textOnly = defineCapabilities({ turns: { supportsActiveSteering: true, supportsSteeringByInterruptRestart: true, supportsInterrupt: true } });
    const restartOnly = defineCapabilities({ turns: { supportsSteeringByInterruptRestart: true, supportsInterrupt: true } });
    const queueOnly = defineCapabilities({ turns: { supportsQueuedMessages: true } });
    expect(steerMode(inPlace, { hasAttachments: true })).toBe("in-place");
    // a provider that takes text only restarts the turn for a message with a picture
    expect(steerMode(textOnly, { hasAttachments: false })).toBe("in-place");
    expect(steerMode(textOnly, { hasAttachments: true })).toBe("restart");
    expect(steerMode(restartOnly, { hasAttachments: false })).toBe("restart");
    expect(steerMode(queueOnly, { hasAttachments: false })).toBe("queue");
    expect(steerMode(NO_CAPABILITIES, { hasAttachments: false })).toBe("unsupported");
  });

  it("does not restart a turn it cannot interrupt", () => {
    const caps = defineCapabilities({ turns: { supportsSteeringByInterruptRestart: true, supportsInterrupt: false } });
    expect(steerMode(caps, { hasAttachments: false })).toBe("unsupported");
  });

  it("closes a turn itself when the provider's end-of-turn signal is not strong", () => {
    expect(terminalIsInferred(defineCapabilities({ turns: { terminalStatusQuality: "strong" } }))).toBe(false);
    expect(terminalIsInferred(defineCapabilities({ turns: { terminalStatusQuality: "weak" } }))).toBe(true);
    expect(terminalIsInferred(NO_CAPABILITIES)).toBe(true);
  });

  it("hands a provider what it missed only when it can read it", () => {
    expect(acceptsHandoff(NO_CAPABILITIES)).toBe(false);
    expect(acceptsHandoff(defineCapabilities({ context: { canConsumeHandoffSummaries: true } }))).toBe(false);
    expect(acceptsHandoff(defineCapabilities({ context: { canConsumeHandoffSummaries: true, acceptsDeveloperContext: true } }))).toBe(true);
  });
});

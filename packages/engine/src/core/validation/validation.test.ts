import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import {
  askAboutFindingsPrompt,
  classifyRuntimeNotice,
  collapsedHeadline,
  collectIssues,
  compareIssues,
  defineIssue,
  diagnosticCode,
  diagnosticCodeFromId,
  findingsSummary,
  groupIssues,
  headlineTone,
  isIssueBlocking,
  issueMarks,
  normalizeIssue,
  pruneDismissedKeys,
  severityLabel,
  withoutDismissed,
  type Issue,
} from "@/core/validation";

function finding(partial: Partial<Issue> & Pick<Issue, "id" | "message">): Issue {
  return {
    systemId: "architecture",
    severity: "error",
    elementIds: [],
    ...partial,
  };
}

describe("diagnostic codes", () => {
  it("maps known ids to catalog codes, including multi-subject overlaps", () => {
    expect(diagnosticCodeFromId("arch.door.overlap.d1.d2")).toBe("arch.door.overlap");
    expect(diagnosticCodeFromId("electrical.panel.absent")).toBe("electrical.panel.absent");
    expect(diagnosticCodeFromId("electrical.gfci.missing.rec_k")).toBe("electrical.gfci.missing");
    expect(diagnosticCodeFromId("plumbing.plant.noheater")).toBe("plumbing.plant.noheater");
  });

  it("strips element subjects when the catalog does not know the code", () => {
    const issue = finding({
      id: "custom.rule.wall_1",
      message: "Custom",
      elementIds: ["wall_1"],
    });
    expect(diagnosticCode(issue)).toBe("custom.rule");
  });
});

describe("normalizeIssue", () => {
  it("fills title, suggestion, group key, and blocking from the catalog", () => {
    const issue = normalizeIssue(
      finding({
        id: "electrical.smoke.bedroom.bed",
        systemId: "electrical",
        message: `Bedroom “North” has no smoke detector.`,
        elementIds: ["bed"],
        levelId: "L1",
      }),
    );
    expect(issue.code).toBe("electrical.smoke.bedroom");
    expect(issue.title).toBe("This bedroom has no smoke detector");
    expect(issue.suggestion).toMatch(/smoke detector/i);
    expect(issue.blocking).toBe(true);
    expect(issue.groupKey).toBe("electrical.smoke.bedroom:L1");
    expect(issue.roomId).toBeUndefined();
  });

  it("keeps house-wide findings in one group", () => {
    const issue = normalizeIssue(
      finding({
        id: "plumbing.plant.noheater",
        systemId: "plumbing",
        severity: "warning",
        message: "This house has plumbing fixtures but no water heater.",
        elementIds: ["sink"],
        levelId: "L1",
      }),
    );
    expect(issue.groupKey).toBe("plumbing.plant.noheater");
    expect(issue.blocking).toBe(false);
  });

  it("does not override an explicit title", () => {
    const issue = normalizeIssue(
      finding({
        id: "arch.wall.short.w1",
        title: "Custom title",
        message: "Wall is tiny.",
        elementIds: ["w1"],
      }),
    );
    expect(issue.title).toBe("Custom title");
  });
});

describe("collectIssues", () => {
  it("dedupes by id and sorts errors first", () => {
    const model = createEmptyHouse();
    const issues = collectIssues(model, [
      {
        id: "architecture",
        validate: () => [
          finding({ id: "b", severity: "info", message: "Note", elementIds: [] }),
          finding({ id: "a", severity: "error", message: "Bad", elementIds: [] }),
          finding({ id: "a", severity: "error", message: "Duplicate", elementIds: [] }),
        ],
      },
    ]);
    expect(issues.map((issue) => issue.id)).toEqual(["a", "b"]);
    expect(issues[0]?.title).toBeTruthy();
  });
});

describe("groupIssues", () => {
  it("coalesces the same code on one storey", () => {
    const a = normalizeIssue(
      finding({
        id: "electrical.gfci.missing.r1",
        systemId: "electrical",
        message: "Outlet A is not GFCI-protected.",
        elementIds: ["r1"],
        levelId: "L1",
      }),
    );
    const b = normalizeIssue(
      finding({
        id: "electrical.gfci.missing.r2",
        systemId: "electrical",
        message: "Outlet B is not GFCI-protected.",
        elementIds: ["r2"],
        levelId: "L1",
      }),
    );
    const groups = groupIssues([a, b]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.count).toBe(2);
    expect(groups[0]?.title).toBe("2 outlets that should be GFCI-protected");
    expect(groups[0]?.elementIds).toEqual(["r1", "r2"]);
  });

  it("keeps different codes apart", () => {
    const a = normalizeIssue(
      finding({
        id: "arch.wall.short.w1",
        message: "Short",
        elementIds: ["w1"],
        levelId: "L1",
      }),
    );
    const b = normalizeIssue(
      finding({
        id: "arch.door.overlap.d1.d2",
        message: "Overlap",
        elementIds: ["d1", "d2"],
        levelId: "L1",
      }),
    );
    expect(groupIssues([a, b])).toHaveLength(2);
  });
});

describe("lifecycle", () => {
  it("hides dismissed groups and restores them after the cause is gone", () => {
    const issue = normalizeIssue(
      finding({
        id: "hvac.bath.no-fan.bath",
        systemId: "hvac",
        severity: "warning",
        message: "Bathroom has no exhaust fan.",
        elementIds: ["bath"],
        levelId: "L1",
      }),
    );
    const dismissed = new Set([issue.groupKey!]);
    expect(withoutDismissed([issue], dismissed)).toEqual([]);
    expect(pruneDismissedKeys([issue.groupKey!], [])).toEqual([]);
    expect(pruneDismissedKeys([issue.groupKey!], [issue])).toEqual([issue.groupKey]);
  });
});

describe("presentation", () => {
  it("uses plain language, not coding words", () => {
    expect(severityLabel("error")).toBe("Needs a fix");
    expect(severityLabel("warning")).toBe("Worth a look");
    const issues = [
      normalizeIssue(
        finding({
          id: "electrical.smoke.bedroom.bed",
          systemId: "electrical",
          message: "Bedroom has no smoke detector.",
          elementIds: ["bed"],
          levelId: "L1",
        }),
      ),
    ];
    expect(findingsSummary(issues)).toBe("1 needs a fix");
    const prompt = askAboutFindingsPrompt(issues);
    expect(prompt).toMatch(/smoke detector/i);
    expect(prompt).not.toMatch(/\b(diff|terminal|worktree|repo|file|command|tool call)\b/i);
  });

  it("leads the closed summary with what stops the build, then what is unknown, then notes", () => {
    const notes = Array.from({ length: 10 }, (_, i) =>
      normalizeIssue(finding({ id: `hvac.note.n${i}`, systemId: "hvac", severity: "info", message: `Note ${i}` })),
    );
    const lotGaps = [
      { kind: "context" as const, title: "Where the house will stand is not set", short: "location not set" },
      { kind: "context" as const, title: "There is no lot", short: "no lot yet" },
    ];
    expect(collapsedHeadline(notes, lotGaps)).toBe("Location not set and no lot yet · 10 notes");
    expect(headlineTone(notes, lotGaps)).toBe("context");

    const error = normalizeIssue(finding({ id: "arch.wall.short.w1", message: "Too short", elementIds: ["w1"] }));
    const more = [...lotGaps, { kind: "context" as const, title: "Ground", short: "ground not described" }];
    expect(collapsedHeadline([error, ...notes], more)).toBe(
      "1 needs a fix · Location not set, no lot yet and 1 more · 10 notes",
    );
    expect(headlineTone([error], more)).toBe("problem");

    // One gap alone reads in full; no gaps keeps the findings summary.
    expect(collapsedHeadline([], [lotGaps[1]!])).toBe("There is no lot");
    expect(collapsedHeadline(notes)).toBe("10 notes");
    expect(collapsedHeadline([])).toBe("The plan looks clear");
    expect(headlineTone([])).toBe("clear");
  });

  it("marks the worst finding per element", () => {
    const marks = issueMarks([
      normalizeIssue(
        finding({
          id: "arch.wall.openings.w1",
          severity: "warning",
          message: "Mostly openings",
          elementIds: ["w1"],
          levelId: "L1",
        }),
      ),
      normalizeIssue(
        finding({
          id: "arch.wall.short.w1",
          message: "Too short",
          elementIds: ["w1"],
          levelId: "L1",
        }),
      ),
    ]);
    expect(marks).toEqual([
      expect.objectContaining({ elementId: "w1", severity: "error", code: "arch.wall.short" }),
    ]);
  });
});

describe("defineIssue", () => {
  it("builds a stable id from code and subject", () => {
    const issue = defineIssue({
      code: "arch.wall.short",
      systemId: "architecture",
      severity: "error",
      message: "Too short.",
      elementIds: ["wall_9"],
      levelId: "L1",
      fix: { type: "element.remove", payload: { id: "wall_9" } },
    });
    expect(issue.id).toBe("arch.wall.short.wall_9");
    expect(issue.fixLabel).toBe("Remove wall");
    expect(isIssueBlocking(issue)).toBe(true);
  });
});

describe("runtime notices", () => {
  it("classifies capacity, sign-in, and stack dumps", () => {
    expect(classifyRuntimeNotice({ message: "Selected model is at capacity", code: "serverOverloaded" })).toMatchObject({
      kind: "capacity",
      title: "The design partner is busy",
      retryable: true,
    });
    expect(classifyRuntimeNotice({ message: "not authenticated", code: "unauthorized" }).kind).toBe("sign-in");
    // A silent partner is not an internet problem.
    expect(classifyRuntimeNotice({ message: "Hearth did not receive a response after 30 seconds.", code: "timeout" })).toMatchObject({
      kind: "timeout",
      retryable: true,
    });
    const dump = classifyRuntimeNotice({
      message: "TypeError: x is null\n    at foo (src/agent/host.ts:12:3)",
    });
    expect(dump.body).toBe("Something got in the way of this step.");
    expect(dump.title).toBe("This step did not finish");
  });
});

describe("compareIssues", () => {
  it("orders blocking errors ahead of notes", () => {
    const error = normalizeIssue(finding({ id: "a", message: "A", severity: "error" }));
    const note = normalizeIssue(finding({ id: "b", message: "B", severity: "info" }));
    expect(compareIssues(error, note)).toBeLessThan(0);
  });
});

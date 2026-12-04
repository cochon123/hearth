import { describe, expect, it } from "vitest"
import { resumeManifest, type RunManifest } from "./resume"

const old: RunManifest = {
  label: "test",
  gitSha: "a",
  provider: "codex",
  model: "terra",
  effort: "low",
  scenarioIds: ["a"],
  turnTimeoutMs: 10,
  setupTimeoutMs: 10,
}

describe("resume", () => {
  it("records revisions and refuses changed inference code or settings", () => {
    expect(resumeManifest(old, { ...old, gitSha: "b" }, true, true).executionGitShas).toEqual(["a", "b"])
    expect(() => resumeManifest(old, { ...old, gitSha: "b" }, true, false)).toThrow(/cannot be resumed/)
    expect(() => resumeManifest(old, { ...old, model: "other" }, true, true)).toThrow(/model changed/)
    expect(() => resumeManifest(old, { ...old, scenarioIds: ["b"] }, true, true)).toThrow(/scenarioIds changed/)
  })
})

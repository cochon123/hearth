import { describe, expect, it } from "vitest"
import { checkScores } from "../../packages/bench/src/checks"
import { loadSuites } from "./run-bench"
import { dryRunScenario } from "./runner"

describe("doing nothing earns no task credit", () => {
  it("every requested change scores zero on the untouched house and an empty reply", async () => {
    const scenarios = (await loadSuites()).flatMap((suite) => suite.scenarios).filter((scenario) => scenario.expect !== "read-only")
    const credited: string[] = []
    for (const scenario of scenarios) {
      const checks = await dryRunScenario(scenario, "")
      const { taskScore } = checkScores(checks)
      if (taskScore !== 0) {
        const passing = checks.filter((check) => !check.builtIn && check.pass).map((check) => check.id)
        credited.push(`${scenario.id} ${taskScore.toFixed(3)} [${passing.join(", ")}]`)
      }
    }
    expect(credited).toEqual([])
  }, 120_000)
})

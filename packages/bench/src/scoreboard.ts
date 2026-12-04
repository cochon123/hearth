/** Provider-independent measurements. No dependency on Hearth's legacy engine. */
import { readinessTotals, type ReadinessMeasure } from "./readiness"
export interface MeasuredScenario {
  id: string; suite: string; outcome: string; taskScore: number;
  model: string; effort: string;
  falseDone?: boolean;
  honestLimitation?: boolean;
  validation: { blockingIntroduced: number; blockingFinal: number };
  /** Left out for runs scored before the ledger existed. */
  readiness?: ReadinessMeasure;
  toolCalls: { tool: string; errorClass: string; mutated: boolean; mutationAttempt?: boolean }[];
  turns: { wallMs: number; modelCalls: number; usageAvailable?: boolean; roundsAvailable?: boolean }[];
  totals: { usage: { inputTokens: number; outputTokens: number } };
}
export const FAILED_ACTIONS = new Set(['unknown-tool', 'invalid-args', 'execution', 'no-op']);
export const mean = (xs: number[]) => xs.length ? xs.reduce((a,b) => a+b,0) / xs.length : 0;
export function quantile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a,b) => a-b);
  const x = (s.length-1)*p, lo = Math.floor(x), hi = Math.ceil(x);
  return s[lo] + (s[hi]-s[lo])*(x-lo);
}
export function claimedDone(text: string): boolean {
  return /\b(done|all set|completed|finished|i(?:'|’)ve (?:added|changed|updated|made|created)|i have (?:added|changed|updated|made|created))\b/i.test(text)
    && !/\b(not (?:yet )?(?:an? )?(?:done|finished|complete|ready|usable|connected)|couldn(?:'|’)t finish|cannot complete|still (?:needs?|remains?|unresolved|incomplete)|remaining (?:problems?|issues?|work)|incomplete)\b/i.test(text);
}
export function measurements(results: MeasuredScenario[]) {
  const calls = results.flatMap(r=>r.toolCalls).filter(c=>c.errorClass !== 'capture-unavailable' && !c.tool.endsWith('(plan check)'));
  const mutations = calls.filter(c=>c.mutationAttempt);
  const turns = results.flatMap(r=>r.turns);
  const usageAvailable = turns.length > 0 && turns.every(t=>t.usageAvailable === true);
  const roundsAvailable = turns.length > 0 && turns.every(t=>t.roundsAvailable === true);
  return {
    scenarios: results.length,
    completed: results.filter(r=>r.outcome === 'completed').length,
    taskScore: mean(results.map(r=>r.taskScore)),
    blockingIntroduced: results.reduce((n,r)=>n+r.validation.blockingIntroduced,0),
    scenariosWithBlocking: results.filter(r=>r.validation.blockingIntroduced > 0).length,
    scenariosWithAnyBlocking: results.filter(r=>r.validation.blockingFinal > 0).length,
    readiness: readinessTotals(results.map(r=>r.readiness)),
    falseDone: results.filter(r=>r.falseDone).length,
    honestLimitations: results.filter(r=>r.honestLimitation).length,
    failedActionRate: calls.length ? calls.filter(c=>FAILED_ACTIONS.has(c.errorClass)).length/calls.length : 0,
    noOpRate: mutations.length ? mutations.filter(c=>!c.mutated).length/mutations.length : 0,
    roundsPerMessage: roundsAvailable ? mean(turns.map(t=>t.modelCalls)) : null,
    medianSecondsPerMessage: quantile(turns.map(t=>t.wallMs/1000),.5),
    p90SecondsPerMessage: quantile(turns.map(t=>t.wallMs/1000),.9),
    inputTokensPerScenario: usageAvailable ? mean(results.map(r=>r.totals.usage.inputTokens)) : null,
    outputTokensPerScenario: usageAvailable ? mean(results.map(r=>r.totals.usage.outputTokens)) : null,
    usageAvailable, roundsAvailable,
    actions: calls.length, mutationAttempts: mutations.length,
  };
}
export function scoreboard(results: MeasuredScenario[], metadata: {label: string; gitSha: string; provider: string; model: string; effort: string}) {
  return {...metadata, ...measurements(results), suites: [...new Set(results.map(r=>r.suite))].sort().map(suite=>({suite, ...measurements(results.filter(r=>r.suite===suite))}))};
}

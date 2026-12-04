import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runDirectory } from '../../packages/bench/src/storage';
const KEYS = ['provider','model','effort','gitSha','scenarios','completed','taskScore','blockingIntroduced','scenariosWithBlocking','falseDone','failedActionRate','noOpRate','roundsPerMessage','medianSecondsPerMessage','p90SecondsPerMessage','inputTokensPerScenario','outputTokensPerScenario'];
export function compare(a: string,b: string) {
  if (!a || !b) throw new Error('Usage: pnpm bench compare <labelA> <labelB>');
  const load = (label:string) => JSON.parse(readFileSync(path.join(runDirectory(label),'summary.json'),'utf8'));
  const left=load(a),right=load(b);
  const format=(value:unknown)=>value === null ? 'unavailable' : typeof value === 'number' ? Number(value.toFixed(3)).toString() : String(value);
  console.log(`| measurement | ${a} | ${b} |\n| --- | ---: | ---: |`);
  for (const key of KEYS) console.log(`| ${key} | ${format(left[key])} | ${format(right[key])} |`);
  const rows = (r: Record<string, unknown>) => Object.entries((r.readiness ?? {}) as Record<string, unknown>);
  for (const [key] of rows(left).length ? rows(left) : rows(right)) console.log(`| readiness.${key} | ${format((left.readiness ?? {})[key] ?? null)} | ${format((right.readiness ?? {})[key] ?? null)} |`);
  // the mission number: houses ready and the shares of what is owed, on the repository's houses at the time each run was summarised
  const mission = (r: Record<string, unknown>) => (r.mission ?? {}) as Record<string, number>;
  for (const key of Object.keys(mission(left).housesReady === undefined ? mission(right) : mission(left))) console.log(`| mission.${key} | ${format(mission(left)[key] ?? null)} | ${format(mission(right)[key] ?? null)} |`);
  console.log('\nWhole-run summaries; use the same subset for a paired comparison.');
}

/** Offline, inspectable evidence inventory, with counts and two real trace excerpts per kind. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { failures } from '../../packages/bench/src/failures';
import { runDirectory } from '../../packages/bench/src/storage';
import { loadResults } from './report';
const args=process.argv.slice(2),byModel=args.includes('--group-model');
const labels=args.filter(arg=>!arg.startsWith('--')); 
if(!labels.length) throw new Error('Usage: pnpm tsx tools/bench/analyze.ts <label> [label...]');
const runs=labels.map(label=>({label,results:loadResults(runDirectory(label))}));
const grouped=new Map<string,{label:string;scenarios:number;completed:number;events:ReturnType<typeof failures>}>();
for(const run of runs) {
 const sample=run.results[0];
 const key=byModel && sample ? `${sample.provider}/${sample.model} (${sample.effort})` : run.label;
 const g=grouped.get(key) ?? {label:key,scenarios:0,completed:0,events:[]};
 g.scenarios+=run.results.length;g.completed+=run.results.filter(r=>r.outcome==='completed').length;
 g.events.push(...run.results.flatMap(failures).map(e=>({...e,scenario:byModel ? `${run.label}/${e.scenario}` : e.scenario})));
 grouped.set(key,g);
}
const groups=[...grouped.values()];
const kinds=[...new Set(groups.flatMap(g=>g.events.map(e=>e.kind)))].sort();
const lines=['# Failure evidence','', 'Counts are actions or distinct scenario-run pairs as labelled; repeated scenarios count once per run. Categories overlap; each failed task, failed action, no-op, introduced blocker and failed generic check is covered. Repeated identical observations are a trace proxy for circling, not a claim about the model’s intent. Visual misperception cannot be measured without rendered pictures.','',`| group | scenario runs | completed |`,`| --- | ---: | ---: |`,...groups.map(g=>`| ${g.label} | ${g.scenarios} | ${g.completed} |`),'',`| kind | unit | ${groups.map(g=>g.label).join(' | ')} |`,`| --- | --- | ${groups.map(()=>'---:').join(' | ')} |`];
for(const kind of kinds) {
 const unit=groups.flatMap(g=>g.events).find(e=>e.kind===kind)!.unit;
 lines.push(`| ${kind} | ${unit} | ${groups.map(g=>{const es=g.events.filter(e=>e.kind===kind);return unit==='actions'?es.length:new Set(es.map(e=>e.scenario)).size}).join(' | ')} |`);
}
for(const kind of kinds) {
 lines.push('',`## ${kind}`);
 for(const g of groups) {
  const seen=new Set<string>();
  const samples=g.events.filter(e=>e.kind===kind).filter(e=>{if(seen.has(e.scenario))return false;seen.add(e.scenario);return true}).slice(0,2);
  lines.push('',`**${g.label}**`);
  if(!samples.length)lines.push('No observed example.');
  for(const e of samples) lines.push('',`- ${e.scenario}: “${e.excerpt.replace(/\s+/g,' ').slice(0,650)}”`);
  if(samples.length===1)lines.push('Only one distinct scenario supplied this kind.');
 }
}
const out=path.join(runDirectory(labels[0]),'failure-evidence.md');
writeFileSync(out,lines.join('\n')+'\n');console.log(out);

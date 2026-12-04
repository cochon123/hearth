/** Reconcile inference-only usage from recorded protocol observations, excluding title generation. */
import {readFileSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './storage';
interface Usage {inputTokens:number;cachedInputTokens:number;outputTokens:number;reasoningTokens:number}
interface Result {
 id:string;turns:{continuations:number;modelCalls:number;usage:Usage;peakInputTokens:number;usageAvailable?:boolean;roundsAvailable?:boolean}[];
 totals:{modelCalls:number;usage:Usage;peakInputTokens:number};telemetrySource?:string;
}
interface Trace {type?:string;protocol?:string;method?:string;providerThread?:{id?:string};providerTurn?:{id?:string};codexThreadId?:string;codexTurnId?:string;params?:{threadId?:string;turnId?:string;tokenUsage?:{total?:{totalTokens?:number};last?:{inputTokens?:number;cachedInputTokens?:number;outputTokens?:number;reasoningOutputTokens?:number}}}}
export function codexMeasurements(trace:Trace[],turns:Result['turns']) {
 const owners=turns.flatMap((t,i)=>Array.from({length:1+t.continuations},()=>i));
 // (saved traces from before the contract named no provider say `codexThreadId` and `codexTurnId`)
 const started=trace.find(e=>e.type==='thread.started');const nativeThread=started?.providerThread?.id ?? started?.codexThreadId;
 const ownerByTurn=new Map<string,number>();let pass=0;
 for(const e of trace){const turnRef=e.providerTurn?.id ?? e.codexTurnId;if(e.type==='turn.started' && turnRef){ownerByTurn.set(turnRef,owners[pass++] ?? -1)}}
 const measured=turns.map(()=>({modelCalls:0,peakInputTokens:0,usage:{inputTokens:0,cachedInputTokens:0,outputTokens:0,reasoningTokens:0}}));
 const seen=new Set<string>();let valid=pass===owners.length && Boolean(nativeThread);
 for(const e of trace) {
  if(e.protocol!=='codex' || e.method!=='thread/tokenUsage/updated' || !e.params || e.params.threadId!==nativeThread)continue;
  const p=e.params,owner=ownerByTurn.get(p.turnId ?? ''),last=p.tokenUsage?.last;
  if(owner===undefined || owner<0 || !last || typeof last.inputTokens!=='number' || typeof last.outputTokens!=='number'){valid=false;continue}
  const key=JSON.stringify([p.turnId,p.tokenUsage?.total?.totalTokens,last]);
  if(seen.has(key))continue;seen.add(key);
  const m=measured[owner];m.modelCalls++;m.peakInputTokens=Math.max(m.peakInputTokens,last.inputTokens);
  m.usage.inputTokens+=last.inputTokens;m.usage.cachedInputTokens+=last.cachedInputTokens ?? 0;
  m.usage.outputTokens+=last.outputTokens;m.usage.reasoningTokens+=last.reasoningOutputTokens ?? 0;
 }
 return {valid:valid && measured.every(m=>m.modelCalls>0),measured};
}
export function reconcileCodexUsage(dir:string,results:Result[]) {
 let available=0;
 for(const r of results) {
  const file=path.join(dir,`${r.id}.json`),events=path.join(dir,`${r.id}.events.jsonl`);
  if(!existsSync(events))continue;
  const trace=readFileSync(events,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l) as Trace);
  const {valid,measured}=codexMeasurements(trace,r.turns);if(!valid)continue;
  mkdirSync(path.join(dir,'original-results'),{recursive:true});const backup=path.join(dir,'original-results',`${r.id}.json`);
  if(!existsSync(backup))copyFileSync(file,backup);
  r.turns.forEach((t,i)=>Object.assign(t,measured[i],{usageAvailable:true,roundsAvailable:true}));
  r.totals.modelCalls=measured.reduce((n,m)=>n+m.modelCalls,0);
  r.totals.peakInputTokens=Math.max(...measured.map(m=>m.peakInputTokens));
  r.totals.usage=measured.reduce((s,m)=>({inputTokens:s.inputTokens+m.usage.inputTokens,cachedInputTokens:s.cachedInputTokens+m.usage.cachedInputTokens,outputTokens:s.outputTokens+m.usage.outputTokens,reasoningTokens:s.reasoningTokens+m.usage.reasoningTokens}),{inputTokens:0,cachedInputTokens:0,outputTokens:0,reasoningTokens:0});
  r.telemetrySource='Codex usage notifications matched to the house thread and model pass; title inference excluded';
  writeJsonAtomic(file,r);available++;
 }
 return {scenarios:results.length,tokensAvailable:available,roundsAvailable:available};
}

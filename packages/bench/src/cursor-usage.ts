/** Read-only usage reconciliation, following T3 Code's accountUsage request contract.
 * Exact conversation IDs prevent attributing another conversation's usage to the bench.
 * The account endpoint aggregates each prompt; it does NOT supply model-round counts.
 */
import {readFileSync,writeFileSync,mkdirSync,existsSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {writeJsonAtomic} from './storage';
interface Usage {inputTokens:number;cachedInputTokens:number;outputTokens:number;reasoningTokens:number}
interface Result {
 id:string; model:string; effort:string; startedAt:string;
 turns:{continuations:number;modelCalls:number;usage:Usage;usageAvailable?:boolean;roundsAvailable?:boolean}[];
 totals:{modelCalls:number;usage:Usage};
 telemetrySource?:string;
}
interface AccountRow {conversationId?:string;model?:string;timestamp?:string|number;tokenUsage?:{inputTokens?:number;outputTokens?:number;cacheReadTokens?:number;cacheWriteTokens?:number}}
interface Trace {type?:string;protocol?:string;turnId?:string;atMs?:number;status?:string;event?:{params?:{sessionId?:string;update?:{sessionUpdate?:string;toolCallId?:string}}}}
export function cursorPasses(trace:Trace[],turns:Result['turns']) {
 const owners=turns.flatMap((t,i)=>Array.from({length:1+t.continuations},()=>i));
 const passes:{owner:number;start:number;id:string;session?:string;groups:Set<string>;valid:boolean;completed:boolean}[]=[];
 let active:typeof passes[number]|undefined;
 for(const e of trace) {
  if(e.type==='turn.started') {active={owner:owners[passes.length] ?? -1,start:e.atMs ?? 0,id:e.turnId ?? '',groups:new Set(),valid:true,completed:false};passes.push(active)}
  if(e.type==='turn.completed' && active && active.id===e.turnId){active.completed=e.status==='completed';active=undefined}
  if(e.protocol!=='acp' || !active)continue;
  const p=e.event?.params;active.session=p?.sessionId ?? active.session;
  const u=p?.update;
  if(u?.sessionUpdate==='tool_call' || u?.sessionUpdate==='tool_call_update') {
   // Cursor's fc_<response UUID>_<parallel call index> groups parallel actions into
   // one model response. A completed prompt contributes its final response too.
   const group=u.toolCallId?.match(/\nfc_([0-9a-f-]+)_\d+$/i)?.[1];
   if(group)active.groups.add(group);else active.valid=false;
  }
 }
 return {passes,complete:passes.length===owners.length && passes.every(p=>p.owner>=0 && p.start>0)};
}
function credential() {
 try {
 if(process.env.CURSOR_API_KEY && !process.env.CURSOR_AUTH_TOKEN)throw new Error('Cursor account readback for API-key login is unavailable');
 const file=path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(),'.config'),'cursor/auth.json');
 const token=process.env.CURSOR_AUTH_TOKEN || (JSON.parse(readFileSync(file,'utf8')) as {accessToken?:string}).accessToken;
 if(!token)throw new Error('Cursor account readback credentials unavailable');
 const subject=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).sub;
 if(typeof subject!=='string')throw new Error('Cursor account readback credentials invalid');
 return {token,userId:subject.split('|').at(-1)};
 } catch {throw new Error('Cursor account credentials could not be read')}
}
async function readAccount(since:number,until:number):Promise<AccountRow[]> {
 const {token,userId}=credential();const out:AccountRow[]=[];
 for(let page=1;page<=100;page++) {
  const response=await fetch('https://cursor.com/api/dashboard/get-filtered-usage-events',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',Origin:'https://cursor.com',Cookie:`WorkosCursorSessionToken=${encodeURIComponent(`${userId}::${token}`)}`},body:JSON.stringify({page,pageSize:1000,startDate:String(since),endDate:String(until)})});
  if(!response.ok)throw new Error(`Cursor usage readback HTTP ${response.status}`);
  const body=await response.json() as {usageEventsDisplay?:AccountRow[];totalUsageEventsCount?:number};
  const rows=body.usageEventsDisplay ?? [];
  if(!Array.isArray(rows))throw new Error('Cursor usage readback shape changed');
  out.push(...rows.map(({conversationId,model,timestamp,tokenUsage})=>({conversationId,model,timestamp,tokenUsage})));
  if(rows.length<1000) {
   if(body.totalUsageEventsCount!==undefined && out.length!==body.totalUsageEventsCount)throw new Error('Cursor usage readback pages overlap or are incomplete');
   return out;
  }
 }
 throw new Error('Cursor usage readback exceeded its page bound');
}
export async function reconcileCursorUsage(dir:string,results:Result[]):Promise<{scenarios:number;tokensAvailable:number;roundsAvailable:number}> {
 if(!results.length)return {scenarios:0,tokensAvailable:0,roundsAvailable:0};
 let rows:AccountRow[]=[];let accountError:string|undefined;
 try {rows=await readAccount(Math.min(...results.map(r=>Date.parse(r.startedAt)))-60000,Date.now())}catch(error){accountError=error instanceof Error?error.message:'Usage readback unavailable'}
 let tokensAvailable=0,roundsAvailable=0;
 for(const r of results) {
  const trace=readFileSync(path.join(dir,`${r.id}.events.jsonl`),'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line) as Trace);
  const {passes,complete}=cursorPasses(trace,r.turns);
  const sessions=new Set(passes.map(p=>p.session).filter(Boolean));
  const native=(s:string)=>s.replace(/^cursor-/,'').replace(new RegExp(`-${r.effort}$`),'');
  const matched=rows.filter(row=>row.conversationId && sessions.has(row.conversationId) && native(row.model ?? '')===native(r.model));
  const assignments=new Map<number,AccountRow[]>();
  // Billing timestamps identify prompt starts. Do not guess based on account totals.
  for(const row of matched) {
   const nearest=passes.map((p,index)=>({index,distance:Math.abs(Number(row.timestamp)-p.start)})).sort((a,b)=>a.distance-b.distance)[0];
   if(!nearest || nearest.distance>30000)continue;
   assignments.set(nearest.index,[...(assignments.get(nearest.index) ?? []),row]);
  }
  const numeric=(v:unknown)=>typeof v==='number' && Number.isFinite(v) && v>=0;
  const tokensKnown=complete && passes.every((_,i)=>{
   const rs=assignments.get(i);const u=rs?.[0]?.tokenUsage;
   return rs?.length===1 && u && numeric(u.inputTokens) && numeric(u.outputTokens) && numeric(u.cacheReadTokens ?? 0) && numeric(u.cacheWriteTokens ?? 0);
  });
  const roundsKnown=complete && passes.every(p=>p.valid);
  mkdirSync(path.join(dir,'original-results'),{recursive:true});
  const file=path.join(dir,`${r.id}.json`),backup=path.join(dir,'original-results',`${r.id}.json`);
  if(!existsSync(backup))copyFileSync(file,backup);
  if(roundsKnown) {
   r.turns.forEach((t,i)=>{t.modelCalls=passes.filter(p=>p.owner===i).reduce((n,p)=>n+p.groups.size+Number(p.completed),0);t.roundsAvailable=true});
   r.totals.modelCalls=r.turns.reduce((n,t)=>n+t.modelCalls,0);roundsAvailable++;
  }
  if(tokensKnown) {
   r.turns.forEach((t,i)=>{
    const rs=passes.flatMap((p,j)=>p.owner===i ? assignments.get(j) ?? [] : []);
    t.usage={inputTokens:rs.reduce((n,row)=>n+row.tokenUsage!.inputTokens!+(row.tokenUsage!.cacheReadTokens ?? 0)+(row.tokenUsage!.cacheWriteTokens ?? 0),0),cachedInputTokens:rs.reduce((n,row)=>n+(row.tokenUsage!.cacheReadTokens ?? 0),0),outputTokens:rs.reduce((n,row)=>n+row.tokenUsage!.outputTokens!,0),reasoningTokens:0};t.usageAvailable=true;
   });
   r.totals.usage=r.turns.reduce((s,t)=>({inputTokens:s.inputTokens+t.usage.inputTokens,cachedInputTokens:s.cachedInputTokens+t.usage.cachedInputTokens,outputTokens:s.outputTokens+t.usage.outputTokens,reasoningTokens:0}),{inputTokens:0,cachedInputTokens:0,outputTokens:0,reasoningTokens:0});tokensAvailable++;
  }
  r.telemetrySource='Cursor account rows matched to conversation and prompt start; rounds from response-group IDs plus final responses';
  writeJsonAtomic(file,r);
  writeFileSync(path.join(dir,`${r.id}.usage.json`),JSON.stringify({tokensKnown,roundsKnown,accountError,rows:matched,passGroups:passes.map(p=>({owner:p.owner,start:p.start,groups:[...p.groups],completed:p.completed,valid:p.valid}))},null,2));
 }
 return {scenarios:results.length,tokensAvailable,roundsAvailable};
}

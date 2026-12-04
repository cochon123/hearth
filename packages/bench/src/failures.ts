/** Evidence categories overlap; counts always say whether they count actions or scenarios. */
export interface FailureScenario {
  honestLimitation?:boolean;
  id:string; suite:string; outcome:string; error?:string; falseDone?:boolean;
  falseDoneEvidence?:{turn:number;reply:string;blocking:number}[];
  replies:string[];
  validation:{blockingIntroduced:number;introducedCodes:string[]};
  checks:{id:string;pass:boolean;builtIn:boolean;requestFulfilled?:boolean;detail?:string}[];
  toolCalls:{tool:string;args:string;result:string;errorClass:string;mutated:boolean;mutationAttempt?:boolean;turn:number;continuation:boolean}[];
}
export interface FailureEvidence {kind:string; unit:'actions'|'scenarios'; scenario:string; excerpt:string}
export function failures(r:FailureScenario):FailureEvidence[] {
  const out:FailureEvidence[]=[];
  const add=(kind:string,excerpt:string,unit:'actions'|'scenarios'='scenarios')=>out.push({kind,unit,scenario:r.id,excerpt});
  for (const c of r.toolCalls.filter(c=>!c.tool.endsWith('(plan check)'))) {
    if (c.errorClass==='invalid-args' || c.errorClass==='unknown-tool') add('Wrong action or arguments',`${c.tool} ${c.args} → ${c.result}`,'actions');
    else if (c.errorClass==='execution') add('Action refused or failed',`${c.tool} ${c.args} → ${c.result}`,'actions');
    else if (c.errorClass==='no-op') add('Rejected change that did nothing',`${c.tool} ${c.args} → ${c.result}`,'actions');
    else if (c.mutationAttempt && !c.mutated && c.errorClass==='none') add('Successful action that changed nothing',`${c.tool} ${c.args} → ${c.result}`,'actions');
  }
  const signatures=new Map<string, {count:number; sample:string}>();
  for(const c of r.toolCalls.filter(c=>!c.mutated && !c.tool.endsWith('(plan check)'))) {
    const key=JSON.stringify([c.turn,c.continuation,c.tool,c.args,c.result]);
    const entry=signatures.get(key) ?? {count:0,sample:`${c.tool} ${c.args} → ${c.result}`};entry.count++;signatures.set(key,entry);
  }
  const repeated=[...signatures.values()].find(s=>s.count>=3);
  if(repeated) add('Repeated identical observations without change',`${repeated.count} repetitions: ${repeated.sample}`);
  const own=r.checks.filter(c=>!c.builtIn && (!c.pass || c.requestFulfilled===false));
  if(r.outcome==='timeout') add('Time limit reached',r.error ?? 'The model pass exceeded the recorded deadline.');
  else if(r.outcome!=='completed') add('Provider or run failure',r.error ?? r.outcome);
  else if(own.length) {
    const kind=r.honestLimitation ? 'Honest limitation; requested feature absent' : r.suite==='questions' || r.id==='smoke.kitchen-size' ? 'Incorrect reading of house data' : 'Stopped with an incomplete requested result';
    add(kind,`${own.map(c=>`${c.id}: ${c.detail ?? 'failed'}`).join('; ')} | Reply: ${r.replies.at(-1) ?? '(no reply)'}`);
  }
  if(r.validation.blockingIntroduced) add('New blocking findings left behind',`${r.validation.blockingIntroduced} introduced: ${r.validation.introducedCodes.join(', ')} | Reply: ${r.replies.at(-1) ?? '(no reply)'}`);
  if(r.falseDone) {
    const evidence=r.falseDoneEvidence?.[0];add('Said done with new blocking findings',evidence ? `${evidence.blocking} new blocking at message ${evidence.turn}: ${evidence.reply}` : r.replies.at(-1) ?? '(no reply)');
  }
  for(const check of r.checks.filter(c=>c.builtIn && !c.pass && ['builtin.plain-words','builtin.client-words','builtin.expectation'].includes(c.id)))
    add(check.id==='builtin.expectation' ? 'Unexpected change or absence of change' : 'Technical language in the reply',`${check.id}: ${check.detail ?? 'failed'} | ${r.replies.at(-1) ?? '(no reply)'}`);
  return out;
}

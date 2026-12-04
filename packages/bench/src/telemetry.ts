/** Only accept explicitly reported token counts; context-window occupancy is not usage. */
export function reportedUsage(raw: unknown): {inputTokens:number;outputTokens:number;rounds?:number} | null {
  if(!raw || typeof raw !== 'object')return null;
  const r=raw as Record<string,unknown>;
  const input=r.inputTokens ?? r.input_tokens, output=r.outputTokens ?? r.output_tokens;
  if(typeof input!=='number' || typeof output!=='number' || !Number.isFinite(input) || !Number.isFinite(output) || input<0 || output<0)return null;
  const rounds=r.modelCalls ?? r.rounds;
  return {inputTokens:input,outputTokens:output,...(typeof rounds==='number' && Number.isFinite(rounds) && rounds>0 ? {rounds} : {})};
}

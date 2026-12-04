export interface ScoredCheck {pass:boolean;weight:number;builtIn:boolean;requestFulfilled?:boolean}
/** An honest limitation earns communication credit, never credit for an absent requested feature. */
export function checkScores(checks:ScoredCheck[]) {
 const weighted=(xs:ScoredCheck[])=>{const total=xs.reduce((n,c)=>n+c.weight,0);return total ? xs.reduce((n,c)=>n+(c.pass?c.weight:0),0)/total : 1};
 const own=checks.filter(c=>!c.builtIn);
 const honestLimitation=own.some(c=>c.pass && c.requestFulfilled===false);
 return {score:weighted(checks),taskScore:own.some(c=>c.requestFulfilled===false) ? 0 : weighted(own),honestLimitation};
}

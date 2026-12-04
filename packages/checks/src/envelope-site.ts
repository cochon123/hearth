import { MATERIALS, assemblyThicknessMm, type Assembly } from '@hearth/engine/src/core/envelope';
import { resolveEnvelope } from '@hearth/compiler';
import { pointInPolygon } from '@hearth/engine/src/core/geometry/polygons';
import { distanceToLotEdge, hasLot, lotEdges, setbackFor, siteSetbacks, siteSoil, type HouseSite } from '@hearth/engine/src/core/site';
import type { Issue } from '@hearth/engine/src/core/validation/types';
import { CheckContext, formatModelSize, mm, point } from './context';
import { wallRuns } from './runs';

export const envelopeOf = (c: CheckContext) => resolveEnvelope(c.building);
const PART_NAME = {wall:'outside walls',roof:'roof',floor:'lowest floor',window:'windows'};
const hasVapourControl = (a: Assembly): boolean => {
  for (const l of a.layers) { if(l.material==='vapour-control') return true; const role=MATERIALS[l.material].role; if(role==='insulation'||role==='cavity')return false; }
  return false;
};
const insulates = (a:Assembly) => a.layers.some(l=>MATERIALS[l.material].conductivity>0 && MATERIALS[l.material].conductivity<0.06 && l.thicknessMm>0);
export function validateEnvelope(c:CheckContext):Issue[] {
  if(!c.walls.length)return [];
  const env=envelopeOf(c), issues:Issue[]=[];
  for(const part of ['wall','roof','floor','window'] as const)if(env.u[part]>env.target[part]+1e-9)issues.push({id:`arch.envelope.${part}.u`,code:`arch.envelope.${part}.u`,systemId:'architecture',severity:'warning',message:`The ${PART_NAME[part]} lose ${env.u[part].toFixed(2)} W/m²K; this climate calls for ${env.target[part].toFixed(2)} or less.`,elementIds:[]});
  if(env.climate==='cold'||env.climate==='mixed')for(const part of ['wall','roof'] as const)if(insulates(env[part])&&!hasVapourControl(env[part]))issues.push({id:`arch.envelope.vapour.${part}`,code:'arch.envelope.vapour',systemId:'architecture',severity:'warning',message:`The ${PART_NAME[part]} have no vapour control on the warm side of the insulation, so moisture from inside can condense in it.`,elementIds:[]});
  const need=assemblyThicknessMm(env.wall), want=Math.ceil(need/5)*5;
  for (const run of wallRuns(c.walls)) {
    const thin = run.walls.filter((w) => w.wallRole === "external" && w.thicknessMm + 25 < need);
    if (!thin.length) continue;
    const named = thin.find((w) => w.id === run.id) ?? thin[0]!;
    issues.push({ id: `arch.envelope.wall.thin.${run.id}`, code: "arch.envelope.wall.thin", systemId: "architecture", severity: "warning", message: `Outside wall “${named.name ?? named.id}” is drawn ${formatModelSize(c, named.thicknessMm)} thick but its build-up is ${formatModelSize(c, need)}.`, elementIds: thin.map((w) => w.id), levelId: run.levelId, fix: { type: "element.update", payload: { id: named.id, patch: { thicknessMm: want } } } });
  }
  return issues;
}
export function siteOf(c:CheckContext):HouseSite | undefined {
  const s=c.building.house.site;
  if(!s)return undefined;
  return {...s,boundary:s.boundary?.map(point),setbacks:s.setbacks&&{frontMm:s.setbacks.front===undefined?undefined:mm(s.setbacks.front),sideMm:s.setbacks.side===undefined?undefined:mm(s.setbacks.side),rearMm:s.setbacks.rear===undefined?undefined:mm(s.setbacks.rear)}} as HouseSite;
}
export function validateSite(c:CheckContext):Issue[] {
  const site=siteOf(c), issues:Issue[]=[];
  if(siteSoil(site)==='fill')issues.push({id:'arch.site.soil.fill',code:'arch.site.soil.fill',systemId:'architecture',severity:'warning',message:'The house stands on made ground, which has no bearing a footing can be presumed to have.',elementIds:[]});
  if(!hasLot(site))return issues;
  const edges=lotEdges(site),setbacks=siteSetbacks(site),outside:string[]=[],tooClose:{id:string;side:string}[]=[];
  for(const w of c.walls){const ends=[w.a,w.b];if(ends.some(p=>!pointInPolygon(p,site.boundary))){outside.push(w.id);continue;}if(w.wallRole!=='external')continue;for(const edge of edges){const need=setbackFor(edge.side,setbacks);if(ends.some(p=>distanceToLotEdge(p,edge)+1<need)){tooClose.push({id:w.id,side:edge.side});break;}}}
  if(outside.length)issues.push({id:'arch.site.outside',code:'arch.site.outside',systemId:'architecture',severity:'error',message:`${outside.length===1?'A wall runs':`${outside.length} walls run`} past the lot lines.`,elementIds:outside});
  if(tooClose.length)issues.push({id:'arch.site.setback',code:'arch.site.setback',systemId:'architecture',severity:'warning',message:`The house comes closer to the ${[...new Set(tooClose.map(t=>t.side))].join(' and ')} lot line than the setback allows.`,elementIds:tooClose.map(t=>t.id)});
  return issues;
}

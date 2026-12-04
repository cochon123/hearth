import { expect, it } from 'vitest';
import { Box3, Vector3 } from 'three';
import { compile, compileFull, compileIncremental } from '@hearth/compiler';
import { furnishedHouse, loadHouse } from '@hearth/compiler/testing';
import { commit } from '@hearth/model';
import { buildVisitProps, propFacts } from './props';
import { readDressingPick } from '@hearth/look/props/dressing-selection';
import { buildSite } from './site';
import { buildGroundTriangles, sampleGroundHeight } from './site-support';
import { readVisit, type VisitSource } from './visit';
const source = (building: VisitSource['building']): VisitSource => ({ building, oldIdOf: () => null, levelOfStorey: new Map() });
const options = { finishes: { surface: () => [] }, quality: 'beautiful' as const };

it('draws detailed native compiler furniture on both storeys, at its resolved size and height', () => {
 const b=compile(furnishedHouse().head),s=source(b);
 for(const level of b.storeys){
 const built=buildVisitProps(s,level.id,options);
 try {
 for(const f of b.furniture.filter(f=>f.storey===level.id)){
  const pieces=built.pieces.filter(p=>p.elementId===`furniture/${f.furniture}`);
  expect(pieces.length,f.id).toBeGreaterThan(0);
  const box=new Box3();for(const p of pieces){p.geometry.computeBoundingBox();box.union(p.geometry.boundingBox!);}
  expect(box.min.y,f.id).toBeCloseTo(f.z0/10000+.02,4);
  const size=box.getSize(new Vector3());
  expect(size.x,f.id).toBeCloseTo(f.width/10000,4);
  expect(size.z,f.id).toBeCloseTo(f.depth/10000,4);
  expect(size.y,f.id).toBeCloseTo(f.height/10000,4);
  expect(pieces.reduce((n,p)=>n+p.geometry.getAttribute('position').count/3,0),f.id).toBeGreaterThan(12);
 }
 } finally {built.pieces.forEach(p=>p.geometry.dispose());}
 }
});

it('carries open storage and an elevated basin through transactions, incremental compilation and the reader',()=>{
 const h=furnishedHouse(),before=compileFull(h.head);
 const tx=commit(h,{id:'dress',at:'2026-11-17T12:00:00Z',author:{person:'t'},ops:[
  {op:'furnishing.set',id:'f_cabinet',openStorage:true},
  {op:'fixture.move',id:'fx_basin',at:h.head.fixtures.fx_basin!.at,elevation:2300},
 ]} as never);
 expect(tx.ok).toBe(true);if(!tx.ok)return;
 const next=compileIncremental(before,tx.history.head,tx.entry.patch);
 expect(next.building).toEqual(compile(tx.history.head));
 const facts=propFacts(source(next.building));
 expect(facts.furniture.find(f=>f.id==='furniture/f_cabinet')?.tags).toEqual(['open-storage']);
 expect(facts.fixtures.find(f=>f.id==='fixtures/fx_basin')?.elevationMm).toBe(230);
});

it("builds a native outdoor table on its storey without an enclosed room", () => {
  const history = furnishedHouse();
  const storey = Object.keys(history.head.storeys)[0]!;
  const result = commit(history, {
    id: "terrace", at: "2026-11-17T12:00:00Z", author: { person: "t" },
    ops: [{
      op: "furnishing.add", id: "table_outside", storey, kind: "outdoor-table",
      at: { x: 160000, y: 160000 }, rotation: 0, width: 16000, depth: 9000,
      height: 7500, elevation: 0,
    }],
  } as never);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const building = compile(result.history.head);
  expect(building.furniture.find(f => f.furniture === "table_outside")?.at).toEqual({ x: 160000, y: 160000 });
  const visitSource = source(building);
  const site = buildSite(readVisit(visitSource), { quality: 'smooth' });
  const groundTriangles = buildGroundTriangles(site);
  site.forEach(piece => piece.geometry.dispose());
  const { pieces } = buildVisitProps(visitSource, storey, { ...options, groundTriangles });
  try {
    const table = pieces.filter(piece => piece.elementId === "furniture/table_outside");
    expect(table.length).toBeGreaterThan(0);
    const bounds = new Box3();
    for (const piece of table) {
      piece.geometry.computeBoundingBox();
      bounds.union(piece.geometry.boundingBox!);
    }
    expect(bounds.getCenter(new Vector3()).x).toBeCloseTo(16);
    expect(bounds.getCenter(new Vector3()).z).toBeCloseTo(16);
    expect(bounds.getSize(new Vector3()).y).toBeCloseTo(.75);
    expect(bounds.min.y).toBeCloseTo(sampleGroundHeight(16, 16, groundTriangles, -.3), 5);
  } finally {
    for (const piece of pieces) piece.geometry.dispose();
  }
});

function propBounds(building: VisitSource["building"], matches: string | ((id: string) => boolean)) {
  const { pieces } = buildVisitProps(source(building), "s_ground", options);
  const bounds = new Box3();
  for (const piece of pieces) {
    if (typeof matches === "string" ? piece.elementId === matches : matches(piece.elementId)) { piece.geometry.computeBoundingBox(); bounds.union(piece.geometry.boundingBox!); }
    piece.geometry.dispose();
  }
  expect(bounds.isEmpty()).toBe(false);
  return bounds;
}
it("puts the south entrance dressing outside, toward its path", () => {
  const bounds = propBounds(compile(loadHouse("slice").head), id => readDressingPick(id)?.roomId === null);
  expect(bounds.min.z).toBeGreaterThanOrEqual(7);
});
it("mounts a native panel at 1.5 m by default and keeps its whole enclosure above the floor", () => {
  const result = commit(loadHouse("slice"), { id: "add-panel-probe", at: "2026-11-17T12:00:00Z", author: { person: "t" },
    ops: [{ op: "fitting.add", id: "panel_probe", storey: "s_ground", system: "electrical", kind: "panel", at: { x: 30000, y: 0 } }] } as never);
  if (!result.ok) throw new Error(JSON.stringify(result.reasons));
  const bounds = propBounds(compile(result.history.head), "fittings/panel_probe");
  expect(result.history.head.fittings.panel_probe!.elevation).toBe(15000);
  expect(bounds.getCenter(new Vector3()).y).toBeCloseTo(1.5);
  expect(bounds.min.y).toBeGreaterThan(0);
  const legacy = compile({
    ...result.history.head, fittings: { ...result.history.head.fittings,
      panel_probe: { ...result.history.head.fittings.panel_probe!, elevation: 0 as never },
    },
  });
  expect(propBounds(legacy, "fittings/panel_probe").min.y).toBeGreaterThan(0);
});

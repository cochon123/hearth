import { expect, it } from "vitest";
import { readXrayServices } from "@hearth/scene";
import { createEmptyHouse } from "@/core/samples/empty";
import { visitFixture } from "./compiled-fixture.test-support";

function servicesFixture() {
  const visit = visitFixture(createEmptyHouse("2026-01-01T00:00:00Z"));
  const b = visit.source.building, storey = b.storeys[0]!;
  storey.floor = 30000;
  b.pipes = [{id:"pipe/test",key:"pipe/test",source:["runs/test"],pipe:"test",storey:storey.id,system:"drain",material:"abs",diameter:500,drop:1000,elevation:-1200,path:[{x:0,y:0},{x:30000,y:0},{x:30000,y:40000}],length:70000,from:{kind:"open",at:{x:0,y:0}},to:{kind:"open",at:{x:30000,y:40000}}}];
  b.lines = [{id:"line/test",key:"line/test",source:["lines/test"],line:"test",storey:storey.id,system:"hvac",kind:"return",path:[{x:0,y:0},{x:10000,y:0}],elevation:24000,width:3000,height:2000,material:"steel",circuit:null,from:null,to:null,numbers:{}}];
  b.plumbing.drains = [{pipe:"test",reversed:true}] as typeof b.plumbing.drains;
  return visit;
}
it("draws compiled paths at storey elevation with authored section and fall", () => {
  const visit = servicesFixture();
  const rows = readXrayServices(visit, {levelIds:[visit.levels[0]!.id],layers:["plumbing","hvac"]});
  const pipe = rows.find(r => r.family === "plumbing")!;
  expect(pipe.points[0]).toEqual([0,2.88,0]);
  expect(pipe.points[2]).toEqual([3,2.78,4]);
  expect(pipe.width).toBe(.05);
  expect(pipe.flowReversed).toBe(true);
  const duct = rows.find(r => r.family === "hvac")!;
  expect(duct.points).toEqual([[0,5.4,0],[1,5.4,0]]);
  expect([duct.width,duct.height,duct.color]).toEqual([.3,.2,"#7aa090"]);
});
it("uses the compiled plumbing port when the run has no height", () => {
  const visit = servicesFixture(), b = visit.source.building, pipe = b.pipes[0]!;
  pipe.elevation = null;
  const start = pipe.path[0]!;
  pipe.from = { kind: "port", fixture: "sink", port: "outlet", at: start };
  b.fixtures = [{ id: "fixture/sink", key: "fixture/sink", fixture: "sink", source: ["fixtures/sink"],
    storey: pipe.storey, kind: "sink", at: start, rotation: 0, width: 5000, depth: 4500, ring: [],
    ports: [{ name: "outlet", type: "drain", at: start, elevation: 4400 }], traits: {} }];
  const filters = { levelIds: [visit.levels[0]!.id], layers: ["plumbing"] as const, focusIds: [pipe.id] };
  expect(readXrayServices(visit, filters)[0]?.points[0]).toEqual([0, 3.44, 0]);
});
it("filters service families, storeys, product ids and source ids", () => {
  const visit = servicesFixture(), levelIds = [visit.levels[0]!.id];
  expect(readXrayServices(visit,{levelIds:[],layers:["plumbing","hvac"]})).toEqual([]);
  expect(readXrayServices(visit,{levelIds,layers:["electrical"]})).toEqual([]);
  expect(readXrayServices(visit,{levelIds,layers:["plumbing","hvac"],focusIds:["runs/test"]}).map(s=>s.id)).toEqual(["pipe/test"]);
  expect(readXrayServices(visit,{levelIds,layers:["hvac"],focusIds:["line/test"]})).toHaveLength(1);
});

it("lets either floor's alias focus one compiled plumbing stack", () => {
  const visit = servicesFixture(), b = visit.source.building, storey = b.storeys[0]!;
  b.plumbing.stacks = [{ id: "plumbing/stack/test", source: ["stacks/test"], stack: "test",
    storeys: [storey.id], at: { x: 0, y: 0 }, diameter: 800,
    carriesWaste: false, toSewer: false, stopsUnder: null,
    load: { dfuMilli: 0, toilets: 0, largestBranch: 0, fixtures: [] } }];
  visit.source.oldIdsOf = key => key === "stacks/test" ? ["one", "two"] : [];
  for (const id of ["one", "two"]) {
    const rows = readXrayServices(visit, { levelIds: [visit.levels[0]!.id], layers: ["plumbing"], focusIds: [id] });
    expect(rows.map(r => r.id)).toEqual(["plumbing/stack/test"]);
  }
});

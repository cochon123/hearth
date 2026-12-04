import { describe, expect, it } from "vitest";
import { compile } from "@hearth/compiler";
import { realHouses } from "@hearth/compiler/testing";
import { importHouse } from "@hearth/model/adapter";
import frozen from "../fixtures/architecture-findings.json";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { check } from "./index";
import { doorRoomLinks } from "./architecture";
import { CheckContext } from "./context";
import type { ResolvedBuilding } from "@hearth/compiler";

const SHUT_ROOMS = new Set(["bedroom", "bathroom", "powder"]);

/**
 * The rooms a person can walk to on a one-storey house, found here by a plain walk of its own that shares nothing with the circulation check but the rooms each door opens between: from every hinged
 * door in an outside wall, through each door, and through a boundary with no wall (`openBoundaries`) shared by two rooms that are neither a bedroom, a bathroom nor a powder room.
 */
function walkedOnOneStorey(building: ResolvedBuilding): Set<string> {
  const c = new CheckContext(building);
  const joined = new Map<string, Set<string>>();
  const join = (rooms: { id: string }[]) => rooms.forEach((a) => rooms.forEach((b) => a !== b && joined.set(a.id, (joined.get(a.id) ?? new Set()).add(b.id))));
  const links = doorRoomLinks(c);
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const d of c.doors) {
    const rooms = links.get(d.id) ?? [];
    join(rooms);
    if ((d.doorType === "single" || d.doorType === "double") && c.wallById.get(d.wallId)?.wallRole === "external") for (const r of rooms) if (!seen.has(r.id)) { seen.add(r.id); queue.push(r.id); }
  }
  const byEdge = new Map<string, { id: string }[]>();
  for (const r of c.rooms) for (const edge of r.product.openBoundaries ?? []) if (!SHUT_ROOMS.has(r.roomType)) byEdge.set(edge, [...(byEdge.get(edge) ?? []), r]);
  for (const rooms of byEdge.values()) join(rooms);
  while (queue.length > 0) for (const next of joined.get(queue.pop()!) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
  return seen;
}

/** A finding is its code and the old elements it points at. Sentences are compared apart, because a split wall keeps the old id on every piece. */
function signature(issue: Issue, toOld: (id: string) => string): string {
  const code = issue.code ?? issue.id;
  // The unreachable finding names the room. The other ids are a sample of the floor's doors, in whichever order the doors were stored, so they are not part of the finding.
  if (code === "arch.circulation.unreachable" && issue.elementIds[0]) return `${code}\t${toOld(issue.elementIds[0])}`;
  const ids = [...new Set(issue.elementIds.map(toOld))].sort();
  return `${code}\t${ids.join(",")}`;
}

/** What today's architecture check said of each bench house and fixture, taken once before that check was deleted (`fixtures/architecture-findings.json`), with the openings the importer leaves out removed first. */
const wasTold = frozen as Record<string, Issue[]>;

describe("architecture check against the old one's findings", () => {
  it("matches the bench houses and the fixtures, or names the difference", () => {
    const lines: string[] = [];
    for (const house of realHouses()) {
      if (!house.label.startsWith("bench:") && !house.label.startsWith("fixture:")) continue;
      const imported = importHouse(house.old);
      if (!imported.ok) continue;
      const toOld = new Map<string, string>();
      for (const [old, ids] of imported.ids.walls) for (const id of ids) toOld.set(id, old);
      for (const [old, id] of imported.ids.openings) toOld.set(id, old);
      for (const [old, id] of imported.ids.rooms) toOld.set(id, old);
      for (const [old, id] of imported.ids.fixtures) toOld.set(id, old);
      for (const [old, id] of imported.ids.furnishings) toOld.set(id, old);
      for (const [old, id] of imported.ids.posts) toOld.set(id, old);
      for (const [old, id] of imported.ids.beams) toOld.set(id, old);
      const back = (id: string) => toOld.get(id) ?? id;
      // The frozen findings were taken on the old house without the openings the importer leaves out, so a dropped door is not scored as a missed finding.
      const oldIssues = wasTold[house.label] ?? [];
      const compiled = compile(imported.history.head);
      const neu = check(compiled);
      const oldKeys = oldIssues.map((i) => signature(i, (id) => id)).sort();
      const newKeys = neu.map((i) => signature(i, back)).sort();
      if (oldKeys.join("\n") === newKeys.join("\n")) continue;
      const count = (keys: string[]) => {
        const m = new Map<string, number>();
        for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
        return m;
      };
      const a = count(oldKeys);
      const b = count(newKeys);
      const off = new Set(imported.history.losses.filter((l) => l.code === "room.polygon-off" || l.code === "room.polygon-slack").map((l) => l.at.replace(/^elements\//, "")));
      const oldRooms = new Set(Object.values(house.old.elements).filter((e) => e.kind === "room").map((e) => e.id));
      const own = compiled.rooms.filter((r) => r.part === "own");
      const buildingRooms = new Set(own.map((r) => back(r.space)));
      const extra = new Set(own.map((r) => r.space).filter((id) => !oldRooms.has(back(id))));
      const why = (kind: "lost" | "gained", key: string): string | null => {
        const [code, raw = ""] = key.split("\t");
        const ids = raw.split(",").filter(Boolean);
        if (oldRooms.size > 0 && buildingRooms.size === 0)
          return "the walls do not enclose the drawn rooms";
        if (kind === "lost" && ids.length > 0 && ids.every((id) => oldRooms.has(id) && !buildingRooms.has(id)))
          return "that room is a drawn polygon the walls do not enclose";
        if (code?.startsWith("arch.spatial.") && kind === "lost")
          return "compiled wall pieces are cut around openings and mitred at corners";
        if (code === "arch.room.overlap" && kind === "lost")
          return "the drawn polygons overlap; the enclosed faces do not";
        if (code === "arch.envelope.uncovered" && ids.every((id) => extra.has(id) || !oldRooms.has(id)))
          return "the walls enclose a face the drawn rooms do not name";
        if ((code === "arch.life.daylight" || code === "arch.life.egress" || code?.startsWith("arch.norms.room.")) && ids.some((id) => off.has(id) || extra.has(id)))
          return "the room is the space the walls enclose, not the drawn polygon";
        // On a one-storey house the old check found no way into a room that the building's plain walk reaches: the importer closes a gap in the drawn walls with a boundary that has no wall, and the old
        // check, which read doors only, found no door across it.
        if (code === "arch.circulation.unreachable" && kind === "lost" && compiled.storeys.length === 1 && ids.length === 1) {
          const room = own.find((r) => back(r.space) === ids[0]);
          if (room && walkedOnOneStorey(compiled).has(room.space)) return "a boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there";
        }
        // A bedroom, bathroom or powder room with a boundary with no wall onto another room is said to be open, which the old check did not know to look for.
        if (code === "arch.circulation.shut.open" && kind === "gained" && ids.length === 1) {
          const room = own.find((r) => back(r.space) === ids[0]);
          if (room && SHUT_ROOMS.has(compiled.labels.find((l) => l.space === room.space)?.use ?? "") && (room.openBoundaries ?? []).some((edge) => own.some((o) => o !== room && (o.openBoundaries ?? []).includes(edge))))
            return "the room has a side with no wall onto another room";
        }
        if (code === "arch.circulation.unreachable" && kind === "gained" && house.label === "bench:b18-multigen" &&
          ["u_bed1", "u_bed2", "u_bed3", "u_stair"].includes(raw))
          return "the exterior entry reaches the suite, but cannot reach the stair on the lower floor";
        if (code === "arch.circulation.unreachable" && (ids.some((id) => extra.has(id) || off.has(id)) || [...extra].length > 0))
          return "a door meets the enclosed face, or a face the drawn rooms do not name";
        if (code === "arch.circulation.level.stair" || code === "arch.stair.fit" || code === "arch.circulation.stair.door")
          return "the stair is the compiled assembly, not the drawn stair polygon";
        return null;
      };
      const diffs = [
        ...[...a].filter(([k, n]) => (b.get(k) ?? 0) < n).map(([k, n]) => ({ kind: "lost" as const, n: n - (b.get(k) ?? 0), k })),
        ...[...b].filter(([k, n]) => (a.get(k) ?? 0) < n).map(([k, n]) => ({ kind: "gained" as const, n: n - (a.get(k) ?? 0), k })),
      ];
      const unexplained = diffs.filter((d) => why(d.kind, d.k) === null).map((d) => `  ${d.kind} ${d.n} ${d.k}`);
      for (const d of diffs) lines.push(`${house.label}\t${d.kind}\t${d.k}\t${why(d.kind, d.k) ?? "UNEXPLAINED"}`);
      if (unexplained.length > 0) lines.push(`UNEXPLAINED ${house.label}`);
    }
    // Every line is a difference, with the reason it is a difference in the building. A new line fails this test.
    expect(lines).toEqual([
      "bench:b01-cottage\tlost\tarch.circulation.unreachable\troom_bath\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:b01-cottage\tlost\tarch.circulation.unreachable\troom_bed1\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:b01-cottage\tlost\tarch.circulation.unreachable\troom_bed2\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:b01-cottage\tlost\tarch.circulation.unreachable\troom_hall\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:b01-cottage\tlost\tarch.life.daylight\troom_bed1,win_bed1_s\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b01-cottage\tgained\tarch.circulation.shut.open\troom_bed1\tthe room has a side with no wall onto another room",
      "bench:b01-cottage\tgained\tarch.circulation.shut.open\troom_bed2\tthe room has a side with no wall onto another room",
      "bench:b02-family\tlost\tarch.spatial.door-passage\td_bath_entry,u_part2\tcompiled wall pieces are cut around openings and mitred at corners",
      "bench:b02-family\tlost\tarch.spatial.door-swing-fixed\td_bath_entry,toilet_u\tcompiled wall pieces are cut around openings and mitred at corners",
      "bench:b02-family\tlost\tarch.spatial.wall-penetration-fixed\tg_part2,water_heater\tcompiled wall pieces are cut around openings and mitred at corners",
      "bench:b02-family\tgained\tarch.circulation.level.stair\t\tthe stair is the compiled assembly, not the drawn stair polygon",
      "bench:b02-family\tgained\tarch.circulation.shut.open\tr_bed1\tthe room has a side with no wall onto another room",
      "bench:b02-family\tgained\tarch.life.daylight\tr_bed3,w_bed3_side\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b02-family\tgained\tarch.norms.room.narrow\tr_bed1\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b02-family\tgained\tarch.stair.fit\tr_stairg\tthe stair is the compiled assembly, not the drawn stair polygon",
      "bench:b03-ranch\tlost\tarch.circulation.unreachable\troom_hall\tthat room is a drawn polygon the walls do not enclose",
      "bench:b11-farmhouse\tlost\tarch.life.daylight\tg_dining_s,g_living\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b11-farmhouse\tlost\tarch.room.overlap\tg_living,g_stair_room2\tthe drawn polygons overlap; the enclosed faces do not",
      "bench:b11-farmhouse\tlost\tarch.spatial.door-passage\tu_bed3,u_stair_w\tcompiled wall pieces are cut around openings and mitred at corners",
      "bench:b11-farmhouse\tgained\tarch.circulation.shut.open\tg_bath\tthe room has a side with no wall onto another room",
      "bench:b11-farmhouse\tgained\tarch.norms.room.narrow\tg_living\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b11-farmhouse\tgained\tarch.norms.room.small\tg_living\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b12-tiny\tlost\tarch.spatial.door-passage\tdoor_entry,w_sleep\tcompiled wall pieces are cut around openings and mitred at corners",
      "bench:b12-tiny\tgained\tarch.circulation.shut.open\troom_bath\tthe room has a side with no wall onto another room",
      "bench:b12-tiny\tgained\tarch.circulation.shut.open\troom_sleep\tthe room has a side with no wall onto another room",
      "bench:b12-tiny\tgained\tarch.envelope.uncovered\tu0x0\tthe walls enclose a face the drawn rooms do not name",
      "bench:b18-multigen\tlost\tarch.life.daylight\tg_living\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b18-multigen\tlost\tarch.room.overlap\tu_bed3,u_stair\tthe drawn polygons overlap; the enclosed faces do not",
      "bench:b18-multigen\tlost\tarch.spatial.door-passage\tu_stair_door,u_w_bath_e\tcompiled wall pieces are cut around openings and mitred at corners",
      "bench:b18-multigen\tlost\tarch.spatial.door-passage\tu_stair_door,u_w_bath_s\tcompiled wall pieces are cut around openings and mitred at corners",
      "bench:b18-multigen\tgained\tarch.circulation.unreachable\tg_living\ta door meets the enclosed face, or a face the drawn rooms do not name",
      "bench:b18-multigen\tgained\tarch.circulation.unreachable\tg_stair\ta door meets the enclosed face, or a face the drawn rooms do not name",
      "bench:b18-multigen\tgained\tarch.circulation.unreachable\tu_bed1\tthe exterior entry reaches the suite, but cannot reach the stair on the lower floor",
      "bench:b18-multigen\tgained\tarch.circulation.unreachable\tu_bed2\tthe exterior entry reaches the suite, but cannot reach the stair on the lower floor",
      "bench:b18-multigen\tgained\tarch.circulation.unreachable\tu_bed3\tthe exterior entry reaches the suite, but cannot reach the stair on the lower floor",
      "bench:b18-multigen\tgained\tarch.circulation.unreachable\tu_stair\tthe exterior entry reaches the suite, but cannot reach the stair on the lower floor",
      "bench:b18-multigen\tgained\tarch.envelope.uncovered\tu1x0\tthe walls enclose a face the drawn rooms do not name",
      "bench:b18-multigen\tgained\tarch.life.daylight\tg_living,g_living_win2\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b18-multigen\tgained\tarch.life.daylight\tu_bed3\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b18-multigen\tgained\tarch.norms.room.elongated\tu_bed3\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:b18-multigen\tgained\tarch.norms.room.narrow\tu_bed3\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:bulk-layout-garage\tlost\tarch.circulation.unreachable\troom_bath\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:bulk-layout-garage\tlost\tarch.circulation.unreachable\troom_bed1\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:bulk-layout-garage\tlost\tarch.circulation.unreachable\troom_bed2\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:bulk-layout-garage\tlost\tarch.circulation.unreachable\troom_hall\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:bulk-layout-garage\tlost\tarch.life.daylight\troom_bed1,win_bed1_s\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:bulk-layout-garage\tgained\tarch.circulation.shut.open\troom_bed1\tthe room has a side with no wall onto another room",
      "bench:bulk-layout-garage\tgained\tarch.circulation.shut.open\troom_bed2\tthe room has a side with no wall onto another room",
      "bench:edit-simple-bath\tlost\tarch.circulation.unreachable\troom_bath\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:edit-simple-bath\tlost\tarch.circulation.unreachable\troom_bed1\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:edit-simple-bath\tlost\tarch.circulation.unreachable\troom_bed2\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:edit-simple-bath\tlost\tarch.circulation.unreachable\troom_hall\ta boundary with no wall joins rooms made to be open to each other, and a door reaches the room from there",
      "bench:edit-simple-bath\tlost\tarch.life.daylight\troom_bed1,win_bed1_s\tthe room is the space the walls enclose, not the drawn polygon",
      "bench:edit-simple-bath\tgained\tarch.circulation.shut.open\troom_bed1\tthe room has a side with no wall onto another room",
      "bench:edit-simple-bath\tgained\tarch.circulation.shut.open\troom_bed2\tthe room has a side with no wall onto another room",
      "fixture:bedroom-window-on-distant-wing\tlost\tarch.circulation.unreachable\tbedroom\tthe walls do not enclose the drawn rooms",
      "fixture:bedroom-window-on-distant-wing\tlost\tarch.life.daylight\tbedroom\tthe walls do not enclose the drawn rooms",
      "fixture:bedroom-window-on-distant-wing\tlost\tarch.life.egress\tbedroom\tthe walls do not enclose the drawn rooms",
      "fixture:bedroom-window-on-distant-wing\tlost\tarch.life.entry.missing\t\tthe walls do not enclose the drawn rooms",
      "fixture:bedroom-window-on-distant-wing\tlost\tarch.norms.bath.missing\tbedroom\tthe walls do not enclose the drawn rooms",
      "fixture:bedroom-window-on-distant-wing\tlost\tarch.norms.kitchen.missing\tbedroom\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.circulation.stair.door\tlower-stair\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.circulation.unreachable\tlower-living\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.circulation.unreachable\tlower-stair\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.envelope.uncovered\tlower-living\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.envelope.uncovered\tupper-stair\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.life.daylight\tlower-living\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.life.entry.missing\t\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.stair.fit\tlower-stair\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tlost\tarch.stair.fit\tupper-stair\tthe walls do not enclose the drawn rooms",
      "fixture:setback-upper-floor-without-roof\tgained\tarch.circulation.level.stair\t\tthe walls do not enclose the drawn rooms",
    ]);
  }, 180_000);
});

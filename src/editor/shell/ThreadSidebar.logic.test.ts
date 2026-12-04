import { describe, expect, it } from "vitest";
import type { ShellThread } from "./types";
import {
  compactAge,
  emptyConversationCopy,
  groupConversationsByHouse,
  searchSidebarConversations,
  searchSidebarHouses,
} from "./ThreadSidebar.logic";

const threads: ShellThread[] = [
  {
    id: "t1",
    title: "Add a porch",
    updatedAt: 1,
    status: "idle",
    projectId: "house-shop",
    projectName: "Shop",
  },
  {
    id: "t2",
    title: "South windows",
    updatedAt: 2,
    status: "idle",
    projectId: "house-cabin",
    projectName: "Cabin",
  },
];

describe("sidebar conversation search", () => {
  it("matches conversation title or house name", () => {
    expect(searchSidebarConversations(threads, "porch").map((row) => row.id)).toEqual(["t1"]);
    expect(searchSidebarConversations(threads, "cabin").map((row) => row.id)).toEqual(["t2"]);
    expect(searchSidebarConversations(threads, "  ").map((row) => row.id)).toEqual(["t1", "t2"]);
  });
});

describe("sidebar house search", () => {
  it("finds a house by name, conversations or not", () => {
    const houses = [
      { id: "house-shop", name: "Shop" },
      { id: "house-cabin", name: "Cabin" },
    ];
    expect(searchSidebarHouses(houses, "cab").map((row) => row.id)).toEqual(["house-cabin"]);
    expect(searchSidebarHouses(houses, " ")).toHaveLength(2);
  });
});

describe("empty conversation copy", () => {
  it("speaks in house language", () => {
    expect(
      emptyConversationCopy({
        searching: false,
        visibleCount: 0,
        totalCount: 0,
      }),
    ).toBe("No conversations yet");
    expect(
      emptyConversationCopy({
        searching: false,
        visibleCount: 0,
        totalCount: 2,
      }),
    ).toBe("No matches");
    expect(
      emptyConversationCopy({
        searching: true,
        visibleCount: 0,
        totalCount: 2,
      }),
    ).toBe("No matches");
  });
});

describe("sidebar grouping by house", () => {
  const row = (id: string, projectId: string, updatedAt: number): ShellThread => ({
    id,
    title: id,
    updatedAt,
    status: "idle",
    projectId,
    projectName: projectId.toUpperCase(),
  });

  it("puts the house with the newest conversation first and each house's conversations newest first", () => {
    const groups = groupConversationsByHouse([
      row("a-old", "a", 10),
      row("b-new", "b", 50),
      row("a-new", "a", 40),
      row("b-old", "b", 5),
    ]);
    expect(groups.map((g) => g.projectId)).toEqual(["b", "a"]);
    expect(groups[0]!.threads.map((t) => t.id)).toEqual(["b-new", "b-old"]);
    expect(groups[1]!.threads.map((t) => t.id)).toEqual(["a-new", "a-old"]);
  });

  it("lists houses with no conversation yet after the others, so each can be opened", () => {
    const groups = groupConversationsByHouse([row("a1", "a", 10)], [
      { id: "a", name: "A" },
      { id: "c", name: "C" },
    ]);
    expect(groups.map((g) => g.projectId)).toEqual(["a", "c"]);
    expect(groups[1]!.threads).toEqual([]);
  });

  it("keeps two houses with one name apart", () => {
    const groups = groupConversationsByHouse([row("x", "a", 1), row("y", "b", 2)].map((t) => ({ ...t, projectName: "Same" })));
    expect(groups).toHaveLength(2);
  });
});

describe("compactAge", () => {
  const now = 1_800_000_000_000;
  const ago = (ms: number) => compactAge(now - ms, now);
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  it("says one short thing for every age, never a date", () => {
    expect(ago(20_000)).toBe("now");
    expect(ago(5 * MIN)).toBe("5m");
    expect(ago(3 * HOUR)).toBe("3h");
    expect(ago(4 * DAY)).toBe("4d");
    expect(ago(23 * DAY)).toBe("3w");
    expect(ago(100 * DAY)).toBe("3mo");
    expect(ago(400 * DAY)).toBe("1y");
  });

  it("does not run backwards when a clock is a little ahead", () => {
    expect(compactAge(now + 5_000, now)).toBe("now");
  });
});

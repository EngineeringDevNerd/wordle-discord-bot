import { describe, expect, it } from "vitest";
import { collabStatsLines, collabTypeName } from "../src/handlers";
import type { CollabGameResult } from "../src/db";
import { allCollabStats, collabRankingValue, collabStats, rankCollab, type CollabResult } from "../src/stats";

const g = (players: string[], won: boolean, guesses = 4): CollabResult => ({ players, won, guesses });
const classic = { long: false, multi: false, hard: false };

describe("collabStats", () => {
  it("gives everyone who guessed the team's result", () => {
    const games = [g(["a", "b"], true, 3), g(["a"], false, 6), g(["b", "c"], true, 5)];
    expect(collabStats("a", games)).toEqual({ userId: "a", played: 2, wins: 1, winPct: 50, avgGuesses: 3 });
    expect(collabStats("b", games)).toEqual({ userId: "b", played: 2, wins: 2, winPct: 100, avgGuesses: 4 });
    expect(collabStats("z", games)).toEqual({ userId: "z", played: 0, wins: 0, winPct: 0, avgGuesses: null });
  });

  it("ranks by win % and average guesses, after 3 games or wins", () => {
    const games = [
      ...[1, 2, 3].map(() => g(["a", "b"], true, 4)),
      g(["b"], false, 6),
      ...[1, 2, 3].map(() => g(["c"], true, 3)),
      g(["d"], true, 2),
    ];
    const stats = allCollabStats(games);
    expect(rankCollab(stats, "win").map((s) => s.userId)).toEqual(["a", "c", "b"]);
    expect(rankCollab(stats, "avg").map((s) => s.userId)).toEqual(["c", "a", "b"]);
    expect(collabRankingValue(collabStats("b", games), "win")).toBe("**75%** (3 wins in 4 games)");
  });
});

describe("collabStatsLines", () => {
  const r = (type: CollabGameResult["type"], players: string[], won: boolean, guesses: number): CollabGameResult => ({ type, players, won, guesses });
  const results = [
    r({ long: true, multi: true, hard: true }, ["a"], true, 8),
    r(classic, ["a", "b"], true, 4),
    r({ ...classic, hard: true }, ["a"], false, 5),
    r(classic, ["a"], false, 6),
  ];

  it("lists each type separately, hard mode included, in a fixed order", () => {
    expect(collabStatsLines("a", results, null)?.split("\n")).toEqual([
      "**Classic**: Played **2** · Wins **1** · Win % **50** · Average guesses **4.00**",
      "**Classic hard**: Played **1** · Wins **0** · Win % **0** · Average guesses **-**",
      "**Long Multi hard**: Played **1** · Wins **1** · Win % **100** · Average guesses **8.00**",
    ]);
  });

  it("can show just one game type, and returns null with nothing played", () => {
    expect(collabStatsLines("a", results, { long: true, multi: true })?.split("\n")).toHaveLength(1);
    expect(collabStatsLines("a", results, { long: true, multi: false })).toBeNull();
    expect(collabStatsLines("z", results, null)).toBeNull();
  });

  it("names types", () => {
    expect(collabTypeName({ long: true, multi: false, hard: true })).toBe("Long hard");
  });
});

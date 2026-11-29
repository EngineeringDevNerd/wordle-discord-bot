import { describe, expect, it } from "vitest";
import { firstPerDay, playerStats, rankPlayers, rankingValue, type DailyResult } from "../src/stats";

let t = 0;
const r = (userId: string, day: string, won: boolean, guesses = 4): DailyResult => ({ userId, day, won, guesses, finishedAt: ++t });

describe("playerStats", () => {
  it("counts wins, win %, and the guess distribution", () => {
    const s = playerStats("a", [r("a", "2026-11-01", true, 3), r("a", "2026-11-02", true, 4), r("a", "2026-11-03", false, 6), r("a", "2026-11-04", true, 3)], "2026-11-04");
    expect(s.played).toBe(4);
    expect(s.wins).toBe(3);
    expect(s.winPct).toBe(75);
    expect(s.distribution).toEqual([0, 0, 2, 1, 0, 0]);
    expect(s.avgGuesses).toBeCloseTo(10 / 3);
  });

  it("tracks streaks, broken by a loss or a missed day", () => {
    const games = [
      r("a", "2026-11-01", true), r("a", "2026-11-02", true), r("a", "2026-11-03", true), // 3
      r("a", "2026-11-04", false),
      r("a", "2026-11-05", true), r("a", "2026-11-06", true), // 2, then a missed day
      r("a", "2026-11-08", true), r("a", "2026-11-09", true), // 2
    ];
    expect(playerStats("a", games, "2026-11-09")).toMatchObject({ currentStreak: 2, maxStreak: 3 });
    // Still alive the next day, before today's word is played.
    expect(playerStats("a", games, "2026-11-10").currentStreak).toBe(2);
    // Gone once a whole day is missed.
    expect(playerStats("a", games, "2026-11-11").currentStreak).toBe(0);
  });

  it("counts only the first finished daily game each day", () => {
    const solo = r("a", "2026-11-01", false, 6);
    const vs = r("a", "2026-11-01", true, 2); // played later, knowing the word
    expect(firstPerDay([vs, solo])).toEqual([solo]);
    expect(playerStats("a", [vs, solo], "2026-11-01")).toMatchObject({ played: 1, wins: 0 });
  });

  it("handles a player with no games", () => {
    expect(playerStats("a", [], "2026-11-01")).toMatchObject({ played: 0, winPct: 0, avgGuesses: null, last: null });
  });
});

describe("rankPlayers", () => {
  const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
  const many = (user: string, results: boolean[], guesses = 4) => results.map((won, i) => r(user, day(i + 1), won, guesses));
  const stats = [
    playerStats("lucky", many("lucky", [true]), day(1)), // only one game
    playerStats("steady", many("steady", [true, true, true, false], 3), day(4)),
    playerStats("hot", many("hot", [false, true, true, true], 5), day(4)),
    playerStats("ace", many("ace", [true, true, true, true, true], 4), day(5)),
  ];

  it("ranks win % with a minimum number of games", () => {
    expect(rankPlayers(stats, "win").map((s) => s.userId)).toEqual(["ace", "steady", "hot"]);
  });

  it("ranks current and best streaks", () => {
    expect(rankPlayers(stats, "streak").map((s) => s.userId)).toEqual(["ace", "hot", "lucky"]);
    expect(rankPlayers(stats, "best").map((s) => s.userId)).toEqual(["ace", "hot", "steady", "lucky"]);
  });

  it("ranks average guesses, lowest first", () => {
    expect(rankPlayers(stats, "avg").map((s) => s.userId)).toEqual(["steady", "ace", "hot"]);
    expect(rankingValue(stats[1], "avg")).toBe("**3.00** (3 wins)");
  });
});

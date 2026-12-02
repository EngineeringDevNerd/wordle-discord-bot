import { describe, expect, it } from "vitest";
import { vsResults } from "../src/handlers";
import type { Board, Game } from "../src/db";

const game: Game = {
  id: "g", mode: "vs", guild_id: "s", channel_id: "c", host_id: "a", word: "grade",
  word_source: "random", day: "2026-11-29", status: "active", created_at: 0, started_at: 1000, ended_at: null, hard: 0,
  long: 0, multi: 0, max_guesses: 6,
};
const board = (user_id: string, words: string[], finished_at: number | null): Board => ({
  game_id: "g", user_id, guesses: words.map((word) => ({ word, by: user_id, at: 0 })),
  guess_count: words.length, status: words.includes("grade") ? "won" : "lost", joined_at: 0, finished_at,
});

describe("vsResults", () => {
  it("breaks a guess-count tie on time and lists losers last", () => {
    const text = vsResults(game, [
      board("slow", ["crane", "grade"], 61_000),
      board("lost", ["crane", "about", "fight", "lucky", "snore", "wimpy"], 9_000),
      board("fast", ["spray", "grade"], 21_000),
    ]);
    const lines = text.split("\n");
    expect(lines[1]).toBe("🥇 <@fast>: 2/6 in 20.0s");
    expect(lines[2]).toBe("🥈 <@slow>: 2/6 in 1m 00s");
    expect(lines[3]).toBe("❌ <@lost>: X/6");
    expect(text).toContain("🏆 <@fast> wins!");
    expect(text).toContain("**GRADE**");
  });
});

describe("vsResults for Multi", () => {
  const multi: Game = { ...game, word: "grape,crane,stone,light", multi: 1, max_guesses: 9 };
  const mb = (user_id: string, words: string[], status: Board["status"], finished_at: number): Board => ({
    game_id: "g", user_id, guesses: words.map((word) => ({ word, by: user_id, at: 0 })),
    guess_count: words.length, status, joined_at: 0, finished_at,
  });
  const filler = ["about", "adult", "after", "again", "agent"];

  it("ranks by words found when nobody finds them all", () => {
    const text = vsResults(multi, [
      mb("one", [...filler, "grape", "agree", "ahead", "alarm"], "lost", 5000),
      mb("three", [...filler, "grape", "crane", "stone", "album"], "lost", 9000),
    ]);
    const lines = text.split("\n");
    expect(lines[1]).toBe("❌ <@three>: X/9 (3/4 words)");
    expect(lines[2]).toBe("❌ <@one>: X/9 (1/4 words)");
    expect(text).toContain("🏆 <@three> wins!");
    expect(text).toContain("The words were **GRAPE**, **CRANE**, **STONE**, **LIGHT**.");
  });
});

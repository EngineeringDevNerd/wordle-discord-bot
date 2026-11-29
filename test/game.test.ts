import { describe, expect, it } from "vitest";
import { checkTimeZone, dailyWord, dayKey, hardModeProblem, timeZoneLabel, rankVs, scoreGuess, validateGuess, renderBoard, formatDuration } from "../src/game";
import { ANSWERS, ALLOWED } from "../src/words";

describe("scoreGuess", () => {
  it("marks exact, misplaced and missing letters", () => {
    expect(scoreGuess("crane", "react")).toEqual(["present", "present", "correct", "absent", "present"]);
  });

  it("does not over-count repeated letters", () => {
    // Answer has one E. Only the correctly placed E should light up.
    expect(scoreGuess("geese", "those")).toEqual(["absent", "absent", "absent", "correct", "correct"]);
    // Two Ls and two As guessed; answer has one of each. The green L uses up the L,
    // and only the first A is yellow.
    expect(scoreGuess("llama", "alert")).toEqual(["absent", "correct", "present", "absent", "absent"]);
  });

  it("all green on a win", () => {
    expect(scoreGuess("apple", "apple")).toEqual(Array(5).fill("correct"));
  });
});

describe("validateGuess", () => {
  it("accepts real words and rejects junk", () => {
    expect(validateGuess("crane")).toBeNull();
    expect(validateGuess("zzzzz")).toMatch(/word list/);
    expect(validateGuess("abc")).toMatch(/5 letters/);
    expect(validateGuess("ab1de")).toMatch(/A to Z/);
  });
});

describe("word lists", () => {
  it("every answer is guessable and 5 letters", () => {
    for (const w of ANSWERS) {
      expect(w).toMatch(/^[a-z]{5}$/);
      expect(ALLOWED.has(w)).toBe(true);
    }
  });
});

describe("dailyWord", () => {
  it("is the same for the same day and changes across days", () => {
    expect(dailyWord("2026-11-29")).toBe(dailyWord("2026-11-29"));
    const week = new Set(["01", "02", "03", "04", "05", "06", "07"].map((d) => dailyWord(`2026-12-${d}`)));
    expect(week.size).toBeGreaterThan(4);
  });
  it("salt changes the word", () => {
    const days = Array.from({ length: 10 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);
    expect(days.some((d) => dailyWord(d, "a") !== dailyWord(d, "b"))).toBe(true);
  });
});

describe("rankVs", () => {
  it("fewest guesses first, then fastest, then unsolved", () => {
    const ranked = rankVs([
      { userId: "slow4", solved: true, guessCount: 4, solveMs: 90_000 },
      { userId: "lost", solved: false, guessCount: 6, solveMs: null },
      { userId: "fast4", solved: true, guessCount: 4, solveMs: 30_000 },
      { userId: "three", solved: true, guessCount: 3, solveMs: 200_000 },
    ]);
    expect(ranked.map((r) => r.userId)).toEqual(["three", "fast4", "slow4", "lost"]);
  });
});

describe("rendering", () => {
  it("draws six rows", () => {
    const board = renderBoard([{ word: "crane", by: "1", at: 0 }], "react");
    expect(board.split("\n")).toHaveLength(6);
    expect(board).toContain("`C R A N E`");
  });
  it("formats durations", () => {
    expect(formatDuration(12_345)).toBe("12.3s");
    expect(formatDuration(83_000)).toBe("1m 23s");
  });
});

describe("hardModeProblem", () => {
  const g = (...words: string[]) => words.map((word) => ({ word, by: "1", at: 0 }));

  it("keeps green letters in place", () => {
    // CRANE vs GRAPE: R and A are green, E is green too.
    expect(hardModeProblem("brave", g("crane"), "grape")).toBeNull();
    expect(hardModeProblem("abase", g("crane"), "grape")).toBe("Hard mode: letter 2 must be **R**.");
  });

  it("requires yellow letters somewhere in the guess", () => {
    // SPARE vs GRAPE: P and R are yellow.
    expect(hardModeProblem("grape", g("spare"), "grape")).toBeNull();
    expect(hardModeProblem("frame", g("spare"), "grape")).toBe("Hard mode: your guess must include **P**.");
  });

  it("allows anything on the first guess", () => {
    expect(hardModeProblem("zzzzz", [], "grape")).toBeNull();
  });
});

describe("dayKey", () => {
  it("rolls over at midnight in the bot's time zone, not UTC", () => {
    // 11 PM Central on Nov 28 is already Nov 29 in UTC.
    expect(dayKey(new Date("2026-11-29T05:00:00Z"), "America/Chicago")).toBe("2026-11-28");
    expect(dayKey(new Date("2026-11-29T05:59:59Z"), "America/Chicago")).toBe("2026-11-28");
    expect(dayKey(new Date("2026-11-29T06:00:00Z"), "America/Chicago")).toBe("2026-11-29");
    expect(dayKey(new Date("2026-11-29T05:00:00Z"))).toBe("2026-11-29");
  });

  it("follows daylight saving time", () => {
    // Central is UTC-5 in summer, so midnight is 05:00 UTC.
    expect(dayKey(new Date("2026-07-01T04:59:59Z"), "America/Chicago")).toBe("2026-06-30");
    expect(dayKey(new Date("2026-07-01T05:00:00Z"), "America/Chicago")).toBe("2026-07-01");
  });

  it("falls back to UTC for a bad time zone name", () => {
    expect(checkTimeZone("Not/AZone")).toBe("UTC");
    expect(checkTimeZone(undefined)).toBe("America/Chicago");
    expect(checkTimeZone("Europe/London")).toBe("Europe/London");
  });

  it("names the time zone for the help text", () => {
    expect(timeZoneLabel("America/Chicago")).toBe("Central Time");
  });
});

import { describe, expect, it } from "vitest";
import {
  CLASSIC, boardGuesses, dailyWord, dailyWords, gameStatus, maxGuessesFor, multiHardModeProblem, randomWords, rankVs,
  renderMultiShare, scoreGuess, solvedCount, validateGuess, variantName,
} from "../src/game";
import { ANSWERS6, ALLOWED6 } from "../src/words6";
import { multiPicture, boardPicture } from "../src/image";
import { playerStats } from "../src/stats";

const g = (...words: string[]) => words.map((word) => ({ word, by: "1", at: 0 }));

describe("Long words", () => {
  it("every 6-letter answer is guessable", () => {
    expect(ANSWERS6.length).toBeGreaterThan(800);
    for (const w of ANSWERS6) {
      expect(w).toMatch(/^[a-z]{6}$/);
      expect(ALLOWED6.has(w)).toBe(true);
    }
  });

  it("checks guesses against the 6-letter list", () => {
    expect(validateGuess("planet", 6)).toBeNull();
    expect(validateGuess("crane", 6)).toMatch(/6 letters/);
    expect(validateGuess("planet")).toMatch(/5 letters/);
    expect(validateGuess("zzzzzz", 6)).toMatch(/word list/);
  });

  it("scores 6-letter words", () => {
    expect(scoreGuess("planet", "plenty")).toEqual(["correct", "correct", "absent", "correct", "present", "present"]);
  });
});

describe("guess limits", () => {
  it("hard mode gets one fewer guess", () => {
    expect(maxGuessesFor({ ...CLASSIC, hard: false })).toBe(6);
    expect(maxGuessesFor({ ...CLASSIC, hard: true })).toBe(5);
    expect(maxGuessesFor({ long: true, multi: false, hard: false })).toBe(6);
    expect(maxGuessesFor({ long: false, multi: true, hard: false })).toBe(9);
    expect(maxGuessesFor({ long: true, multi: true, hard: true })).toBe(8);
  });
});

describe("daily puzzles", () => {
  const day = "2026-12-02";
  it("leaves the classic daily word alone", () => {
    expect(dailyWords(day, "s", CLASSIC)).toEqual([dailyWord(day, "s")]);
  });

  it("gives each variant its own puzzle, with 4 different words for Multi", () => {
    const long = dailyWords(day, "s", { long: true, multi: false });
    const multi = dailyWords(day, "s", { long: false, multi: true });
    const longMulti = dailyWords(day, "s", { long: true, multi: true });
    expect(long).toHaveLength(1);
    expect(long[0]).toHaveLength(6);
    expect(new Set(multi).size).toBe(4);
    expect(multi.every((w) => w.length === 5)).toBe(true);
    expect(new Set(longMulti).size).toBe(4);
    expect(longMulti.every((w) => w.length === 6)).toBe(true);
    expect(dailyWords(day, "s", { long: false, multi: true })).toEqual(multi);
  });

  it("random Multi words are all different", () => {
    for (let i = 0; i < 20; i++) expect(new Set(randomWords({ long: false, multi: true })).size).toBe(4);
  });

  it("names variants", () => {
    expect(variantName(CLASSIC)).toBe("Classic");
    expect(variantName({ long: true, multi: true })).toBe("Long Multi");
  });
});

describe("Multi", () => {
  const answers = ["grape", "crane", "stone", "light"];

  it("stops a board at the guess that solved it", () => {
    expect(boardGuesses(g("about", "crane", "grape"), "crane").map((x) => x.word)).toEqual(["about", "crane"]);
    expect(boardGuesses(g("about"), "crane")).toHaveLength(1);
  });

  it("is won once every word is found, lost when guesses run out", () => {
    expect(gameStatus(g("grape", "crane"), answers, 9)).toBe("playing");
    expect(solvedCount(g("grape", "crane"), answers)).toBe(2);
    expect(gameStatus(g("grape", "crane", "stone", "light"), answers, 9)).toBe("won");
    expect(gameStatus(g("grape", "crane", "about", "adult", "after", "again", "agent", "agree", "ahead"), answers, 9)).toBe("lost");
    // Finding the last word on the last guess still wins.
    expect(gameStatus(g("about", "adult", "after", "again", "agent", "grape", "crane", "stone", "light"), answers, 9)).toBe("won");
  });

  it("hard mode only needs one unsolved board's hints", () => {
    // After CRANE: board "crane" is solved, and every other board got hints from it.
    const words = ["grape", "crane", "stone", "plane"];
    const prior = g("crane");
    expect(multiHardModeProblem("grape", prior, words)).toBeNull(); // fits grape's hints
    expect(multiHardModeProblem("stone", prior, words)).toBeNull(); // fits stone's hints
    expect(multiHardModeProblem("pilot", prior, words)).toMatch(/at least one unsolved board/);
    // A board with no hints yet puts no limits on the guess.
    expect(multiHardModeProblem("pilot", prior, answers)).toBeNull();
  });

  it("shares which guess found each word", () => {
    expect(renderMultiShare(g("about", "grape", "crane"), answers)).toBe("2️⃣3️⃣🟥🟥");
  });

  it("ranks vs players who didn't finish by words found", () => {
    const ranked = rankVs([
      { userId: "one", solved: false, wordsSolved: 1, guessCount: 9, solveMs: null },
      { userId: "three", solved: false, wordsSolved: 3, guessCount: 9, solveMs: null },
      { userId: "all", solved: true, wordsSolved: 4, guessCount: 8, solveMs: 5000 },
    ]);
    expect(ranked.map((r) => r.userId)).toEqual(["all", "three", "one"]);
  });

  it("draws four boards in a row and a split keyboard", () => {
    const png = multiPicture({ guesses: g("crane", "about", "grape"), answers });
    expect(png.length).toBeLessThan(60_000);
    const long = multiPicture({ guesses: g("planet"), answers: ["planet", "bridge", "garden", "silver"] });
    expect(long.length).toBeGreaterThan(0);
    expect(multiPicture({ guesses: g("crane", "grape"), answers, keyboard: false, playedRowsOnly: true }).length).toBeGreaterThan(0);
  });

  it("draws a 6-letter board with 5 rows for hard mode", () => {
    expect(boardPicture({ guesses: g("planet"), answer: "plenty", maxGuesses: 5 }).length).toBeGreaterThan(0);
  });

  it("keeps a 9-row guess distribution for Multi stats", () => {
    const s = playerStats("a", [{ userId: "a", day: "2026-12-01", won: true, guesses: 8, finishedAt: 1 }], "2026-12-01", 9);
    expect(s.distribution).toHaveLength(9);
    expect(s.distribution[7]).toBe(1);
  });
});

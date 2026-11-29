// Pure game logic. No Discord or database code lives here, so it is easy to test.

import { ANSWERS, ALLOWED } from "./words";

export const MAX_GUESSES = 6;
export const WORD_LENGTH = 5;

/** Result for one letter: correct spot, wrong spot, or not in the word. */
export type Mark = "correct" | "present" | "absent";

/**
 * Score a guess against the answer, handling repeated letters the same way
 * Wordle-style games do: exact matches are claimed first, then remaining
 * letters can match leftovers once each.
 */
export function scoreGuess(guess: string, answer: string): Mark[] {
  const marks: Mark[] = new Array(WORD_LENGTH).fill("absent");
  const leftover: Record<string, number> = {};

  for (let i = 0; i < WORD_LENGTH; i++) {
    if (guess[i] === answer[i]) {
      marks[i] = "correct";
    } else {
      leftover[answer[i]] = (leftover[answer[i]] ?? 0) + 1;
    }
  }
  for (let i = 0; i < WORD_LENGTH; i++) {
    if (marks[i] === "correct") continue;
    const ch = guess[i];
    if (leftover[ch]) {
      marks[i] = "present";
      leftover[ch]--;
    }
  }
  return marks;
}

/** Clean up what the player typed. */
export function normalizeGuess(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Returns an error message if the guess is not allowed, or null if it's fine. */
export function validateGuess(guess: string): string | null {
  if (!/^[a-z]+$/.test(guess)) return "Guesses can only use the letters A to Z.";
  if (guess.length !== WORD_LENGTH) return `Guesses must be exactly ${WORD_LENGTH} letters.`;
  if (!ALLOWED.has(guess)) return `**${guess.toUpperCase()}** isn't in the word list.`;
  return null;
}

/** The UTC calendar day as YYYY-MM-DD. Everyone shares the same daily word for a given day. */
export function dayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Small, fast string hash (FNV-1a). Good enough to spread days across the list. */
function hash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * The daily word for a given day. It's the same for everyone, in every server,
 * in every mode. `salt` lets you change the sequence (set DAILY_SALT) so people
 * can't predict it from this public code.
 */
export function dailyWord(day: string, salt = ""): string {
  return ANSWERS[hash(`${salt}:${day}`) % ANSWERS.length];
}

/** A random word for a one-off game. */
export function randomWord(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return ANSWERS[buf[0] % ANSWERS.length];
}

// ---------- Rendering ----------

const SQUARE: Record<Mark, string> = { correct: "🟩", present: "🟨", absent: "⬛" };

export interface Guess {
  word: string;
  /** Discord user id of whoever made the guess (matters in collaborative mode). */
  by: string;
  at: number;
}

export function isSolved(guesses: Guess[], answer: string): boolean {
  return guesses.some((g) => g.word === answer);
}

export function squares(guess: string, answer: string): string {
  return scoreGuess(guess, answer).map((m) => SQUARE[m]).join("");
}

/**
 * The full board: one line per guess with colored squares and the letters.
 * Set `showBy` in collaborative mode to credit each guess.
 */
export function renderBoard(guesses: Guess[], answer: string, showBy = false): string {
  const lines = guesses.map((g) => {
    const letters = g.word.toUpperCase().split("").join(" ");
    const who = showBy ? `  <@${g.by}>` : "";
    return `${squares(g.word, answer)}  \`${letters}\`${who}`;
  });
  for (let i = guesses.length; i < MAX_GUESSES; i++) lines.push("⬜⬜⬜⬜⬜");
  return lines.join("\n");
}

/** Squares only, safe to show to people who are still playing the same word. */
export function renderShareGrid(guesses: Guess[], answer: string): string {
  return guesses.map((g) => squares(g.word, answer)).join("\n");
}

/** A one-line summary of letters: which are confirmed, which are ruled out. */
export function renderKeyboard(guesses: Guess[], answer: string): string {
  const best: Record<string, Mark> = {};
  const rank: Record<Mark, number> = { absent: 0, present: 1, correct: 2 };
  for (const g of guesses) {
    const marks = scoreGuess(g.word, answer);
    g.word.split("").forEach((ch, i) => {
      if (!best[ch] || rank[marks[i]] > rank[best[ch]]) best[ch] = marks[i];
    });
  }
  const unused = "abcdefghijklmnopqrstuvwxyz"
    .split("")
    .filter((ch) => !best[ch] || best[ch] !== "absent")
    .map((ch) => (best[ch] === "correct" ? `**${ch.toUpperCase()}**` : best[ch] === "present" ? `__${ch.toUpperCase()}__` : ch.toUpperCase()));
  return `Letters still in play: ${unused.join(" ")}`;
}

// ---------- Vs mode ranking ----------

export interface VsResult {
  userId: string;
  solved: boolean;
  guessCount: number;
  /** Milliseconds from the game's start to the winning guess. Null if not solved. */
  solveMs: number | null;
}

/**
 * Rank vs players: solvers first, then fewest guesses, then fastest time.
 * Players who didn't solve it go last, in the order given.
 */
export function rankVs(results: VsResult[]): VsResult[] {
  return [...results].sort((a, b) => {
    if (a.solved !== b.solved) return a.solved ? -1 : 1;
    if (!a.solved) return 0;
    if (a.guessCount !== b.guessCount) return a.guessCount - b.guessCount;
    return (a.solveMs ?? Infinity) - (b.solveMs ?? Infinity);
  });
}

export function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 100) / 10;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const m = Math.floor(totalSec / 60);
  const s = Math.floor(totalSec % 60);
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

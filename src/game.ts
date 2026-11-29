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

/**
 * Hard mode: every hint you've been given must be used. Green letters stay in
 * their spot, and yellow letters must appear somewhere in the guess. Returns
 * an error message, or null if the guess is fine.
 */
export function hardModeProblem(guess: string, previous: Guess[], answer: string): string | null {
  const needed: Record<string, number> = {};
  for (const g of previous) {
    const marks = scoreGuess(g.word, answer);
    const found: Record<string, number> = {};
    for (let i = 0; i < WORD_LENGTH; i++) {
      if (marks[i] === "correct" && guess[i] !== g.word[i]) {
        return `Hard mode: letter ${i + 1} must be **${g.word[i].toUpperCase()}**.`;
      }
      if (marks[i] !== "absent") found[g.word[i]] = (found[g.word[i]] ?? 0) + 1;
    }
    for (const [ch, n] of Object.entries(found)) needed[ch] = Math.max(needed[ch] ?? 0, n);
  }
  for (const [ch, n] of Object.entries(needed)) {
    const have = guess.split("").filter((c) => c === ch).length;
    if (have < n) {
      return n > 1
        ? `Hard mode: your guess must use **${ch.toUpperCase()}** ${n} times.`
        : `Hard mode: your guess must include **${ch.toUpperCase()}**.`;
    }
  }
  return null;
}

export const DEFAULT_TIME_ZONE = "America/Chicago";

// Building a formatter is slow-ish, so keep one per time zone.
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** Check a time zone name like "America/Chicago". Falls back to UTC if it's not a real one. */
export function checkTimeZone(timeZone: string | undefined): string {
  const tz = timeZone?.trim() || DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    console.error(`"${tz}" isn't a time zone name, using UTC. Use a name like America/Chicago.`);
    return "UTC";
  }
}

/**
 * The calendar day as YYYY-MM-DD in the bot's time zone. Everyone shares the
 * same daily word for a given day, and it changes at midnight in that zone
 * (daylight saving time is handled automatically).
 */
export function dayKey(now: Date = new Date(), timeZone = "UTC"): string {
  let fmt = dayFormatters.get(timeZone);
  if (!fmt) {
    // en-CA formats dates as YYYY-MM-DD.
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    dayFormatters.set(timeZone, fmt);
  }
  return fmt.format(now);
}

/** A friendly name for a time zone, like "Central Time". */
export function timeZoneLabel(timeZone: string): string {
  if (timeZone === "UTC") return "UTC";
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? timeZone;
  } catch {
    return timeZone;
  }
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
//
// The main board is drawn as a picture (see image.ts). These text versions are
// used for spoiler-free share grids, and as a fallback if drawing ever fails.

const SQUARE: Record<Mark, string> = { correct: "🟩", present: "🟨", absent: "⬛" };

export interface Guess {
  word: string;
  /** Discord user id of whoever made the guess (matters in collaborative mode). */
  by: string;
  at: number;
}

export const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

export function isSolved(guesses: Guess[], answer: string): boolean {
  return guesses.some((g) => g.word === answer);
}

export function isPlaying(guesses: Guess[], answer: string): boolean {
  return !isSolved(guesses, answer) && guesses.length < MAX_GUESSES;
}

export function squares(guess: string, answer: string): string {
  return scoreGuess(guess, answer).map((m) => SQUARE[m]).join("");
}

/** Letters already found in the right spot, by position (null where unknown). */
export function knownGreens(guesses: Guess[], answer: string): (string | null)[] {
  const known: (string | null)[] = new Array(WORD_LENGTH).fill(null);
  for (const g of guesses) {
    scoreGuess(g.word, answer).forEach((m, i) => {
      if (m === "correct") known[i] = g.word[i];
    });
  }
  return known;
}

/**
 * Text board: one row per guess (squares plus letters), then while the game is
 * going a row with the green letters found so far, then empty rows.
 */
export function renderBoard(guesses: Guess[], answer: string, showBy = false): string {
  const lines = guesses.map((g) => {
    const who = showBy ? `  <@${g.by}>` : "";
    const letters = g.word.toUpperCase().split("").join(" ");
    return `${squares(g.word, answer)}  \`${letters}\`${who}`;
  });
  if (isPlaying(guesses, answer)) {
    const greens = knownGreens(guesses, answer);
    lines.push(
      greens.some(Boolean)
        ? `${greens.map((ch) => (ch ? "🟩" : "⬜")).join("")}  \`${greens.map((ch) => ch?.toUpperCase() ?? "_").join(" ")}\``
        : "⬜⬜⬜⬜⬜",
    );
  }
  while (lines.length < MAX_GUESSES) lines.push("⬜⬜⬜⬜⬜");
  return lines.join("\n");
}

/** Squares only, safe to show to people who are still playing the same word. */
export function renderShareGrid(guesses: Guess[], answer: string): string {
  return guesses.map((g) => squares(g.word, answer)).join("\n");
}

/** The best result seen so far for each letter (green beats yellow beats grey). */
export function letterStates(guesses: Guess[], answer: string): Record<string, Mark> {
  const best: Record<string, Mark> = {};
  const rank: Record<Mark, number> = { absent: 0, present: 1, correct: 2 };
  for (const g of guesses) {
    const marks = scoreGuess(g.word, answer);
    g.word.split("").forEach((ch, i) => {
      if (!best[ch] || rank[marks[i]] > rank[best[ch]]) best[ch] = marks[i];
    });
  }
  return best;
}

/** Text QWERTY keyboard: ~~ruled out~~, **right spot**, __wrong spot__, plain = not tried. */
export function renderKeyboard(guesses: Guess[], answer: string): string {
  const states = letterStates(guesses, answer);
  return KEYBOARD_ROWS.map((row) =>
    row
      .split("")
      .map((ch) => {
        const L = ch.toUpperCase();
        return states[ch] === "absent" ? `~~${L}~~` : states[ch] === "correct" ? `**${L}**` : states[ch] === "present" ? `__${L}__` : L;
      })
      .join(" "),
  ).join("\n");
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

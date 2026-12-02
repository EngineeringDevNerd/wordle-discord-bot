// Pure game logic. No Discord or database code lives here, so it is easy to test.

import { ANSWERS, ALLOWED } from "./words";
import { ANSWERS6, ALLOWED6 } from "./words6";

/** Guesses in a normal game. */
export const MAX_GUESSES = 6;
/** Letters in a normal word. Long games use 6. */
export const WORD_LENGTH = 5;
export const LONG_LENGTH = 6;
/** Multi: solve this many words at once, with this many guesses. */
export const MULTI_WORDS = 4;
export const MULTI_GUESSES = 9;

/** Game options that change the puzzle itself. */
export interface Variant {
  /** 6-letter words instead of 5. */
  long: boolean;
  /** 4 words at once, Quordle-style. */
  multi: boolean;
}

export const CLASSIC: Variant = { long: false, multi: false };

/** Hard mode gets one fewer guess: 5 normally, 8 in Multi. */
export function maxGuessesFor(v: Variant & { hard: boolean }): number {
  return (v.multi ? MULTI_GUESSES : MAX_GUESSES) - (v.hard ? 1 : 0);
}

export const wordLength = (v: Pick<Variant, "long">) => (v.long ? LONG_LENGTH : WORD_LENGTH);

/** "Long Multi", "Long", "Multi" or "Classic". */
export function variantName(v: Variant): string {
  return [v.long && "Long", v.multi && "Multi"].filter(Boolean).join(" ") || "Classic";
}

/** Result for one letter: correct spot, wrong spot, or not in the word. */
export type Mark = "correct" | "present" | "absent";

/**
 * Score a guess against the answer, handling repeated letters the same way
 * Wordle-style games do: exact matches are claimed first, then remaining
 * letters can match leftovers once each.
 */
export function scoreGuess(guess: string, answer: string): Mark[] {
  const n = answer.length;
  const marks: Mark[] = new Array(n).fill("absent");
  const leftover: Record<string, number> = {};

  for (let i = 0; i < n; i++) {
    if (guess[i] === answer[i]) {
      marks[i] = "correct";
    } else {
      leftover[answer[i]] = (leftover[answer[i]] ?? 0) + 1;
    }
  }
  for (let i = 0; i < n; i++) {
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
export function validateGuess(guess: string, length = WORD_LENGTH): string | null {
  if (!/^[a-z]+$/.test(guess)) return "Guesses can only use the letters A to Z.";
  if (guess.length !== length) return `Guesses must be exactly ${length} letters in this game.`;
  const allowed = length === LONG_LENGTH ? ALLOWED6 : ALLOWED;
  if (!allowed.has(guess)) return `**${guess.toUpperCase()}** isn't in the word list.`;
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
    for (let i = 0; i < marks.length; i++) {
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

const answerList = (v: Pick<Variant, "long">) => (v.long ? ANSWERS6 : ANSWERS);

/** Pick `count` different words, using `pick(i)` as the starting point for each. */
function distinct(list: readonly string[], count: number, pick: (i: number) => number): string[] {
  const words: string[] = [];
  for (let i = 0; i < count; i++) {
    let k = pick(i) % list.length;
    while (words.includes(list[k])) k = (k + 1) % list.length;
    words.push(list[k]);
  }
  return words;
}

/**
 * The daily puzzle for a variant: one word, or 4 for Multi. Each variant has
 * its own puzzle. Classic is unchanged from before Long and Multi existed.
 */
export function dailyWords(day: string, salt: string, v: Variant): string[] {
  if (!v.long && !v.multi) return [dailyWord(day, salt)];
  const tag = variantName(v).toLowerCase().replace(" ", "-");
  return distinct(answerList(v), v.multi ? MULTI_WORDS : 1, (i) => hash(`${salt}:${tag}:${day}:${i}`));
}

/** A random word for a one-off game. */
export function randomWord(): string {
  return randomWords(CLASSIC)[0];
}

/** Random words for a one-off game: one, or 4 for Multi. */
export function randomWords(v: Variant): string[] {
  const buf = new Uint32Array(MULTI_WORDS);
  crypto.getRandomValues(buf);
  return distinct(answerList(v), v.multi ? MULTI_WORDS : 1, (i) => buf[i]);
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

export function isPlaying(guesses: Guess[], answer: string, maxGuesses = MAX_GUESSES): boolean {
  return !isSolved(guesses, answer) && guesses.length < maxGuesses;
}

// ---------- Multi ----------
//
// Every guess is played on every board. Once a board is solved it stops
// taking guesses, so each board only shows the guesses up to its answer.

/** The guesses that count on one board: everything up to (and including) the one that solved it. */
export function boardGuesses(guesses: Guess[], answer: string): Guess[] {
  const hit = guesses.findIndex((g) => g.word === answer);
  return hit === -1 ? guesses : guesses.slice(0, hit + 1);
}

export function solvedCount(guesses: Guess[], answers: string[]): number {
  return answers.filter((a) => isSolved(guesses, a)).length;
}

/** Win when every word is found, lose when guesses run out first. */
export function gameStatus(guesses: Guess[], answers: string[], maxGuesses: number): "playing" | "won" | "lost" {
  if (solvedCount(guesses, answers) === answers.length) return "won";
  return guesses.length >= maxGuesses ? "lost" : "playing";
}

/**
 * Hard mode with several boards. Using every board's hints at once is often
 * impossible (two boards can need different letters in the same spot), so a
 * guess only has to fit all the hints from at least one unsolved board.
 */
export function multiHardModeProblem(guess: string, guesses: Guess[], answers: string[]): string | null {
  const open = answers.filter((a) => !isSolved(guesses, a));
  if (open.length <= 1) return open.length ? hardModeProblem(guess, guesses, open[0]) : null;
  const problems = open.map((a) => hardModeProblem(guess, guesses, a));
  if (problems.some((p) => p === null)) return null;
  return "Hard mode: your guess must use all the hints from at least one unsolved board.";
}

export function squares(guess: string, answer: string): string {
  return scoreGuess(guess, answer).map((m) => SQUARE[m]).join("");
}

/** Letters already found in the right spot, by position (null where unknown). */
export function knownGreens(guesses: Guess[], answer: string): (string | null)[] {
  const known: (string | null)[] = new Array(answer.length).fill(null);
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
export function renderBoard(guesses: Guess[], answer: string, showBy = false, maxGuesses = MAX_GUESSES): string {
  const blank = "⬜".repeat(answer.length);
  const lines = guesses.map((g) => {
    const who = showBy ? `  <@${g.by}>` : "";
    const letters = g.word.toUpperCase().split("").join(" ");
    return `${squares(g.word, answer)}  \`${letters}\`${who}`;
  });
  if (isPlaying(guesses, answer, maxGuesses)) {
    const greens = knownGreens(guesses, answer);
    lines.push(
      greens.some(Boolean)
        ? `${greens.map((ch) => (ch ? "🟩" : "⬜")).join("")}  \`${greens.map((ch) => ch?.toUpperCase() ?? "_").join(" ")}\``
        : blank,
    );
  }
  while (lines.length < maxGuesses) lines.push(blank);
  return lines.join("\n");
}

/** Squares only, safe to show to people who are still playing the same word. */
export function renderShareGrid(guesses: Guess[], answer: string): string {
  return guesses.map((g) => squares(g.word, answer)).join("\n");
}

const KEYCAPS = ["0️⃣", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣"];

/**
 * Spoiler-free Multi summary: which guess solved each word (🟥 if it wasn't),
 * laid out 2 by 2 like the boards.
 */
export function renderMultiShare(guesses: Guess[], answers: string[]): string {
  const cells = answers.map((a) => {
    const n = guesses.findIndex((g) => g.word === a);
    return n === -1 ? "🟥" : (KEYCAPS[n + 1] ?? `${n + 1}`);
  });
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += 2) rows.push(cells.slice(i, i + 2).join(""));
  return rows.join("\n");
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
  /** Solved everything (the one word, or all 4 in Multi). */
  solved: boolean;
  /** Multi: how many of the words were found. Ranks players who didn't solve them all. */
  wordsSolved?: number;
  guessCount: number;
  /** Milliseconds from the game's start to the winning guess. Null if not solved. */
  solveMs: number | null;
}

/**
 * Rank vs players: solvers first, then fewest guesses, then fastest time.
 * Players who didn't solve it go last, most words found first (Multi), and
 * otherwise in the order given.
 */
export function rankVs(results: VsResult[]): VsResult[] {
  return [...results].sort((a, b) => {
    if (a.solved !== b.solved) return a.solved ? -1 : 1;
    if (!a.solved) return (b.wordsSolved ?? 0) - (a.wordsSolved ?? 0);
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

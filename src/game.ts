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
//
// Boards and the keyboard are drawn with colored letter tiles (custom emoji the
// bot owns; see scripts/upload-emoji.mjs). If the tiles haven't been uploaded,
// everything falls back to plain squares and text.

const SQUARE: Record<Mark, string> = { correct: "🟩", present: "🟨", absent: "⬛" };

export interface Guess {
  word: string;
  /** Discord user id of whoever made the guess (matters in collaborative mode). */
  by: string;
  at: number;
}

/** Tile name -> emoji id, e.g. { "a_g": "1234…", "blank": "5678…" }. */
export type EmojiIds = Record<string, string>;

type TileState = Mark | "unused";
const TILE_STATE: Record<TileState, string> = { unused: "u", absent: "x", present: "y", correct: "g" };
export const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

export function tileNames(): string[] {
  const names = ["blank"];
  for (const ch of "abcdefghijklmnopqrstuvwxyz") for (const st of Object.values(TILE_STATE)) names.push(`${ch}_${st}`);
  return names;
}

/** True if every tile has been uploaded, so we can draw with them. */
export function hasAllTiles(ids: EmojiIds | null): ids is EmojiIds {
  return !!ids && tileNames().every((n) => ids[n]);
}

function tile(ids: EmojiIds, name: string): string {
  return `<:${name}:${ids[name]}>`;
}

function letterTile(ids: EmojiIds, ch: string, state: TileState): string {
  return tile(ids, `${ch}_${TILE_STATE[state]}`);
}

export function isSolved(guesses: Guess[], answer: string): boolean {
  return guesses.some((g) => g.word === answer);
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
 * The full board: one row per guess, then (while the game is still going) a
 * row with the green letters found so far already in place, then empty rows.
 * Set `showBy` in collaborative mode to credit each guess.
 */
export function renderBoard(guesses: Guess[], answer: string, showBy = false, emoji: EmojiIds | null = null): string {
  const tiles = hasAllTiles(emoji) ? emoji : null;
  if (tiles) return renderTileBoard(guesses, answer, showBy, tiles);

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

function isPlaying(guesses: Guess[], answer: string): boolean {
  return !isSolved(guesses, answer) && guesses.length < MAX_GUESSES;
}

/**
 * Discord draws emoji at text size, but a heading line ("# ") makes them
 * bigger. These control how big the tiles are: "#" is largest, then "##", "###".
 */
export const BOARD_HEADING = "#";
export const KEYBOARD_HEADING = "##";

function renderTileBoard(guesses: Guess[], answer: string, showBy: boolean, tiles: EmojiIds): string {
  const rows = guesses.map((g) => {
    const marks = scoreGuess(g.word, answer);
    return g.word.split("").map((ch, i) => letterTile(tiles, ch, marks[i])).join("");
  });
  if (isPlaying(guesses, answer)) {
    rows.push(knownGreens(guesses, answer).map((ch) => (ch ? letterTile(tiles, ch, "correct") : tile(tiles, "blank"))).join(""));
  }
  while (rows.length < MAX_GUESSES) rows.push(tile(tiles, "blank").repeat(WORD_LENGTH));

  const lines = rows.map((r) => `${BOARD_HEADING} ${r}`);
  // Names would be huge inside the headings, so credit guessers on one small line instead.
  if (showBy && guesses.length) {
    lines.push(`-# Guesses: ${guesses.map((g, i) => `${i + 1} <@${g.by}>`).join(" · ")}`);
  }
  return lines.join("\n");
}

/** Just the guesses that were made, letters included (no empty rows). For finished games. */
export function renderPlayedRows(guesses: Guess[], answer: string, emoji: EmojiIds | null = null): string {
  return renderBoard(guesses, answer, false, emoji).split("\n").slice(0, guesses.length).join("\n");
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

/** A QWERTY keyboard showing what's known about each letter. */
export function renderKeyboard(guesses: Guess[], answer: string, emoji: EmojiIds | null = null): string {
  const states = letterStates(guesses, answer);
  const tiles = hasAllTiles(emoji) ? emoji : null;

  return KEYBOARD_ROWS.map((row) =>
    row
      .split("")
      .map((ch) => {
        if (tiles) return letterTile(tiles, ch, states[ch] ?? "unused");
        // Plain text: ~~ruled out~~, **right spot**, __wrong spot__, plain = not tried.
        const L = ch.toUpperCase();
        return states[ch] === "absent" ? `~~${L}~~` : states[ch] === "correct" ? `**${L}**` : states[ch] === "present" ? `__${L}__` : L;
      })
      .join(tiles ? "" : " "),
  )
    .map((line) => (tiles ? `${KEYBOARD_HEADING} ${line}` : line))
    .join("\n");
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

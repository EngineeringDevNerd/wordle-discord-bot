// Player stats and the leaderboard. Pure logic, no database code.
//
// Each variant (Classic, Long, Multi, Long Multi) has its own stats. Hard-mode
// games count together with normal ones.
//
// Only daily-word games count, and only solo and vs (not collab, where the
// whole channel shares a board). If someone plays the daily word more than
// once in a day (say solo, then a vs game), only the first one they finished
// counts.

import { MAX_GUESSES } from "./game";

/** One finished daily game for one player. */
export interface DailyResult {
  userId: string;
  /** Day of the daily word, YYYY-MM-DD, in the bot's time zone. */
  day: string;
  won: boolean;
  guesses: number;
  finishedAt: number;
}

export interface PlayerStats {
  userId: string;
  played: number;
  wins: number;
  /** 0-100, rounded. */
  winPct: number;
  currentStreak: number;
  maxStreak: number;
  /** Average guesses in games you won, or null with no wins. */
  avgGuesses: number | null;
  /** How many wins took 1, 2, ... guesses (6 rows, or 9 for Multi). */
  distribution: number[];
  /** Your most recent counted game. */
  last: DailyResult | null;
}

/** Keep each player's first finished game per day. */
export function firstPerDay(results: DailyResult[]): DailyResult[] {
  const best = new Map<string, DailyResult>();
  for (const r of results) {
    const key = `${r.userId}:${r.day}`;
    const seen = best.get(key);
    if (!seen || r.finishedAt < seen.finishedAt) best.set(key, r);
  }
  return [...best.values()];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);

/**
 * Work out one player's stats. `today` is the current day in the bot's time zone. A streak is
 * wins on back-to-back days. It stays alive until you miss a whole day, so a
 * streak through yesterday still counts while today's word is unplayed.
 */
export function playerStats(userId: string, results: DailyResult[], today: string, maxGuesses = MAX_GUESSES): PlayerStats {
  const games = firstPerDay(results.filter((r) => r.userId === userId)).sort((a, b) => dayNumber(a.day) - dayNumber(b.day));
  const distribution = new Array(maxGuesses).fill(0);
  let wins = 0;
  let totalGuesses = 0;
  let run = 0;
  let maxStreak = 0;
  let prevDay: number | null = null;

  for (const g of games) {
    const d = dayNumber(g.day);
    if (g.won) {
      wins++;
      totalGuesses += g.guesses;
      if (g.guesses >= 1 && g.guesses <= maxGuesses) distribution[g.guesses - 1]++;
      run = prevDay !== null && d - prevDay === 1 && run > 0 ? run + 1 : 1;
      maxStreak = Math.max(maxStreak, run);
    } else {
      run = 0;
    }
    prevDay = d;
  }

  const last = games.at(-1) ?? null;
  const alive = last !== null && last.won && dayNumber(today) - dayNumber(last.day) <= 1;
  return {
    userId,
    played: games.length,
    wins,
    winPct: games.length ? Math.round((wins / games.length) * 100) : 0,
    currentStreak: alive ? run : 0,
    maxStreak,
    avgGuesses: wins ? totalGuesses / wins : null,
    distribution,
    last,
  };
}

export function allPlayerStats(results: DailyResult[], today: string, maxGuesses = MAX_GUESSES): PlayerStats[] {
  const users = [...new Set(results.map((r) => r.userId))];
  return users.map((u) => playerStats(u, results, today, maxGuesses));
}

export type Ranking = "win" | "streak" | "best" | "avg";

export const RANKING_NAME: Record<Ranking, string> = {
  win: "Win %",
  streak: "Current streak",
  best: "Best streak",
  avg: "Average guesses",
};

/** Win % and average guesses need a few games first, so one lucky game can't top the board. */
export const MIN_GAMES = 3;
export const LEADERBOARD_SIZE = 10;

export function rankPlayers(stats: PlayerStats[], by: Ranking): PlayerStats[] {
  const pick = (keep: (s: PlayerStats) => boolean, order: (a: PlayerStats, b: PlayerStats) => number) =>
    stats.filter(keep).sort(order).slice(0, LEADERBOARD_SIZE);
  switch (by) {
    case "win":
      return pick((s) => s.played >= MIN_GAMES, (a, b) => b.winPct - a.winPct || b.played - a.played);
    case "streak":
      return pick((s) => s.currentStreak > 0, (a, b) => b.currentStreak - a.currentStreak || b.maxStreak - a.maxStreak);
    case "best":
      return pick((s) => s.maxStreak > 0, (a, b) => b.maxStreak - a.maxStreak || b.currentStreak - a.currentStreak);
    case "avg":
      return pick((s) => s.wins >= MIN_GAMES, (a, b) => (a.avgGuesses ?? Infinity) - (b.avgGuesses ?? Infinity) || b.wins - a.wins);
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The number shown for each player on the leaderboard. */
export function rankingValue(s: PlayerStats, by: Ranking): string {
  switch (by) {
    case "win":
      return `**${s.winPct}%** (${plural(s.played, "game")})`;
    case "streak":
      return `**${plural(s.currentStreak, "day")}**`;
    case "best":
      return `**${plural(s.maxStreak, "day")}**`;
    case "avg":
      return `**${(s.avgGuesses ?? 0).toFixed(2)}** (${plural(s.wins, "win")})`;
  }
}

// Database access. Every query the bot makes lives here.

import type { Guess } from "./game";
import type { DailyResult } from "./stats";

export type Mode = "solo" | "collab" | "vs";
export type GameStatus = "lobby" | "active" | "finished";
export type BoardStatus = "playing" | "won" | "lost";

export const TEAM = "team";
/** Shared games older than this are treated as abandoned. */
export const STALE_MS = 24 * 60 * 60 * 1000;

export interface Game {
  id: string;
  mode: Mode;
  guild_id: string | null;
  channel_id: string;
  host_id: string;
  word: string;
  word_source: "daily" | "random";
  day: string;
  status: GameStatus;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  /** 1 if hard mode is on. */
  hard: number;
}

export interface Board {
  game_id: string;
  user_id: string;
  guesses: Guess[];
  guess_count: number;
  status: BoardStatus;
  joined_at: number;
  finished_at: number | null;
}

interface BoardRow extends Omit<Board, "guesses"> {
  guesses: string;
}

function toBoard(row: BoardRow): Board {
  return { ...row, guesses: JSON.parse(row.guesses) as Guess[] };
}

export class Store {
  constructor(private db: D1Database) {}

  async createGame(game: Game, firstBoardUser: string): Promise<void> {
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO games (id, mode, guild_id, channel_id, host_id, word, word_source, day, status, created_at, started_at, ended_at, hard)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          game.id, game.mode, game.guild_id, game.channel_id, game.host_id, game.word,
          game.word_source, game.day, game.status, game.created_at, game.started_at, game.ended_at, game.hard,
        ),
      this.db
        .prepare(`INSERT INTO boards (game_id, user_id, joined_at) VALUES (?, ?, ?)`)
        .bind(game.id, firstBoardUser, game.created_at),
    ]);
  }

  async getGame(id: string): Promise<Game | null> {
    return this.db.prepare(`SELECT * FROM games WHERE id = ?`).bind(id).first<Game>();
  }

  /** The collab or vs game running in a channel, if any. */
  async getSharedGame(channelId: string): Promise<Game | null> {
    return this.db
      .prepare(
        `SELECT * FROM games WHERE channel_id = ? AND mode IN ('collab','vs') AND status IN ('lobby','active')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(channelId)
      .first<Game>();
  }

  /** The user's unfinished solo game in a channel, if any. */
  async getSoloGame(channelId: string, userId: string): Promise<Game | null> {
    return this.db
      .prepare(
        `SELECT * FROM games WHERE channel_id = ? AND mode = 'solo' AND host_id = ? AND status = 'active'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(channelId, userId)
      .first<Game>();
  }

  async hasPlayedDailySolo(userId: string, day: string): Promise<boolean> {
    const row = await this.db
      .prepare(`SELECT 1 AS x FROM games WHERE mode = 'solo' AND host_id = ? AND word_source = 'daily' AND day = ? LIMIT 1`)
      .bind(userId, day)
      .first();
    return row !== null;
  }

  async getBoard(gameId: string, userId: string): Promise<Board | null> {
    const row = await this.db
      .prepare(`SELECT * FROM boards WHERE game_id = ? AND user_id = ?`)
      .bind(gameId, userId)
      .first<BoardRow>();
    return row ? toBoard(row) : null;
  }

  async listBoards(gameId: string): Promise<Board[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM boards WHERE game_id = ? ORDER BY joined_at`)
      .bind(gameId)
      .all<BoardRow>();
    return results.map(toBoard);
  }

  /** Add a player to a vs lobby. Returns false if they were already in. */
  async joinGame(gameId: string, userId: string, now: number): Promise<boolean> {
    const res = await this.db
      .prepare(`INSERT OR IGNORE INTO boards (game_id, user_id, joined_at) VALUES (?, ?, ?)`)
      .bind(gameId, userId, now)
      .run();
    return res.meta.changes > 0;
  }

  /** Move a vs lobby to active. Returns false if it wasn't in the lobby any more. */
  async startGame(gameId: string, now: number): Promise<boolean> {
    const res = await this.db
      .prepare(`UPDATE games SET status = 'active', started_at = ? WHERE id = ? AND status = 'lobby'`)
      .bind(now, gameId)
      .run();
    return res.meta.changes > 0;
  }

  /**
   * Save a new guess. Only succeeds if nobody else changed the board since we
   * read it, so two people guessing at once on a shared board can't clobber
   * each other. Returns false if the board had moved on.
   */
  async saveGuess(board: Board, guesses: Guess[], status: BoardStatus, now: number): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE boards SET guesses = ?, guess_count = ?, status = ?, finished_at = ?
         WHERE game_id = ? AND user_id = ? AND guess_count = ? AND status = 'playing'`,
      )
      .bind(
        JSON.stringify(guesses), guesses.length, status, status === "playing" ? null : now,
        board.game_id, board.user_id, board.guess_count,
      )
      .run();
    return res.meta.changes > 0;
  }

  /** Mark every unfinished board in a game as lost (used when a game is ended early). */
  async forfeitRemaining(gameId: string, now: number): Promise<void> {
    await this.db
      .prepare(`UPDATE boards SET status = 'lost', finished_at = ? WHERE game_id = ? AND status = 'playing'`)
      .bind(now, gameId)
      .run();
  }

  /** Finish a game. Returns false if it was already finished (so we only announce once). */
  async finishGame(gameId: string, now: number): Promise<boolean> {
    const res = await this.db
      .prepare(`UPDATE games SET status = 'finished', ended_at = ? WHERE id = ? AND status != 'finished'`)
      .bind(now, gameId)
      .run();
    return res.meta.changes > 0;
  }

  // ---------- Stats ----------

  /** Every finished daily solo or vs game for one player. */
  async dailyResultsFor(userId: string): Promise<DailyResult[]> {
    const { results } = await this.db
      .prepare(`${DAILY_RESULTS} AND b.user_id = ?`)
      .bind(userId)
      .all<DailyRow>();
    return results.map(toDailyResult);
  }

  /** Every finished daily solo or vs game for everyone who has played one in this server. */
  async dailyResultsInServer(guildId: string): Promise<DailyResult[]> {
    const { results } = await this.db
      .prepare(
        `${DAILY_RESULTS} AND b.user_id IN (
           SELECT b2.user_id FROM boards b2 JOIN games g2 ON g2.id = b2.game_id
           WHERE g2.word_source = 'daily' AND g2.guild_id = ? AND g2.mode IN ('solo','vs')
         )`,
      )
      .bind(guildId)
      .all<DailyRow>();
    return results.map(toDailyResult);
  }
}

// Daily solo and vs games only. A vs lobby that never started doesn't count.
const DAILY_RESULTS = `
  SELECT b.user_id, g.day, b.status, b.guess_count, b.finished_at
  FROM boards b JOIN games g ON g.id = b.game_id
  WHERE g.word_source = 'daily' AND g.mode IN ('solo','vs') AND g.started_at IS NOT NULL
    AND b.status IN ('won','lost')`;

interface DailyRow {
  user_id: string;
  day: string;
  status: BoardStatus;
  guess_count: number;
  finished_at: number | null;
}

function toDailyResult(r: DailyRow): DailyResult {
  return { userId: r.user_id, day: r.day, won: r.status === "won", guesses: r.guess_count, finishedAt: r.finished_at ?? 0 };
}

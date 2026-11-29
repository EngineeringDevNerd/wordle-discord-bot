-- Database tables for the Wordle bot (Cloudflare D1, which is SQLite).
-- Later changes are in the numbered files after this one. `npm run db:migrate`
-- applies whichever ones your database hasn't had yet.

-- One row per game, in any mode.
CREATE TABLE IF NOT EXISTS games (
  id          TEXT PRIMARY KEY,
  mode        TEXT NOT NULL,              -- 'solo' | 'collab' | 'vs'
  guild_id    TEXT,                       -- server id (null in DMs)
  channel_id  TEXT NOT NULL,
  host_id     TEXT NOT NULL,              -- who started it
  word        TEXT NOT NULL,              -- the secret word
  word_source TEXT NOT NULL,              -- 'daily' | 'random'
  day         TEXT NOT NULL,              -- UTC date the game started, YYYY-MM-DD
  status      TEXT NOT NULL,              -- 'lobby' (vs only) | 'active' | 'finished'
  created_at  INTEGER NOT NULL,           -- milliseconds since 1970
  started_at  INTEGER,                    -- when guessing opened (vs timing starts here)
  ended_at    INTEGER
);

CREATE INDEX IF NOT EXISTS idx_games_channel ON games (channel_id, status);

-- One board per player per game. Collaborative games have a single shared
-- board stored under user_id 'team'.
CREATE TABLE IF NOT EXISTS boards (
  game_id     TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  guesses     TEXT NOT NULL DEFAULT '[]', -- JSON list of {word, by, at}
  guess_count INTEGER NOT NULL DEFAULT 0, -- used to stop two guesses landing at once
  status      TEXT NOT NULL DEFAULT 'playing', -- 'playing' | 'won' | 'lost'
  joined_at   INTEGER NOT NULL,
  finished_at INTEGER,
  PRIMARY KEY (game_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_boards_user ON boards (user_id, status);

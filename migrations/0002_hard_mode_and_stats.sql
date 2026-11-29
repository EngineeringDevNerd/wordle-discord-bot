-- v2: hard mode, and an index that keeps stats and the leaderboard quick.

-- 1 if the game was started in hard mode (hints must be used in later guesses).
ALTER TABLE games ADD COLUMN hard INTEGER NOT NULL DEFAULT 0;

-- Stats only look at daily-word games.
CREATE INDEX IF NOT EXISTS idx_games_daily ON games (word_source, guild_id);

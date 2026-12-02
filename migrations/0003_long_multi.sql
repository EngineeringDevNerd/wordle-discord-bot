-- v3: Long (6-letter) and Multi (4 words at once) games, and per-game guess limits.
--
-- Multi games keep their 4 words in `word`, separated by commas.

-- 1 for 6-letter words.
ALTER TABLE games ADD COLUMN long INTEGER NOT NULL DEFAULT 0;
-- 1 for Multi (4 words, Quordle-style).
ALTER TABLE games ADD COLUMN multi INTEGER NOT NULL DEFAULT 0;
-- How many guesses this game allows. Games from before this change keep 6,
-- including hard-mode ones (new hard-mode games get one fewer).
ALTER TABLE games ADD COLUMN max_guesses INTEGER NOT NULL DEFAULT 6;

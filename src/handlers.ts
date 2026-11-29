// What the bot does for each slash command and button press.

import {
  MAX_GUESSES, dailyWord, dayKey, formatDuration, timeZoneLabel, hardModeProblem, isPlaying, isSolved, normalizeGuess, randomWord,
  rankVs, renderBoard, renderKeyboard, renderShareGrid, validateGuess, type Guess,
} from "./game";
import { STALE_MS, Store, TEAM, type Board, type Game, type Mode } from "./db";
import {
  button, canModerate, followUp, getChannelId, getUser, readOptions, reply, row, updateMessage,
  type FileUpload, type Interaction, type Reply,
} from "./discord";
import { boardPicture, statsPicture } from "./image";
import { MIN_GAMES, RANKING_NAME, allPlayerStats, playerStats, rankPlayers, rankingValue, type Ranking } from "./stats";

export interface Ctx {
  store: Store;
  interaction: Interaction;
  dailySalt: string;
  /** The time zone whose midnight starts a new daily word, like "America/Chicago". */
  timeZone: string;
  /**
   * Run something after we've answered Discord (follow-up messages). It must
   * wait until our reply is out: if the reply was deferred, Discord would use
   * the first follow-up as the reply instead.
   */
  later: (task: () => Promise<unknown>) => void;
  now: number;
}

const MODE_NAME: Record<Mode, string> = { solo: "Solo", collab: "Collaborative", vs: "Vs" };

// ---------- Drawing the board ----------

interface DrawnBoard {
  /** Text to show with the picture (or the whole board as text if drawing failed). */
  text: string;
  files?: FileUpload[];
}

/**
 * The board as a picture. The keyboard is drawn under it while the game is
 * still going. If drawing ever fails, fall back to the text board so the game
 * keeps working.
 */
function drawBoard(guesses: Guess[], answer: string, opts: { showBy?: boolean; playedRowsOnly?: boolean } = {}): DrawnBoard {
  const keyboard = isPlaying(guesses, answer) && !opts.playedRowsOnly;
  try {
    const data = boardPicture({ guesses, answer, keyboard, playedRowsOnly: opts.playedRowsOnly });
    return { text: opts.showBy ? credits(guesses) : "", files: [{ name: "board.png", data }] };
  } catch (err) {
    console.error("Couldn't draw the board, sending text instead", err);
    let text = renderBoard(guesses, answer, opts.showBy);
    if (opts.playedRowsOnly) text = text.split("\n").slice(0, guesses.length).join("\n");
    if (keyboard) text += `\n\n${renderKeyboard(guesses, answer)}`;
    return { text };
  }
}

/** Who made each guess on a shared board, in small text. */
function credits(guesses: Guess[]): string {
  if (!guesses.length) return "";
  return `-# Guesses: ${guesses.map((g, n) => `${n + 1} <@${g.by}>`).join(" · ")}`;
}

/** Join message parts with blank lines, skipping empty ones. */
const lines = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

const left = (guesses: Guess[]) => {
  const n = MAX_GUESSES - guesses.length;
  return `${n} ${n === 1 ? "guess" : "guesses"} left.`;
};

// ---------- Routing ----------

export async function handleCommand(ctx: Ctx): Promise<Reply> {
  const data = ctx.interaction.data ?? {};
  const { sub, values } = readOptions(data.options);

  if (data.name === "guess") return guess(ctx, values.word ?? "");
  if (data.name === "stats") return showStats(ctx, values.player);
  if (data.name === "leaderboard") return showLeaderboard(ctx, (values.by as Ranking) ?? "win");
  // "wordle" was the command's old name. Accept it until Discord drops it.
  if (data.name !== "wordy" && data.name !== "wordle") return reply("I don't know that command.", { ephemeral: true });

  const setup: Setup = { source: values.word === "random" ? "random" : "daily", hard: values.hard === "true" };
  switch (sub) {
    case "solo":
      return startSolo(ctx, setup);
    case "collab":
      // Collab always uses a random word. A shared board on the daily word
      // would hand everyone in the channel today's answer.
      return startShared(ctx, "collab", { ...setup, source: "random" });
    case "vs":
      return startShared(ctx, "vs", setup);
    case "board":
      return showBoard(ctx);
    case "end":
      return endGame(ctx);
    case "help":
    default:
      return reply(help(ctx.timeZone), { ephemeral: true });
  }
}

export async function handleComponent(ctx: Ctx): Promise<Reply> {
  const [action, gameId] = (ctx.interaction.data?.custom_id ?? "").split(":");
  if (action === "vs_join") return vsJoin(ctx, gameId);
  if (action === "vs_start") return vsStart(ctx, gameId);
  return reply("That button doesn't do anything any more.", { ephemeral: true });
}

// ---------- Starting games ----------

/** Today's date (YYYY-MM-DD) in the bot's time zone. */
const today = (ctx: Ctx) => dayKey(new Date(ctx.now), ctx.timeZone);

interface Setup {
  source: "daily" | "random";
  hard: boolean;
}

function newGame(ctx: Ctx, mode: Mode, { source, hard }: Setup, status: Game["status"]): Game {
  const day = today(ctx);
  return {
    id: crypto.randomUUID(),
    mode,
    guild_id: ctx.interaction.guild_id ?? null,
    channel_id: getChannelId(ctx.interaction),
    host_id: getUser(ctx.interaction).id,
    word: source === "daily" ? dailyWord(day, ctx.dailySalt) : randomWord(),
    word_source: source,
    day,
    status,
    created_at: ctx.now,
    started_at: status === "active" ? ctx.now : null,
    ended_at: null,
    hard: hard ? 1 : 0,
  };
}

function wordLabel(game: Game): string {
  const word = game.word_source === "daily" ? `daily word for ${game.day}` : "random word";
  return game.hard ? `${word}, hard mode` : word;
}

const HARD_NOTE = "Hard mode is on: letters you've found must be used in every later guess.";

/** Reveal the answer. Daily words are hidden behind a spoiler so nobody gets it ruined. */
function reveal(game: Game): string {
  const w = game.word.toUpperCase();
  return game.word_source === "daily" ? `||${w}||` : `**${w}**`;
}

async function startSolo(ctx: Ctx, setup: Setup): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const channelId = getChannelId(ctx.interaction);

  const existing = await ctx.store.getSoloGame(channelId, user.id);
  if (existing) {
    return reply("You already have a solo game going here. Keep guessing with `/guess`, or give up with `/wordy end`.", {
      ephemeral: true,
    });
  }
  if (setup.source === "daily" && (await ctx.store.hasPlayedDailySolo(user.id, today(ctx)))) {
    return reply("You've already played today's daily word. Try `/wordy solo word:Random` for a fresh one.", {
      ephemeral: true,
    });
  }

  const game = newGame(ctx, "solo", setup, "active");
  await ctx.store.createGame(game, user.id);
  const board = drawBoard([], game.word);
  return reply(
    lines(
      `**Solo game started** (${wordLabel(game)}). Only you can see this board.\n` +
        `Guess with \`/guess\`. You get ${MAX_GUESSES} tries.` +
        (game.hard ? `\n${HARD_NOTE}` : ""),
      board.text,
    ),
    { ephemeral: true, files: board.files },
  );
}

async function startShared(ctx: Ctx, mode: "collab" | "vs", setup: Setup): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const channelId = getChannelId(ctx.interaction);

  const existing = await ctx.store.getSharedGame(channelId);
  if (existing) {
    if (ctx.now - existing.created_at > STALE_MS) {
      // Nobody finished it in a day, so clear it out of the way.
      await ctx.store.forfeitRemaining(existing.id, ctx.now);
      await ctx.store.finishGame(existing.id, ctx.now);
    } else {
      return reply(
        `There's already a ${MODE_NAME[existing.mode].toLowerCase()} game in this channel. ` +
          "Finish it first, or the host can stop it with `/wordy end`.",
        { ephemeral: true },
      );
    }
  }

  if (mode === "collab") {
    const game = newGame(ctx, "collab", setup, "active");
    await ctx.store.createGame(game, TEAM);
    const board = drawBoard([], game.word, { showBy: true });
    return reply(
      lines(
        `**Collaborative game started** by <@${user.id}> (${wordLabel(game)}).\n` +
          `Everyone here shares one board and ${MAX_GUESSES} guesses. Use \`/guess\` to play.` +
          (game.hard ? `\n${HARD_NOTE}` : ""),
        board.text,
      ),
      { files: board.files },
    );
  }

  const game = newGame(ctx, "vs", setup, "lobby");
  await ctx.store.createGame(game, user.id);
  return reply(lobbyText(game, [user.id]), { components: lobbyButtons(game.id) });
}

// ---------- Vs lobby ----------

function lobbyText(game: Game, players: string[]): string {
  return (
    `**Vs game lobby** hosted by <@${game.host_id}> (${wordLabel(game)}).\n` +
    "Everyone plays the same word on their own private board. Fewest guesses wins, and ties go to whoever solved it fastest.\n" +
    (game.hard ? `${HARD_NOTE}\n` : "") +
    "\n" +
    `**Players (${players.length}):** ${players.map((p) => `<@${p}>`).join(", ")}\n\n` +
    "Press **Join** to play. The host presses **Start** when everyone's in."
  );
}

function lobbyButtons(gameId: string) {
  return [row(button(`vs_join:${gameId}`, "Join", 3), button(`vs_start:${gameId}`, "Start", 1))];
}

async function vsJoin(ctx: Ctx, gameId: string): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const game = await ctx.store.getGame(gameId);
  if (!game || game.status !== "lobby") {
    return reply("This game has already started or ended, so you can't join it.", { ephemeral: true });
  }
  const joined = await ctx.store.joinGame(gameId, user.id, ctx.now);
  if (!joined) return reply("You're already in this game.", { ephemeral: true });

  const players = (await ctx.store.listBoards(gameId)).map((b) => b.user_id);
  return updateMessage(lobbyText(game, players), lobbyButtons(gameId));
}

async function vsStart(ctx: Ctx, gameId: string): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const game = await ctx.store.getGame(gameId);
  if (!game || game.status !== "lobby") return reply("This game has already started or ended.", { ephemeral: true });
  if (user.id !== game.host_id) return reply("Only the host can start the game.", { ephemeral: true });

  const players = (await ctx.store.listBoards(gameId)).map((b) => b.user_id);
  if (players.length < 2) return reply("You need at least 2 players for vs. Get someone to press **Join**.", { ephemeral: true });

  if (!(await ctx.store.startGame(gameId, ctx.now))) return reply("This game has already started.", { ephemeral: true });

  return updateMessage(
    `**Vs game is on!** (${wordLabel(game)})\n` +
      `**Players:** ${players.map((p) => `<@${p}>`).join(", ")}\n\n` +
      `The clock is running. Use \`/guess\` to play. Your guesses are private, and you get ${MAX_GUESSES} tries. ` +
      "Fewest guesses wins, and ties go to the fastest solve.",
  );
}

// ---------- Guessing ----------

interface Target {
  game: Game;
  board: Board;
}

/**
 * Work out which board a /guess is for. Order: your vs game in this channel,
 * then your solo game here, then the channel's collaborative game.
 */
async function findTarget(ctx: Ctx): Promise<Target | string> {
  const user = getUser(ctx.interaction);
  const channelId = getChannelId(ctx.interaction);
  const shared = await ctx.store.getSharedGame(channelId);

  if (shared?.mode === "vs") {
    const board = await ctx.store.getBoard(shared.id, user.id);
    if (board) {
      if (shared.status === "lobby") return "The vs game hasn't started yet. The host needs to press **Start**.";
      if (board.status !== "playing") return "You've finished this vs game. Hang tight until everyone else is done.";
      return { game: shared, board };
    }
  }

  const solo = await ctx.store.getSoloGame(channelId, user.id);
  if (solo) {
    const board = await ctx.store.getBoard(solo.id, user.id);
    if (board) return { game: solo, board };
  }

  if (shared?.mode === "collab") {
    const board = await ctx.store.getBoard(shared.id, TEAM);
    if (board) return { game: shared, board };
  }

  if (shared?.mode === "vs") {
    return shared.status === "lobby"
      ? "There's a vs game lobby here. Press **Join** on it to play."
      : "There's a vs game running here that you're not in. You can start a solo game with `/wordy solo` while you wait.";
  }
  return "There's no game for you here. Start one with `/wordy solo`, `/wordy collab`, or `/wordy vs`.";
}

async function guess(ctx: Ctx, raw: string): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const target = await findTarget(ctx);
  if (typeof target === "string") return reply(target, { ephemeral: true });
  const { game, board } = target;

  const word = normalizeGuess(raw);
  const problem = validateGuess(word);
  if (problem) return reply(problem, { ephemeral: true });
  if (board.guesses.some((g) => g.word === word)) {
    return reply(`**${word.toUpperCase()}** has already been guessed.`, { ephemeral: true });
  }
  if (game.hard) {
    const hardProblem = hardModeProblem(word, board.guesses, game.word);
    if (hardProblem) return reply(hardProblem, { ephemeral: true });
  }

  const guesses: Guess[] = [...board.guesses, { word, by: user.id, at: ctx.now }];
  const won = word === game.word;
  const status = won ? "won" : guesses.length >= MAX_GUESSES ? "lost" : "playing";

  const saved = await ctx.store.saveGuess(board, guesses, status, ctx.now);
  if (!saved) return reply("Someone else guessed at the same moment. Check the board and try again.", { ephemeral: true });

  if (game.mode === "solo") return afterSoloGuess(ctx, game, guesses, status);
  if (game.mode === "collab") return afterCollabGuess(ctx, game, guesses, status);
  return afterVsGuess(ctx, game, guesses, status);
}

async function afterSoloGuess(ctx: Ctx, game: Game, guesses: Guess[], status: Board["status"]): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const board = drawBoard(guesses, game.word);
  if (status === "playing") return reply(lines(left(guesses), board.text), { ephemeral: true, files: board.files });

  await ctx.store.finishGame(game.id, ctx.now);
  // A * marks a hard-mode score.
  const score = `${status === "won" ? guesses.length : "X"}/${MAX_GUESSES}${game.hard ? "\\*" : ""}`;
  const headline = `<@${user.id}> played the ${wordLabel(game)}: **${score}**`;
  if (game.word_source === "random") {
    // A random word is nobody else's puzzle, so show the actual guesses and the answer.
    const played = drawBoard(guesses, game.word, { playedRowsOnly: true });
    const answer = status === "lost" ? `The word was **${game.word.toUpperCase()}**.` : "";
    ctx.later(() => followUp(ctx.interaction, lines(`${headline}\n${answer}`.trim(), played.text), { files: played.files }));
  } else {
    // The daily word stays squares-only so nobody gets spoiled.
    ctx.later(() => followUp(ctx.interaction, `${headline}\n${renderShareGrid(guesses, game.word)}`));
  }
  const result = status === "won" ? `🎉 You got it in ${guesses.length}!` : `Out of guesses. The word was **${game.word.toUpperCase()}**.`;
  return reply(lines(result, board.text), { ephemeral: true, files: board.files });
}

async function afterCollabGuess(ctx: Ctx, game: Game, guesses: Guess[], status: Board["status"]): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const board = drawBoard(guesses, game.word, { showBy: true });
  if (status === "playing") return reply(`${left(guesses)}\n${board.text}`.trim(), { files: board.files });

  await ctx.store.finishGame(game.id, ctx.now);
  const result =
    status === "won"
      ? `🎉 Solved in **${guesses.length}/${MAX_GUESSES}**! <@${user.id}> landed the winning guess.`
      : `Out of guesses. The word was ${reveal(game)}.`;
  return reply(lines(result, board.text), { files: board.files });
}

async function afterVsGuess(ctx: Ctx, game: Game, guesses: Guess[], status: Board["status"]): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const board = drawBoard(guesses, game.word);
  if (status === "playing") return reply(lines(left(guesses), board.text), { ephemeral: true, files: board.files });

  const elapsed = formatDuration(ctx.now - (game.started_at ?? game.created_at));
  const note =
    status === "won"
      ? `<@${user.id}> solved it in **${guesses.length}/${MAX_GUESSES}** (${elapsed}).`
      : `<@${user.id}> ran out of guesses.`;

  const boards = await ctx.store.listBoards(game.id);
  const allDone = boards.every((b) => b.status !== "playing");
  // finishGame only succeeds once, so results are announced once even if two
  // players finish at the same moment.
  const announce = allDone && (await ctx.store.finishGame(game.id, ctx.now));
  ctx.later(async () => {
    await followUp(ctx.interaction, note);
    if (announce) await followUp(ctx.interaction, vsResults(game, boards));
  });

  const result = status === "won" ? `🎉 You got it in ${guesses.length} (${elapsed})!` : `Out of guesses. The word was **${game.word.toUpperCase()}**.`;
  const waiting = allDone ? "That's everyone. Results are coming up." : "Waiting on the other players.";
  return reply(lines(`${result}\n${waiting}`, board.text), { ephemeral: true, files: board.files });
}

export function vsResults(game: Game, boards: Board[]): string {
  const start = game.started_at ?? game.created_at;
  const ranked = rankVs(
    boards.map((b) => {
      const solved = isSolved(b.guesses, game.word);
      return {
        userId: b.user_id,
        solved,
        guessCount: b.guesses.length,
        solveMs: solved && b.finished_at ? b.finished_at - start : null,
      };
    }),
  );
  const medals = ["🥇", "🥈", "🥉"];
  const lines = ranked.map((r, i) => {
    const place = r.solved ? (medals[i] ?? `${i + 1}.`) : "❌";
    const detail = r.solved ? `${r.guessCount}/${MAX_GUESSES} in ${formatDuration(r.solveMs ?? 0)}` : `X/${MAX_GUESSES}`;
    return `${place} <@${r.userId}>: ${detail}`;
  });
  const winner = ranked[0]?.solved ? `🏆 <@${ranked[0].userId}> wins!` : "Nobody solved it this time.";
  return `**Vs results** (${wordLabel(game)})\n${lines.join("\n")}\n\n${winner} The word was ${reveal(game)}.`;
}

// ---------- Board and end ----------

async function showBoard(ctx: Ctx): Promise<Reply> {
  const target = await findTarget(ctx);
  if (typeof target === "string") return reply(target, { ephemeral: true });
  const { game, board } = target;
  const drawn = drawBoard(board.guesses, game.word, { showBy: game.mode === "collab" });
  return reply(`**${MODE_NAME[game.mode]} game** (${wordLabel(game)}). ${left(board.guesses)}\n${drawn.text}`.trim(), {
    ephemeral: true,
    files: drawn.files,
  });
}

async function endGame(ctx: Ctx): Promise<Reply> {
  const user = getUser(ctx.interaction);
  const channelId = getChannelId(ctx.interaction);

  // Your own solo game comes first.
  const solo = await ctx.store.getSoloGame(channelId, user.id);
  if (solo) {
    await ctx.store.forfeitRemaining(solo.id, ctx.now);
    await ctx.store.finishGame(solo.id, ctx.now);
    return reply(`Solo game ended. The word was **${solo.word.toUpperCase()}**.`, { ephemeral: true });
  }

  const shared = await ctx.store.getSharedGame(channelId);
  if (!shared) return reply("There's no game to end here.", { ephemeral: true });
  if (shared.host_id !== user.id && !canModerate(ctx.interaction)) {
    return reply("Only the host (or a moderator) can end this game.", { ephemeral: true });
  }

  await ctx.store.forfeitRemaining(shared.id, ctx.now);
  await ctx.store.finishGame(shared.id, ctx.now);

  if (shared.mode === "vs" && shared.status === "active") {
    const boards = await ctx.store.listBoards(shared.id);
    return reply(`Vs game ended early by <@${user.id}>.\n\n${vsResults(shared, boards)}`);
  }
  if (shared.mode === "vs") return reply(`<@${user.id}> cancelled the vs lobby.`);
  return reply(`Collaborative game ended by <@${user.id}>. The word was ${reveal(shared)}.`);
}

// ---------- Stats and leaderboard ----------

async function showStats(ctx: Ctx, playerId?: string): Promise<Reply> {
  const me = getUser(ctx.interaction).id;
  const userId = playerId || me;
  const stats = playerStats(userId, await ctx.store.dailyResultsFor(userId), today(ctx));
  if (!stats.played) {
    const who = userId === me ? "You haven't" : `<@${userId}> hasn't`;
    return reply(`${who} finished a daily game yet. Stats count the daily word in solo and vs games.`, { ephemeral: true });
  }

  const avg = stats.avgGuesses === null ? "-" : stats.avgGuesses.toFixed(2);
  const summary =
    `**Wordy stats for <@${userId}>** (daily word, solo and vs)\n` +
    `Played **${stats.played}** · Win % **${stats.winPct}** · Current streak **${stats.currentStreak}** · ` +
    `Best streak **${stats.maxStreak}** · Average guesses **${avg}**`;
  const highlight = stats.last?.won ? stats.last.guesses : null;
  try {
    const data = statsPicture(stats.distribution, highlight);
    return reply(`${summary}\n\n**Guess distribution**`, { files: [{ name: "stats.png", data }] });
  } catch (err) {
    console.error("Couldn't draw the stats chart, sending text instead", err);
    return reply(`${summary}\n\n**Guess distribution**\n${distributionText(stats.distribution, highlight)}`);
  }
}

function distributionText(distribution: number[], highlight: number | null): string {
  const most = Math.max(1, ...distribution);
  return distribution
    .map((n, i) => {
      const bar = (highlight === i + 1 ? "🟩" : "⬛").repeat(Math.max(1, Math.round((n / most) * 10)));
      return `\`${i + 1}\` ${bar} ${n}`;
    })
    .join("\n");
}

async function showLeaderboard(ctx: Ctx, requested: Ranking): Promise<Reply> {
  const guildId = ctx.interaction.guild_id;
  if (!guildId) return reply("The leaderboard only works in a server.", { ephemeral: true });
  const by: Ranking = requested in RANKING_NAME ? requested : "win";

  const stats = allPlayerStats(await ctx.store.dailyResultsInServer(guildId), today(ctx));
  const ranked = rankPlayers(stats, by);
  const title = `🏆 **Leaderboard: ${RANKING_NAME[by]}** (daily word, solo and vs)`;
  const needs =
    by === "win" ? `-# Needs at least ${MIN_GAMES} daily games.` : by === "avg" ? `-# Needs at least ${MIN_GAMES} daily wins.` : "";
  const footer = [needs, "-# Pick another ranking with `/leaderboard by:`"].filter(Boolean).join("\n");

  if (!ranked.length) {
    const empty =
      by === "streak"
        ? "Nobody has a streak going right now. Win today's daily word to start one."
        : by === "best"
          ? "Nobody has won a daily word yet."
          : "Nobody has played enough daily games yet.";
    return reply(lines(title, empty, footer));
  }

  const medals = ["🥇", "🥈", "🥉"];
  const rows = ranked.map((s, i) => `${medals[i] ?? `${i + 1}.`} <@${s.userId}>: ${rankingValue(s, by)}`);
  return reply(lines(title, rows.join("\n"), footer));
}

const help = (timeZone: string) => `**How to play Wordy**
Guess the hidden 5-letter word in ${MAX_GUESSES} tries. After each guess:
🟩 right letter, right spot · 🟨 in the word, wrong spot · ⬛ not in the word

**Commands**
\`/wordy solo\`: your own private game
\`/wordy collab\`: everyone in the channel works on one shared board (always a random word)
\`/wordy vs\`: open a lobby. Everyone plays the same word privately. Fewest guesses wins, fastest time breaks ties
\`/guess word\`: make a guess
\`/wordy board\`: see your current board
\`/wordy end\`: give up your solo game, or (host or moderator) end the channel's game
\`/stats\`: your daily-word stats (add \`player:\` to see someone else's)
\`/leaderboard\`: this server's top players by win %, streak, or average guesses

Add \`word:Random\` to \`/wordy solo\` or \`/wordy vs\` for a random word. The default is the daily word, which is the same for everyone and changes at midnight ${timeZoneLabel(timeZone)}.
Add \`hard:True\` for hard mode: letters you've found must be used in every later guess.
Stats and the leaderboard count your first finished daily word each day, in solo or vs. Random words and collab games don't count.
If you're in more than one game, \`/guess\` goes to your vs game first, then your solo game, then the channel's collab game.`;

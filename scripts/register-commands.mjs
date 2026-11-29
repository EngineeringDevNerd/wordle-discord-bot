// Tells Discord about the bot's slash commands. Run it once, and again any
// time you change the commands below.
//
//   DISCORD_TOKEN=... npm run register
//
// Add DISCORD_GUILD_ID=<your server id> to register to one server instantly
// (handy while testing). Without it, commands are global and can take up to
// an hour to show up the first time.

const token = process.env.DISCORD_TOKEN;
// The Application ID lives in package.json ("config"), so you normally only
// need to pass the token. DISCORD_APPLICATION_ID overrides it.
const appId = process.env.DISCORD_APPLICATION_ID || process.env.npm_package_config_applicationId;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !appId) {
  console.error("Set DISCORD_TOKEN first (and your Application ID in package.json). See the README.");
  process.exit(1);
}

const SUBCOMMAND = 1;
const STRING = 3;
const BOOLEAN = 5;
const USER = 6;

const wordChoice = {
  name: "word",
  description: "Daily word (same for everyone today) or a random one. Default: daily",
  type: STRING,
  required: false,
  choices: [
    { name: "Daily", value: "daily" },
    { name: "Random", value: "random" },
  ],
};

const hardChoice = {
  name: "hard",
  description: "Hard mode: letters you've found must be used in every later guess. Default: off",
  type: BOOLEAN,
  required: false,
};
const startOptions = [wordChoice, hardChoice];

const commands = [
  {
    name: "wordy",
    description: "Play Wordy, the daily five-letter word game",
    options: [
      { name: "solo", description: "Start your own private game", type: SUBCOMMAND, options: startOptions },
      // No word choice: collab is always a random word, so it can't spoil the daily one.
      { name: "collab", description: "Start a shared board for everyone here (always a random word)", type: SUBCOMMAND, options: [hardChoice] },
      { name: "vs", description: "Open a lobby to race others on the same word", type: SUBCOMMAND, options: startOptions },
      { name: "board", description: "Show your current board", type: SUBCOMMAND },
      { name: "end", description: "Give up your solo game, or end the channel's game (host or mods)", type: SUBCOMMAND },
      { name: "help", description: "How to play", type: SUBCOMMAND },
    ],
  },
  {
    name: "guess",
    description: "Make a guess in Wordy",
    options: [{ name: "word", description: "Your 5-letter guess", type: STRING, required: true, min_length: 5, max_length: 5 }],
  },
  {
    name: "stats",
    description: "Daily-word stats: win %, streaks, and guess distribution",
    options: [{ name: "player", description: "Whose stats to show. Default: yours", type: USER, required: false }],
  },
  {
    name: "leaderboard",
    description: "This server's top daily-word players",
    options: [
      {
        name: "by",
        description: "What to rank by. Default: win %",
        type: STRING,
        required: false,
        choices: [
          { name: "Win %", value: "win" },
          { name: "Current streak", value: "streak" },
          { name: "Best streak", value: "best" },
          { name: "Average guesses", value: "avg" },
        ],
      },
    ],
  },
];

const url = guildId
  ? `https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`
  : `https://discord.com/api/v10/applications/${appId}/commands`;

const res = await fetch(url, {
  method: "PUT",
  headers: { "content-type": "application/json", authorization: `Bot ${token}` },
  body: JSON.stringify(commands),
});

if (!res.ok) {
  console.error(`Discord said no (${res.status}):`, await res.text());
  process.exit(1);
}
console.log(`Registered ${commands.length} commands ${guildId ? `to server ${guildId}` : "globally"}.`);

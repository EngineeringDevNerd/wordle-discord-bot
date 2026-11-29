// Uploads the colored letter tiles in emoji/ to your Discord app, then tells
// the bot their ids. Run it once (running it again is safe: tiles that are
// already uploaded are skipped).
//
//   DISCORD_TOKEN=... npm run emoji
//
// These are "application emojis": they belong to the bot, work in every
// server it's in, and don't use any of your server's emoji slots.

import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const token = process.env.DISCORD_TOKEN;
// The Application ID lives in package.json ("config"), so you normally only
// need to pass the token. DISCORD_APPLICATION_ID overrides it.
const appId = process.env.DISCORD_APPLICATION_ID || process.env.npm_package_config_applicationId;
if (!token || !appId) {
  console.error("Set DISCORD_TOKEN first (and your Application ID in package.json). See the README.");
  process.exit(1);
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = path.join(root, "emoji");
const api = `https://discord.com/api/v10/applications/${appId}/emojis`;
const headers = { "content-type": "application/json", authorization: `Bot ${token}` };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(url, init = {}) {
  for (;;) {
    const res = await fetch(url, { ...init, headers });
    if (res.status === 429) {
      // Discord asks us to slow down; wait as long as it says.
      const { retry_after = 1 } = await res.json();
      await sleep(retry_after * 1000 + 100);
      continue;
    }
    if (!res.ok) {
      console.error(`Discord said no (${res.status}):`, await res.text());
      process.exit(1);
    }
    return res.json();
  }
}

const files = readdirSync(dir).filter((f) => /^([a-z]_[uxyg]|blank)\.png$/.test(f)).sort();
const existing = new Map((await call(api)).items.map((e) => [e.name, e.id]));

let uploaded = 0;
for (const file of files) {
  const name = file.replace(".png", "");
  if (existing.has(name)) continue;
  const image = `data:image/png;base64,${readFileSync(path.join(dir, file)).toString("base64")}`;
  const emoji = await call(api, { method: "POST", body: JSON.stringify({ name, image }) });
  existing.set(name, emoji.id);
  uploaded++;
  process.stdout.write(`\rUploaded ${uploaded} tiles...`);
}
console.log(`\nUploaded ${uploaded} new tiles (${files.length - uploaded} were already there).`);

// Tile name ("a_g", "blank", ...) -> emoji id. The bot reads this from the EMOJI_IDS secret.
const ids = {};
for (const file of files) {
  const name = file.replace(".png", "");
  ids[name] = existing.get(name);
}

console.log("Saving the tile ids to the bot (EMOJI_IDS secret)...");
const result = spawnSync("npx wrangler secret put EMOJI_IDS", {
  cwd: root,
  input: JSON.stringify(ids),
  stdio: ["pipe", "inherit", "inherit"],
  shell: true,
});
if (result.status !== 0) {
  console.error("Couldn't save the secret. Make sure you've run `npx wrangler login` and deployed the bot once.");
  process.exit(1);
}
console.log("Done! The keyboard will show colored tiles from your next guess on.");

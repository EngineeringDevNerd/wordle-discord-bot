// Small helpers for talking to Discord over HTTP interactions.
// Docs: https://discord.com/developers/docs/interactions/receiving-and-responding

export const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
} as const;

export const ResponseType = {
  PONG: 1,
  CHANNEL_MESSAGE: 4,
  /** "Bot is thinking..." while we finish the work. */
  DEFERRED_CHANNEL_MESSAGE: 5,
  /** Acknowledge a button press now, edit the message later. */
  DEFERRED_UPDATE_MESSAGE: 6,
  UPDATE_MESSAGE: 7,
} as const;

export const EPHEMERAL = 1 << 6;
const MANAGE_MESSAGES = 1n << 13n;

export interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
}

export interface CommandOption {
  name: string;
  type: number;
  value?: string | number | boolean;
  options?: CommandOption[];
}

export interface Interaction {
  id: string;
  application_id: string;
  type: number;
  token: string;
  guild_id?: string;
  channel_id?: string;
  channel?: { id: string };
  member?: { user: DiscordUser; permissions?: string };
  user?: DiscordUser;
  data?: {
    name?: string;
    options?: CommandOption[];
    custom_id?: string;
  };
}

export interface MessageBody {
  content?: string;
  flags?: number;
  components?: unknown[];
  allowed_mentions?: { parse: string[] };
}

export function getUser(i: Interaction): DiscordUser {
  const u = i.member?.user ?? i.user;
  if (!u) throw new Error("Interaction has no user");
  return u;
}

export function getChannelId(i: Interaction): string {
  const id = i.channel_id ?? i.channel?.id;
  if (!id) throw new Error("Interaction has no channel");
  return id;
}

/** True if the user can manage messages in this channel (lets mods end games). */
export function canModerate(i: Interaction): boolean {
  if (!i.member?.permissions) return false;
  return (BigInt(i.member.permissions) & MANAGE_MESSAGES) === MANAGE_MESSAGES;
}

/** Turn the nested options of a slash command into a flat lookup. */
export function readOptions(options: CommandOption[] | undefined): {
  sub?: string;
  values: Record<string, string>;
} {
  const values: Record<string, string> = {};
  let sub: string | undefined;
  for (const opt of options ?? []) {
    if (opt.type === 1) {
      // Subcommand
      sub = opt.name;
      for (const inner of opt.options ?? []) values[inner.name] = String(inner.value);
    } else {
      values[opt.name] = String(opt.value);
    }
  }
  return { sub, values };
}

// Mentions show up as names but never ping anyone.
const NO_PINGS = { parse: [] as string[] };

export function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
}

export function reply(content: string, opts: { ephemeral?: boolean; components?: unknown[] } = {}): Response {
  return json({
    type: ResponseType.CHANNEL_MESSAGE,
    data: {
      content,
      flags: opts.ephemeral ? EPHEMERAL : undefined,
      components: opts.components,
      allowed_mentions: NO_PINGS,
    },
  });
}

export function updateMessage(content: string, components: unknown[] = []): Response {
  return json({
    type: ResponseType.UPDATE_MESSAGE,
    data: { content, components, allowed_mentions: NO_PINGS },
  });
}

/** Call Discord's webhook API for this interaction. Errors are logged, never thrown. */
async function webhook(i: Interaction, method: "POST" | "PATCH", path: string, body: MessageBody): Promise<void> {
  const url = `https://discord.com/api/v10/webhooks/${i.application_id}/${i.token}${path}`;
  try {
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allowed_mentions: NO_PINGS, ...body }),
    });
    if (!res.ok) console.error(`Discord ${method} ${path || "/"} failed`, res.status, await res.text());
  } catch (err) {
    // A missed message shouldn't break the game.
    console.error(`Discord ${method} ${path || "/"} failed`, err);
  }
}

/** Post an extra message after the main reply (e.g. a public "I finished!" note). */
export function followUp(i: Interaction, content: string, ephemeral = false): Promise<void> {
  return sendFollowUp(i, { content, flags: ephemeral ? EPHEMERAL : undefined });
}

export function sendFollowUp(i: Interaction, body: MessageBody): Promise<void> {
  return webhook(i, "POST", "", body);
}

/** Replace the original reply (or, for a button press, the message the button is on). */
export function editOriginal(i: Interaction, body: MessageBody): Promise<void> {
  return webhook(i, "PATCH", "/messages/@original", body);
}

export function button(customId: string, label: string, style: 1 | 2 | 3 | 4 = 1) {
  return { type: 2, custom_id: customId, label, style };
}

export function row(...components: unknown[]) {
  return { type: 1, components };
}

// ---------- Signature check ----------

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

/**
 * Discord signs every request. We must reject anything that doesn't verify,
 * or Discord will refuse to save our endpoint URL.
 */
export async function verifySignature(
  body: string,
  signature: string | null,
  timestamp: string | null,
  publicKeyHex: string,
): Promise<boolean> {
  if (!signature || !timestamp || !/^[0-9a-f]+$/i.test(signature)) return false;
  try {
    const key = await crypto.subtle.importKey("raw", hexToBytes(publicKeyHex), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      hexToBytes(signature),
      new TextEncoder().encode(timestamp + body),
    );
  } catch {
    return false;
  }
}

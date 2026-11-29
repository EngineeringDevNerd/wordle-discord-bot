// Entry point. Cloudflare runs this for every request Discord sends us.

import { Store } from "./db";
import { InteractionType, ResponseType, json, reply, verifySignature, type Interaction } from "./discord";
import { handleCommand, handleComponent, type Ctx } from "./handlers";
import { respondInTime } from "./respond";

export interface Env {
  DB: D1Database;
  /** From the Discord Developer Portal, "General Information" page. */
  DISCORD_PUBLIC_KEY: string;
  /** Optional. Any random text. Changes the daily word sequence so it can't be predicted from the code. */
  DAILY_SALT?: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "GET") {
      return new Response("Wordle bot is running. Point Discord's Interactions Endpoint URL here.");
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    const body = await request.text();
    const ok = await verifySignature(
      body,
      request.headers.get("X-Signature-Ed25519"),
      request.headers.get("X-Signature-Timestamp"),
      env.DISCORD_PUBLIC_KEY,
    );
    if (!ok) return new Response("Bad request signature", { status: 401 });

    const interaction = JSON.parse(body) as Interaction;
    if (interaction.type === InteractionType.PING) return json({ type: ResponseType.PONG });

    if (interaction.type !== InteractionType.APPLICATION_COMMAND && interaction.type !== InteractionType.MESSAGE_COMPONENT) {
      return new Response("Unknown interaction type", { status: 400 });
    }

    // Follow-up jobs the handlers queue. They run after our reply is out.
    const queued: Array<() => Promise<unknown>> = [];
    const handlerCtx: Ctx = {
      store: new Store(env.DB),
      interaction,
      dailySalt: env.DAILY_SALT ?? "",
      later: (task) => queued.push(task),
      now: Date.now(),
    };

    const work = (async () => {
      try {
        return interaction.type === InteractionType.APPLICATION_COMMAND
          ? await handleCommand(handlerCtx)
          : await handleComponent(handlerCtx);
      } catch (err) {
        console.error(err);
        return reply("Something went wrong on my end. Try again in a moment.", { ephemeral: true });
      }
    })();

    return respondInTime({
      interaction,
      work,
      afterReply: async () => {
        for (const task of queued) await task();
      },
      waitUntil: (p) => ctx.waitUntil(p),
    });
  },
};

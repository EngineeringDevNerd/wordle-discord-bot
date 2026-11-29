import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { respondInTime } from "../src/respond";
import { EPHEMERAL, reply, toResponse, updateMessage, type Interaction, type Reply } from "../src/discord";

const command: Interaction = { id: "1", application_id: "app", type: 2, token: "tok", data: { name: "guess" } };
const buttonPress: Interaction = { id: "1", application_id: "app", type: 3, token: "tok", data: { custom_id: "vs_join:g" } };

let calls: Array<{ method: string; url: string; body: any; file?: Blob }>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.body instanceof FormData) {
      const file = init.body.get("files[0]") as Blob;
      calls.push({ method: init.method!, url, body: JSON.parse(String(init.body.get("payload_json"))), file });
    } else {
      calls.push({ method: init.method!, url, body: JSON.parse(String(init.body)) });
    }
    return new Response("{}");
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Run respondInTime and wait for its background work to finish too. */
async function run(interaction: Interaction, work: Promise<Reply>, afterReply = async () => {}) {
  const background: Promise<unknown>[] = [];
  const res = await respondInTime({ interaction, work, afterReply, waitUntil: (p) => background.push(p), deferAfterMs: 20 });
  await Promise.all(background);
  return (await res.json()) as any;
}

describe("respondInTime", () => {
  it("replies directly when the work is fast", async () => {
    const after = vi.fn(async () => {});
    const res = await run(command, Promise.resolve(reply("hi", { ephemeral: true })), after);
    expect(res.type).toBe(4);
    expect(res.data.content).toBe("hi");
    expect(after).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0);
  });

  it("defers a slow private reply, then fills it in before any follow-ups", async () => {
    const work = sleep(50).then(() => reply("your board", { ephemeral: true }));
    const res = await run(command, work, async () => {
      calls.push({ method: "FOLLOWUP_JOB", url: "", body: null });
    });
    expect(res).toEqual({ type: 5, data: { flags: EPHEMERAL } });
    expect(calls.map((c) => c.method)).toEqual(["PATCH", "FOLLOWUP_JOB"]);
    expect(calls[0].url).toBe("https://discord.com/api/v10/webhooks/app/tok/messages/@original");
    expect(calls[0].body.content).toBe("your board");
  });

  it("posts a slow public reply publicly", async () => {
    const work = sleep(50).then(() => reply("collab board"));
    const res = await run(command, work);
    expect(res.type).toBe(5);
    expect(calls.map((c) => c.method)).toEqual(["PATCH", "POST"]);
    expect(calls[1].body.content).toBe("collab board");
    expect(calls[1].body.flags).toBeUndefined();
  });

  it("defers a slow button press and edits the lobby message", async () => {
    const work = sleep(50).then(() => updateMessage("lobby: 2 players"));
    const res = await run(buttonPress, work);
    expect(res).toEqual({ type: 6 });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].body.content).toBe("lobby: 2 players");
  });

  it("sends a slow button error as a private follow-up", async () => {
    const work = sleep(50).then(() => reply("Only the host can start the game.", { ephemeral: true }));
    await run(buttonPress, work);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body.flags).toBe(EPHEMERAL);
  });

  it("attaches the board picture to a late reply", async () => {
    const png = new Uint8Array([1, 2, 3]);
    const work = sleep(50).then(() => reply("3 guesses left.", { ephemeral: true, files: [{ name: "board.png", data: png }] }));
    await run(command, work);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].body.content).toBe("3 guesses left.");
    expect(calls[0].body.attachments).toEqual([{ id: 0, filename: "board.png" }]);
    expect(new Uint8Array(await calls[0].file!.arrayBuffer())).toEqual(png);
  });
});

describe("toResponse", () => {
  it("sends plain JSON when there are no files", async () => {
    const res = toResponse(reply("hi"));
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(((await res.json()) as any).data.content).toBe("hi");
  });

  it("sends multipart form data with the picture attached", async () => {
    const res = toResponse(reply("board", { files: [{ name: "board.png", data: new Uint8Array([9, 9]) }] }));
    expect(res.headers.get("content-type")).toMatch(/^multipart\/form-data; boundary=/);
    const form = await res.formData();
    const payload = JSON.parse(String(form.get("payload_json")));
    expect(payload.type).toBe(4);
    expect(payload.data.content).toBe("board");
    expect(payload.data.attachments).toEqual([{ id: 0, filename: "board.png" }]);
    const file = form.get("files[0]") as File;
    expect(file.name).toBe("board.png");
    expect(file.size).toBe(2);
  });
});

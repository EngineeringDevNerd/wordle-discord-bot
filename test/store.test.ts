/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Store, TEAM, type Game } from "../src/db";

/** Just enough of Cloudflare's D1 API, on an in-memory SQLite database, to run the Store's real SQL. */
function fakeD1(): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) sqlite.exec(readFileSync(`migrations/${f}`, "utf8"));
  const statement = (sql: string, params: unknown[] = []) => {
    const run = () => ({ success: true, meta: { changes: Number(sqlite.prepare(sql).run(...(params as never[])).changes) } });
    return {
      bind: (...p: unknown[]) => statement(sql, p),
      first: async () => (sqlite.prepare(sql).get(...(params as never[])) as unknown) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...(params as never[])) }),
      run: async () => run(),
      runNow: run,
    };
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (stmts: Array<{ runNow: () => unknown }>) => {
      sqlite.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.runNow());
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  } as unknown as D1Database;
}

const game = (id: string, mode: Game["mode"], channel = "chan", at = 1000): Game =>
  ({
    id, mode, guild_id: "guild", channel_id: channel, host_id: "host", word: "crane", word_source: "random", day: "2026-12-04",
    status: mode === "vs" ? "lobby" : "active", created_at: at, started_at: at, ended_at: null, hard: 0, long: 0, multi: 0, max_guesses: 6,
  }) as Game;

describe("Store.createGame", () => {
  it("won't start a second collab or vs game in a channel that already has one", async () => {
    const store = new Store(fakeD1());
    expect(await store.createGame(game("a", "collab"), TEAM)).toBe(true);
    // A second /wordy collab (or vs) that slipped past the earlier check, e.g. both sent at the same moment.
    expect(await store.createGame(game("b", "collab", "chan", 1001), TEAM)).toBe(false);
    expect(await store.createGame(game("c", "vs", "chan", 1002), "host")).toBe(false);
    expect(await store.getBoard("b", TEAM)).toBeNull();
    expect((await store.getSharedGame("chan"))?.id).toBe("a");

    // Other channels and solo games aren't affected.
    expect(await store.createGame(game("d", "collab", "other"), TEAM)).toBe(true);
    expect(await store.createGame(game("e", "solo"), "host")).toBe(true);
  });

  it("clears the channel once the collab game is won, so a new one can start", async () => {
    const store = new Store(fakeD1());
    await store.createGame(game("a", "collab"), TEAM);
    const board = (await store.getBoard("a", TEAM))!;
    expect(await store.saveGuess(board, [{ word: "crane", by: "p1", at: 2000 }], "won", 2000)).toBe(true);
    await store.finishGame("a", 2000);
    expect(await store.getSharedGame("chan")).toBeNull();
    expect(await store.createGame(game("b", "collab", "chan", 3000), TEAM)).toBe(true);
    expect((await store.getSharedGame("chan"))?.id).toBe("b");
  });
});

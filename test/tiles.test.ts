import { describe, expect, it } from "vitest";
import { hasAllTiles, knownGreens, renderBoard, renderKeyboard, renderPlayedRows, tileNames, type EmojiIds, type Guess } from "../src/game";

// Fake emoji ids, as long as real ones (19 digits).
const ids: EmojiIds = Object.fromEntries(tileNames().map((n, i) => [n, String(1000000000000000000n + BigInt(i))]));
const g = (...words: string[]): Guess[] => words.map((word) => ({ word, by: "123456789012345678", at: 0 }));

describe("letter tiles", () => {
  it("needs every tile before using them", () => {
    expect(tileNames()).toHaveLength(105);
    expect(hasAllTiles(ids)).toBe(true);
    expect(hasAllTiles({ ...ids, blank: "" })).toBe(false);
    expect(hasAllTiles(null)).toBe(false);
  });

  it("draws guesses as colored letter tiles", () => {
    const row = renderBoard(g("crane"), "react", false, ids).split("\n")[0];
    expect(row).toBe(
      "# " +
      [`c_y`, `r_y`, `a_g`, `n_x`, `e_y`].map((n) => `<:${n}:${ids[n]}>`).join(""),
    );
  });

  it("carries green letters onto the next row as a reminder", () => {
    // GRADE vs answer GRAPE: G, R, A, E are green.
    expect(knownGreens(g("grade"), "grape")).toEqual(["g", "r", "a", null, "e"]);
    const next = renderBoard(g("grade"), "grape", false, ids).split("\n")[1];
    expect(next).toBe("# " + ["g_g", "r_g", "a_g", "blank", "e_g"].map((n) => `<:${n}:${ids[n]}>`).join(""));
    // Plain-text version too.
    expect(renderBoard(g("grade"), "grape").split("\n")[1]).toBe("🟩🟩🟩⬜🟩  `G R A _ E`");
  });

  it("adds no reminder row once the game is over", () => {
    const rows = renderBoard(g("crane", "react"), "react", false, ids).split("\n");
    expect(rows).toHaveLength(6);
    expect(rows.slice(2).every((r) => r === "# " + `<:blank:${ids.blank}>`.repeat(5))).toBe(true);
  });

  it("credits collab guessers on one small line, not inside the big rows", () => {
    const board = renderBoard([...g("crane"), { word: "split", by: "42", at: 0 }], "react", true, ids).split("\n");
    expect(board).toHaveLength(7);
    expect(board.slice(0, 6).every((r) => r.startsWith("# ") && !r.includes("<@"))).toBe(true);
    expect(board[6]).toBe("-# Guesses: 1 <@123456789012345678> · 2 <@42>");
  });

  it("shows only the played rows, with letters, for a finished game", () => {
    const rows = renderPlayedRows(g("crane", "react"), "react", ids).split("\n");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toBe("# " + ["r_g", "e_g", "a_g", "c_g", "t_g"].map((n) => `<:${n}:${ids[n]}>`).join(""));
    expect(renderPlayedRows(g("crane"), "react")).toBe("🟨🟨🟩⬛🟨  `C R A N E`");
  });

  it("lays the keyboard out in QWERTY rows", () => {
    const kb = renderKeyboard(g("crane"), "react", ids).split("\n");
    expect(kb).toHaveLength(3);
    expect(kb[0].startsWith(`## <:q_u:${ids.q_u}>`)).toBe(true);
    expect(kb[2]).toContain(`<:n_x:${ids.n_x}>`);
    expect(renderKeyboard(g("crane"), "react").split("\n")[2]).toBe("Z X __C__ V B ~~N~~ M");
  });

  it("keeps the biggest message under Discord's 2000-character limit", () => {
    // Worst case: collab board after one guess (most tiles on screen), with
    // 20-digit emoji ids and a 19-digit user id.
    const long: EmojiIds = Object.fromEntries(tileNames().map((n, i) => [n, String(10000000000000000000n + BigInt(i))]));
    for (let n = 1; n <= 5; n++) {
      const guesses = g("about", "fight", "lucky", "snore", "wimpy").slice(0, n).map((x) => ({ ...x, by: "1234567890123456789" }));
      const header = "**Collaborative game** (daily word for 2026-11-29)\n\n";
      const msg = `${header}${renderBoard(guesses, "grape", true, long)}\n\n${renderKeyboard(guesses, "grape", long)}\n5 guesses left.`;
      expect(msg.length).toBeLessThan(1900);
    }
  });
});

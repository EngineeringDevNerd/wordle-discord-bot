import { describe, expect, it } from "vitest";
import { boardPicture, statsPicture } from "../src/image";

const g = (...words: string[]) => words.map((word) => ({ word, by: "1", at: 0 }));
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at);

/** Read the PNG's size and unpack its pixels with the built-in decompressor, to prove the file is valid. */
async function readPng(png: Uint8Array) {
  expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const width = u32(png, 16);
  const height = u32(png, 20);
  const idat: Uint8Array[] = [];
  for (let at = 8; at < png.length; ) {
    const len = u32(png, at);
    const type = String.fromCharCode(...png.slice(at + 4, at + 8));
    if (type === "IDAT") idat.push(png.slice(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const stream = new Blob(idat).stream().pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  return { width, height, raw };
}

describe("boardPicture", () => {
  it("draws a valid PNG of the board and keyboard", async () => {
    const { width, height, raw } = await readPng(boardPicture({ guesses: g("crane", "grade"), answer: "grape" }));
    expect(width).toBeGreaterThan(300);
    expect(height).toBeGreaterThan(width);
    // One filter byte plus one palette byte per pixel, per row.
    expect(raw.length).toBe(height * (width + 1));
  });

  it("draws only the played rows for a summary", async () => {
    const full = await readPng(boardPicture({ guesses: g("crane", "grape"), answer: "grape", keyboard: false }));
    const short = await readPng(boardPicture({ guesses: g("crane", "grape"), answer: "grape", keyboard: false, playedRowsOnly: true }));
    expect(short.width).toBe(full.width);
    expect(short.height).toBeLessThan(full.height / 2);
  });

  it("stays small enough to send quickly", () => {
    const png = boardPicture({ guesses: g("taken", "bates", "stake", "brute", "shoot"), answer: "ought" });
    expect(png.length).toBeLessThan(40_000);
  });

  it("draws the stats chart", async () => {
    const { width, height, raw } = await readPng(statsPicture([0, 1, 12, 345, 6789, 0], 3));
    expect(width).toBeGreaterThan(300);
    expect(height).toBeLessThan(width);
    expect(raw.length).toBe(height * (width + 1));
  });
});

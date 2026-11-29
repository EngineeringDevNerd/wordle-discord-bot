// Draws the board (and keyboard) as a PNG picture.
//
// Discord shows emoji at text size, so a picture is the only way to get big,
// crisp tiles. Everything here is plain arithmetic on a pixel buffer: no font
// or image library, so it stays well inside Cloudflare's free-plan CPU limit.
// Letters come from pre-rendered masks in glyphs.ts.

import { GLYPHS, GLYPH_LEVELS } from "./glyphs";
import { KEYBOARD_ROWS, MAX_GUESSES, WORD_LENGTH, isSolved, knownGreens, letterStates, scoreGuess, type Guess, type Mark } from "./game";

type RGB = [number, number, number];

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const COLORS = {
  background: hex("#121213"),
  outline: hex("#3a3a3c"),
  correct: hex("#538d4e"),
  present: hex("#b59f3b"),
  absent: hex("#3a3a3c"),
  keyUnused: hex("#818384"),
  letter: hex("#ffffff"),
  keyAbsentLetter: hex("#7c7c80"),
};

// Layout, in pixels.
const PAD = 14;
const TILE = 58;
const TILE_GAP = 6;
const KEY_W = 36;
const KEY_H = 46;
const KEY_GAP = 5;
const SECTION_GAP = 20;
const BOARD_W = WORD_LENGTH * TILE + (WORD_LENGTH - 1) * TILE_GAP;
const KEYBOARD_W = 10 * KEY_W + 9 * KEY_GAP;

// One fixed palette for every picture, so each tile can be drawn once and reused.
const PALETTE: RGB[] = [];
const PALETTE_INDEX = new Map<number, number>();
const rgbKey = ([r, g, b]: RGB) => (r << 16) | (g << 8) | b;
function addColor(c: RGB): void {
  if (!PALETTE_INDEX.has(rgbKey(c))) {
    PALETTE_INDEX.set(rgbKey(c), PALETTE.length);
    PALETTE.push(c);
  }
}
const blend = (fg: RGB, bg: RGB, a: number): RGB => [0, 1, 2].map((k) => Math.round(bg[k] + (fg[k] - bg[k]) * a)) as RGB;
// Every letter colour / tile colour pair we draw, at every anti-aliasing shade.
const LETTER_PAIRS: Array<[RGB, RGB]> = [
  [COLORS.letter, COLORS.correct],
  [COLORS.letter, COLORS.present],
  [COLORS.letter, COLORS.absent],
  [COLORS.letter, COLORS.keyUnused],
  [COLORS.keyAbsentLetter, COLORS.absent],
  [COLORS.correct, COLORS.background],
  [COLORS.letter, COLORS.background],
];
addColor(COLORS.background); // index 0, so a fresh buffer is already background
for (const c of Object.values(COLORS)) addColor(c);
for (const [fg, bg] of LETTER_PAIRS) for (let l = 0; l < GLYPH_LEVELS; l++) addColor(blend(fg, bg, l / (GLYPH_LEVELS - 1)));

function colorIndex(c: RGB): number {
  const i = PALETTE_INDEX.get(rgbKey(c));
  if (i === undefined) throw new Error(`Colour ${c} is not in the palette`);
  return i;
}

class Canvas {
  readonly pixels: Uint8Array;

  constructor(readonly width: number, readonly height: number) {
    this.pixels = new Uint8Array(width * height); // all background
  }

  /** Copy a pre-drawn block onto the canvas. */
  blit(block: Canvas, x: number, y: number): void {
    for (let dy = 0; dy < block.height; dy++) {
      this.pixels.set(block.pixels.subarray(dy * block.width, (dy + 1) * block.width), (y + dy) * this.width + x);
    }
  }

  /** Filled rectangle with rounded corners. */
  roundRect(x: number, y: number, w: number, h: number, r: number, fill: RGB): void {
    const c = colorIndex(fill);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (outsideCorner(dx, dy, w, h, r)) continue;
        this.pixels[(y + dy) * this.width + x + dx] = c;
      }
    }
  }

  /** Rounded rectangle outline, `t` pixels thick. */
  roundOutline(x: number, y: number, w: number, h: number, r: number, t: number, stroke: RGB): void {
    const c = colorIndex(stroke);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (outsideCorner(dx, dy, w, h, r)) continue;
        const inner = dx >= t && dy >= t && dx < w - t && dy < h - t && !outsideCorner(dx - t, dy - t, w - 2 * t, h - 2 * t, Math.max(0, r - t));
        if (!inner) this.pixels[(y + dy) * this.width + x + dx] = c;
      }
    }
  }

  /** Draw a letter mask centred in a w×h box, blending fg over bg. */
  letter(mask: Uint8Array, size: number, x: number, y: number, w: number, h: number, fg: RGB, bg: RGB): void {
    const ox = x + Math.floor((w - size) / 2);
    const oy = y + Math.floor((h - size) / 2);
    const shades: number[] = [];
    for (let level = 0; level < GLYPH_LEVELS; level++) shades.push(colorIndex(blend(fg, bg, level / (GLYPH_LEVELS - 1))));
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const level = mask[dy * size + dx];
        if (level) this.pixels[(oy + dy) * this.width + ox + dx] = shades[level];
      }
    }
  }
}

// Tiles and keys are drawn once per Worker instance and then copied.
const blocks = new Map<string, Canvas>();
function block(key: string, w: number, h: number, draw: (c: Canvas) => void): Canvas {
  let b = blocks.get(key);
  if (!b) {
    b = new Canvas(w, h);
    draw(b);
    blocks.set(key, b);
  }
  return b;
}

function outsideCorner(dx: number, dy: number, w: number, h: number, r: number): boolean {
  if (r <= 0) return false;
  const cx = dx < r ? r - 0.5 : dx >= w - r ? w - r - 0.5 : dx;
  const cy = dy < r ? r - 0.5 : dy >= h - r ? h - r - 0.5 : dy;
  const ddx = dx - cx;
  const ddy = dy - cy;
  return ddx * ddx + ddy * ddy > r * r;
}

// Decode the masks once per Worker instance.
const decoded = new Map<string, Uint8Array[]>();
function masks(name: keyof typeof GLYPHS): Uint8Array[] {
  let m = decoded.get(name);
  if (!m) {
    m = GLYPHS[name].masks.map((b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
    decoded.set(name, m);
  }
  return m;
}
// Masks are A-Z, then 0-9 (small size only).
const maskFor = (name: keyof typeof GLYPHS, ch: string) =>
  masks(name)[/[0-9]/.test(ch) ? 26 + Number(ch) : ch.toUpperCase().charCodeAt(0) - 65];

export interface BoardPictureOptions {
  guesses: Guess[];
  answer: string;
  /** Draw the QWERTY keyboard under the board. */
  keyboard?: boolean;
  /** Only draw rows that were guessed (for a finished-game summary). */
  playedRowsOnly?: boolean;
}

/** Draw the board as a PNG. */
export function boardPicture(opts: BoardPictureOptions): Uint8Array {
  const { guesses, answer, keyboard = true, playedRowsOnly = false } = opts;
  const playing = !isSolved(guesses, answer) && guesses.length < MAX_GUESSES;
  const rows = playedRowsOnly ? Math.max(1, guesses.length) : MAX_GUESSES;

  const boardH = rows * TILE + (rows - 1) * TILE_GAP;
  const keyboardH = 3 * KEY_H + 2 * KEY_GAP;
  const width = (keyboard ? Math.max(BOARD_W, KEYBOARD_W) : BOARD_W) + 2 * PAD;
  const height = PAD + boardH + (keyboard ? SECTION_GAP + keyboardH : 0) + PAD;
  const canvas = new Canvas(width, height);

  const fillFor: Record<Mark, RGB> = { correct: COLORS.correct, present: COLORS.present, absent: COLORS.absent };
  const boardX = Math.floor((width - BOARD_W) / 2);
  const big = GLYPHS.big.size;
  const greens = knownGreens(guesses, answer);

  const guessTile = (ch: string, mark: Mark) =>
    block(`tile:${ch}:${mark}`, TILE, TILE, (c) => {
      c.roundRect(0, 0, TILE, TILE, 5, fillFor[mark]);
      c.letter(maskFor("big", ch), big, 0, 0, TILE, TILE, COLORS.letter, fillFor[mark]);
    });
  // Green letters found so far, as an outlined "ghost" tile: a reminder, not a guess.
  const ghostTile = (ch: string) =>
    block(`ghost:${ch}`, TILE, TILE, (c) => {
      c.roundOutline(0, 0, TILE, TILE, 5, 3, COLORS.correct);
      c.letter(maskFor("big", ch), big, 0, 0, TILE, TILE, COLORS.correct, COLORS.background);
    });
  const emptyTile = () => block("empty", TILE, TILE, (c) => c.roundOutline(0, 0, TILE, TILE, 5, 2, COLORS.outline));

  for (let row = 0; row < rows; row++) {
    const y = PAD + row * (TILE + TILE_GAP);
    const guess = guesses[row];
    const marks = guess ? scoreGuess(guess.word, answer) : null;
    const isReminderRow = !guess && playing && row === guesses.length;
    for (let col = 0; col < WORD_LENGTH; col++) {
      const x = boardX + col * (TILE + TILE_GAP);
      const t = guess && marks ? guessTile(guess.word[col], marks[col]) : isReminderRow && greens[col] ? ghostTile(greens[col]!) : emptyTile();
      canvas.blit(t, x, y);
    }
  }

  if (keyboard) {
    const states = letterStates(guesses, answer);
    const small = GLYPHS.small.size;
    const top = PAD + boardH + SECTION_GAP;
    KEYBOARD_ROWS.forEach((keys, r) => {
      const rowW = keys.length * KEY_W + (keys.length - 1) * KEY_GAP;
      const startX = Math.floor((width - rowW) / 2);
      const y = top + r * (KEY_H + KEY_GAP);
      [...keys].forEach((ch, i) => {
        const state = states[ch];
        const key = block(`key:${ch}:${state ?? "unused"}`, KEY_W, KEY_H, (c) => {
          const bg = state ? fillFor[state] : COLORS.keyUnused;
          const fg = state === "absent" ? COLORS.keyAbsentLetter : COLORS.letter;
          c.roundRect(0, 0, KEY_W, KEY_H, 4, bg);
          c.letter(maskFor("small", ch), small, 0, 0, KEY_W, KEY_H, fg, bg);
        });
        canvas.blit(key, startX + i * (KEY_W + KEY_GAP), y);
      });
    });
  }

  return encodePng(canvas);
}

// ---------- Stats chart ----------

const BAR_H = 30;
const BAR_GAP = 6;
const BAR_MIN_W = 32;
const LABEL_W = 22;
const DIGIT_ADVANCE = 15;
const CHART_W = 400;

/** Draw a number with its right edge at `right`, vertically centred in a row. */
function drawNumber(canvas: Canvas, text: string, right: number, y: number, h: number, fg: RGB, bg: RGB): void {
  const small = GLYPHS.small.size;
  [...text].reverse().forEach((ch, i) => {
    const x = right - (i + 1) * DIGIT_ADVANCE;
    canvas.letter(maskFor("small", ch), small, x, y, DIGIT_ADVANCE, h, fg, bg);
  });
}

/**
 * The guess distribution: one bar per guess count (1 to 6), sized by how many
 * wins took that many guesses. `highlight` (1-6) colours one bar green, for
 * the player's most recent win.
 */
export function statsPicture(distribution: number[], highlight: number | null): Uint8Array {
  const rows = distribution.length;
  const width = CHART_W + 2 * PAD;
  const height = 2 * PAD + rows * BAR_H + (rows - 1) * BAR_GAP;
  const canvas = new Canvas(width, height);
  const most = Math.max(1, ...distribution);
  const barArea = CHART_W - LABEL_W - 8;

  distribution.forEach((count, i) => {
    const y = PAD + i * (BAR_H + BAR_GAP);
    drawNumber(canvas, String(i + 1), PAD + LABEL_W, y, BAR_H, COLORS.letter, COLORS.background);
    const label = String(count);
    const minW = Math.max(BAR_MIN_W, label.length * DIGIT_ADVANCE + 14);
    const w = Math.max(minW, Math.round((count / most) * barArea));
    const fill = highlight === i + 1 ? COLORS.correct : COLORS.absent;
    const x = PAD + LABEL_W + 8;
    canvas.roundRect(x, y, w, BAR_H, 3, fill);
    drawNumber(canvas, label, x + w - 7, y, BAR_H, COLORS.letter, fill);
  });
  return encodePng(canvas);
}

// ---------- PNG encoding (8-bit palette) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC_TABLE[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  const typeBytes = new TextEncoder().encode(type);
  out.set(typeBytes, 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32([typeBytes, data]));
  return out;
}

// A tiny zlib/deflate encoder, specialised for these pictures. Rows are stored
// as "difference from the row above" (PNG's Up filter), which turns repeated
// rows into runs of zeros, and runs of the same byte are then written as
// back-references using deflate's fixed codes. Much cheaper on CPU than general
// compression, which matters on Cloudflare's free plan.

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];

class BitWriter {
  private buf = new Uint8Array(1 << 16);
  private len = 0;
  private bits = 0;
  private count = 0;

  /** Write `n` bits of `value`, least significant first. */
  write(value: number, n: number): void {
    this.bits |= value << this.count;
    this.count += n;
    while (this.count >= 8) {
      this.byte(this.bits & 0xff);
      this.bits >>>= 8;
      this.count -= 8;
    }
  }

  byte(b: number): void {
    if (this.len === this.buf.length) {
      const bigger = new Uint8Array(this.buf.length * 2);
      bigger.set(this.buf);
      this.buf = bigger;
    }
    this.buf[this.len++] = b;
  }

  finish(): Uint8Array {
    if (this.count > 0) this.byte(this.bits & 0xff);
    this.bits = this.count = 0;
    return this.buf.subarray(0, this.len);
  }
}

// Fixed Huffman codes for symbols 0-287, pre-reversed for the bit writer.
const LIT_BITS = new Uint8Array(288);
const LIT_CODE = new Uint16Array(288);
for (let sym = 0; sym < 288; sym++) {
  const [code, n] = sym < 144 ? [0x30 + sym, 8] : sym < 256 ? [0x190 + sym - 144, 9] : sym < 280 ? [sym - 256, 7] : [0xc0 + sym - 280, 8];
  let rev = 0;
  for (let i = 0; i < n; i++) rev |= ((code >> i) & 1) << (n - 1 - i);
  LIT_BITS[sym] = n;
  LIT_CODE[sym] = rev;
}

function writeLiteral(w: BitWriter, sym: number): void {
  w.write(LIT_CODE[sym], LIT_BITS[sym]);
}

function writeRun(w: BitWriter, length: number): void {
  let i = LENGTH_BASE.length - 1;
  while (LENGTH_BASE[i] > length) i--;
  writeLiteral(w, 257 + i);
  if (LENGTH_EXTRA[i]) w.write(length - LENGTH_BASE[i], LENGTH_EXTRA[i]);
  w.write(0, 5); // distance code 0 = "repeat the previous byte"
}

function zlib(data: Uint8Array): Uint8Array {
  const w = new BitWriter();
  w.byte(0x78);
  w.byte(0x01); // zlib header: deflate, no dictionary
  w.write(1, 1); // final block
  w.write(1, 2); // fixed Huffman codes
  const n = data.length;
  let i = 0;
  while (i < n) {
    const b = data[i++];
    writeLiteral(w, b);
    let run = 0;
    while (i + run < n && data[i + run] === b && run < 258) run++;
    if (run >= 3) {
      writeRun(w, run);
      i += run;
    }
  }
  writeLiteral(w, 256); // end of block
  const body = w.finish();

  // Adler-32 checksum, taking the modulo only every 5552 bytes (the safe maximum).
  let a = 1;
  let b2 = 0;
  for (let k = 0; k < n; ) {
    const end = Math.min(n, k + 5552);
    for (; k < end; k++) {
      a += data[k];
      b2 += a;
    }
    a %= 65521;
    b2 %= 65521;
  }
  const out = new Uint8Array(body.length + 4);
  out.set(body);
  new DataView(out.buffer).setUint32(body.length, ((b2 << 16) | a) >>> 0);
  return out;
}

function encodePng(canvas: Canvas): Uint8Array {
  const { width, height, pixels } = canvas;

  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 3, 0, 0, 0], 8); // 8-bit, palette colour, default compression/filter/interlace

  const plte = new Uint8Array(PALETTE.length * 3);
  PALETTE.forEach(([r, g, b], i) => plte.set([r, g, b], i * 3));

  // Each row starts with a filter byte. 2 = "Up": store each pixel as the
  // difference from the one above, so repeated rows become all zeros.
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (width + 1);
    raw[o] = 2;
    const row = y * width;
    for (let x = 0; x < width; x++) raw[o + 1 + x] = (pixels[row + x] - (y ? pixels[row - width + x] : 0)) & 0xff;
  }

  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    chunk("IDAT", zlib(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    png.set(p, offset);
    offset += p.length;
  }
  return png;
}

// Warm up when the Worker starts. Cloudflare gives start-up its own, larger
// time budget, so doing the one-off work here (decoding letters, drawing every
// tile once, and letting the JavaScript engine optimise the hot loops) keeps
// each request's own CPU time small, even the first one after the bot wakes up.
function warmUp(): void {
  const all = (word: string) => ({ word, by: "", at: 0 });
  // Cover every letter in every state, the ghost row, and the keyboard.
  const words = ["abcde", "fghij", "klmno", "pqrst", "uvwxy", "zzzzz"];
  for (const answer of ["aaaaa", "edcba", "zzzzz"]) {
    for (let n = 0; n <= words.length; n++) boardPicture({ guesses: words.slice(0, n).map(all), answer });
  }
  statsPicture([0, 1, 12, 345, 6789, 0], 3);
}
warmUp();

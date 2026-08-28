/**
 * The home-screen icons (M1d-02), drawn here rather than downloaded.
 *
 * Run it with `node scripts/icons.mts`. It writes four PNGs and nothing else; re-running it on an
 * unchanged file produces byte-identical output, so a diff means somebody changed the mark.
 *
 * WHY A SCRIPT AND NOT A FILE. An icon fetched from a generator site is a value nobody in this
 * repo can account for: it carries whatever palette that site guessed at, and the day the mark
 * changes it has to be fetched again from a site that may have changed underneath it. Everything
 * below is a rectangle in a colour that is already a token in `src/app/globals.css`, so the icon
 * is the design system rather than a picture of it.
 *
 * WHY NO LETTERING. The wordmark is MISTER TOUR set in Barlow Condensed, and there is no font
 * rasteriser here — hand-plotting an approximation of those letterforms would be inventing a
 * second wordmark that looks like the first one from a distance. So the mark is a shape the
 * artboards already draw: `design/TourView.dc.html` gives every Day row a 4px spine coloured by
 * day type, blue for travel and orange for a show, and today's row gets a taller one. Three of
 * those rows, one of them a show, is the app's own picture of what it is for. Blue leads because
 * blue is structure; the single orange spine is the show, which is the one use of orange this
 * mark is entitled to (AGENTS.md limits orange to set time, van call and primary action).
 *
 * WHY TWO 512s. A maskable icon is cropped by the platform to whatever shape it likes — a circle
 * on most Android launchers — and only the middle 80% is guaranteed to survive. So the maskable
 * cut draws the same mark smaller, inside a box that fits within that circle, and the plain cut
 * uses the room it actually has. One file serving both purposes is either clipped or lost in its
 * own margin.
 *
 * No transparency anywhere: iOS composites a home-screen icon onto white, so a transparent
 * background would put dim grey bars on white paper rather than on the app's ground.
 */

import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/** Tokens from `src/app/globals.css`, and the only colours in the file. */
const GROUND = [0x10, 0x15, 0x19] as const;
const BLUE = [0x7f, 0xa3, 0xc0] as const;
const ORANGE = [0xf2, 0x6a, 0x1b] as const;
const INK = [0xe6, 0xe9, 0xe4] as const;
const DIM = [0x8f, 0xa0, 0xaa] as const;

type Rgb = readonly [number, number, number];

/**
 * The mark, in a 100 × 100 unit box: three Day rows, each a day-type spine and the line of text
 * beside it. The middle row is a show — taller spine, brighter text — and the two around it are
 * the ordinary days either side.
 *
 * Every number is a fraction of the box rather than a pixel, so the same description draws at 180
 * and at 512 without a second set of constants to keep in step.
 */
const ROW_HEIGHT = 24;
const ROWS = [
  { y: 8, spineHeight: 19, spine: BLUE, text: DIM, textWidth: 52 },
  { y: 38, spineHeight: 24, spine: ORANGE, text: INK, textWidth: 66 },
  { y: 68, spineHeight: 19, spine: BLUE, text: DIM, textWidth: 44 },
] as const;

const SPINE_X = 4;
const SPINE_WIDTH = 9;
const TEXT_X = 22;
const TEXT_HEIGHT = 10;

/** A canvas of opaque pixels, painted by axis-aligned rectangles only — so no antialiasing. */
class Canvas {
  readonly size: number;
  private readonly pixels: Uint8Array;

  constructor(size: number, background: Rgb) {
    this.size = size;
    this.pixels = new Uint8Array(size * size * 3);
    this.rect(0, 0, size, size, background);
  }

  rect(x: number, y: number, width: number, height: number, colour: Rgb) {
    const left = Math.round(x);
    const top = Math.round(y);
    const right = Math.min(this.size, Math.round(x + width));
    const bottom = Math.min(this.size, Math.round(y + height));

    for (let row = Math.max(0, top); row < bottom; row++) {
      for (let column = Math.max(0, left); column < right; column++) {
        const at = (row * this.size + column) * 3;
        this.pixels[at] = colour[0];
        this.pixels[at + 1] = colour[1];
        this.pixels[at + 2] = colour[2];
      }
    }
  }

  /** PNG scanlines: a filter byte per row (0, "none") followed by the row's RGB triples. */
  toPng(): Buffer {
    const stride = this.size * 3;
    const raw = Buffer.alloc((stride + 1) * this.size);
    for (let row = 0; row < this.size; row++) {
      raw[row * (stride + 1)] = 0;
      Buffer.from(this.pixels.buffer, row * stride, stride).copy(raw, row * (stride + 1) + 1);
    }

    const header = Buffer.alloc(13);
    header.writeUInt32BE(this.size, 0);
    header.writeUInt32BE(this.size, 4);
    header[8] = 8; // bit depth
    header[9] = 2; // colour type 2 — truecolour, no alpha
    // 10, 11, 12 stay zero: deflate, adaptive filtering, no interlacing.

    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      // Level 9 rather than the default, because these are a handful of flat colours and the
      // result is checked in — the smaller file is the one that travels to a phone.
      chunk("IDAT", deflateSync(raw, { level: 9 })),
      chunk("IEND", Buffer.alloc(0)),
    ]);
  }
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Draw the mark into `size` pixels, with the content box occupying `inset`% of each edge as
 * margin. 11% is the plain cut, which wants the room; 22% is the maskable cut, whose 56%-wide
 * content box has a diagonal of 79% and so fits inside the 80% circle a launcher may crop to.
 */
function icon(size: number, insetPercent: number): Buffer {
  const canvas = new Canvas(size, GROUND);
  const margin = (size * insetPercent) / 100;
  const unit = (size - margin * 2) / 100;
  const at = (value: number) => margin + value * unit;

  for (const row of ROWS) {
    canvas.rect(
      at(SPINE_X),
      at(row.y + (ROW_HEIGHT - row.spineHeight) / 2),
      SPINE_WIDTH * unit,
      row.spineHeight * unit,
      row.spine,
    );
    canvas.rect(
      at(TEXT_X),
      at(row.y + (ROW_HEIGHT - TEXT_HEIGHT) / 2),
      row.textWidth * unit,
      TEXT_HEIGHT * unit,
      row.text,
    );
  }

  return canvas.toPng();
}

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const written = [
  ["public/icon-192.png", icon(192, 11)],
  ["public/icon-512.png", icon(512, 11)],
  ["public/icon-maskable-512.png", icon(512, 22)],
  // Next.js serves `src/app/apple-icon.png` at `/apple-icon.png` and writes the `<link rel=
  // "apple-touch-icon">` for it, which is the tag iOS reads when somebody adds the app to their
  // home screen. 180px is the size an iPhone asks for.
  //
  // **The extension is load-bearing and this line said `/apple-icon` until M2-28 item 6**, which is
  // the local docs' spelling (`app-icons.md` shows `href="/apple-icon?<generated>"`) and is not what
  // this Next does. It matters because `src/proxy.ts` excludes root files *by extension*, so the two
  // spellings are a served icon and a redirected one. Measured against a production build, signed
  // out: `/apple-icon` answers `307` to `/auth/sign-in`, `/apple-icon.png` answers `200 image/png`.
  // Nothing was broken by the wrong sentence — the emitted `<link>` has always carried the
  // extension — but a reader who believed it would go looking for a bug in the matcher.
  ["src/app/apple-icon.png", icon(180, 11)],
] as const;

for (const [path, png] of written) {
  writeFileSync(join(root, path), png);
  console.log(`wrote ${path} (${png.length} bytes)`);
}

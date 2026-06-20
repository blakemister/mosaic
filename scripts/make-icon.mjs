/**
 * Generates `build/icon.ico` from Mosaic's 2x2 tile brand glyph — the same mark
 * the shell wordmark draws (src/renderer/shell/TitleBar.tsx): an accent tile
 * top-left, a textDim tile bottom-right, two faint tiles on the diagonal, on the
 * canvas-void background. So the installer, taskbar, and window icon all read as
 * the same app.
 *
 * Dependency-free: encodes PNG-compressed entries (modern ICO) using only Node's
 * built-in zlib, then wraps them in an ICO container. Run: `npm run icon`.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, '..', 'build', 'icon.ico');

// Palette — alpha tiles pre-composited over the void so each tile is opaque.
// Mirrors src/renderer/styles/theme.ts: bg #0b0d12, accent #3b82f6,
// faint = white @ .22 over bg, dim = #e6e9ef (textDim) @ .55 over bg.
const BG = [11, 13, 18];
const ACCENT = [59, 130, 246];
const FAINT = [65, 66, 70];
const DIM = [131, 134, 140];
const TILES = [ACCENT, FAINT, FAINT, DIM]; // TL, TR, BL, BR

const SS = 4; // supersample factor for anti-aliased edges
const SIZES = [16, 32, 48, 64, 128, 256];

/** Point-in-rounded-rect: distance from the inner (shrunk-by-r) rect <= r. */
const insideRR = (px, py, x, y, w, h, r) => {
  const cx = Math.min(Math.max(px, x + r), x + w - r);
  const cy = Math.min(Math.max(py, y + r), y + h - r);
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
};

/** Render one icon size to an 8-bit RGBA buffer, anti-aliased via supersampling. */
const renderRGBA = (size) => {
  const S = size * SS;
  const big = Buffer.alloc(S * S * 4); // transparent by default
  const appR = 0.2 * S; // rounded app-tile corner
  const grid = 0.56 * S; // the 2x2 glyph occupies the middle 56%
  const g0 = (S - grid) / 2;
  const gap = grid * 0.09;
  const tile = (grid - gap) / 2;
  const tileR = tile * 0.18;
  const cells = [
    [g0, g0],
    [g0 + tile + gap, g0],
    [g0, g0 + tile + gap],
    [g0 + tile + gap, g0 + tile + gap],
  ];

  for (let yy = 0; yy < S; yy++) {
    for (let xx = 0; xx < S; xx++) {
      const px = xx + 0.5;
      const py = yy + 0.5;
      let rgb = null;
      if (insideRR(px, py, 0, 0, S, S, appR)) rgb = BG;
      for (let i = 0; i < 4; i++) {
        const [tx, ty] = cells[i];
        if (insideRR(px, py, tx, ty, tile, tile, tileR)) {
          rgb = TILES[i];
          break;
        }
      }
      if (rgb) {
        const o = (yy * S + xx) * 4;
        big[o] = rgb[0];
        big[o + 1] = rgb[1];
        big[o + 2] = rgb[2];
        big[o + 3] = 255;
      }
    }
  }

  // Box-downsample SSxSS → size, premultiplying so edges blend toward the real color.
  const out = Buffer.alloc(size * size * 4);
  const n = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const o = (((y * SS + sy) * S) + (x * SS + sx)) * 4;
          const aa = big[o + 3];
          r += big[o] * aa;
          g += big[o + 1] * aa;
          b += big[o + 2] * aa;
          a += aa;
        }
      }
      const o = (y * size + x) * 4;
      out[o + 3] = Math.round(a / n);
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
    }
  }
  return out;
};

// ---- minimal PNG encoder (color type 6, RGBA) ----
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
};
const encodePNG = (rgba, size) => {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: none
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
};

// ---- ICO container (PNG-compressed entries) ----
const pngs = SIZES.map((s) => ({ s, data: encodePNG(renderRGBA(s), s) }));
const header = Buffer.alloc(6);
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(pngs.length, 4);
const entries = Buffer.alloc(16 * pngs.length);
let offset = header.length + entries.length;
pngs.forEach((p, i) => {
  const e = i * 16;
  entries[e] = p.s >= 256 ? 0 : p.s; // width  (0 means 256)
  entries[e + 1] = p.s >= 256 ? 0 : p.s; // height
  entries.writeUInt16LE(1, e + 4); // color planes
  entries.writeUInt16LE(32, e + 6); // bits per pixel
  entries.writeUInt32LE(p.data.length, e + 8);
  entries.writeUInt32LE(offset, e + 12);
  offset += p.data.length;
});
const ico = Buffer.concat([header, entries, ...pngs.map((p) => p.data)]);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, ico);
console.log(`wrote ${outPath} — ${ico.length} bytes, sizes ${SIZES.join('/')}`);

'use strict';
// Draws the app and tray icons from the pet's own sprite (the pixel rows and colours in src/pet.html),
// with a plain-JS PNG and ICO writer, so the build needs no image tools.
//   gen/icons/icon.png   256×256
//   gen/icons/icon.ico   16, 24, 32, 48, 64, 128 (bitmaps) and 256 (PNG)
//   gen/icons/tray.png, tray@2x.png   16 and 32, for the tray outside Windows
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const out = path.join(__dirname, '..', 'gen', 'icons');
fs.mkdirSync(out, { recursive: true });

// ---- the sprite (from pet.html) ----
const PAL = {
  k: '#5b5478', w: '#17142a', f: '#2a2544', e: '#fbf7ff', a: '#ffc6e6', p: '#ff6fae', l: '#ff9cc8',
  P: '#ffb3dc', L: '#d4c2ff', Y: '#fff3a6', G: '#a9efc4',
};
const BODY = [
  '.....kkkkkk.....', '...kkwwwwwwkk...', '..kwwwwwwwwwwk..', '..kwwwwwwwwwwk..', '.kwwwwwwwwwwwwk.', '.kwwwwwwwwwwwwk.',
  '.kwwwwwwwwwwwwk.', '.kwwwwwwwwwwwwk.', '.kwwwwwwwwwwwwk.', '..kwwwwwwwwwwk..', '...kkwwwwwwkk...', '.....kkkkkk.....',
];  // rows 2-13
const FOOT = ['kffk', '.kk.'];
const mirror = (pts) => pts.map(([y, x, c]) => [y, 15 - x, c]);
const both = (left) => left.concat(mirror(left));
const ANT_UP = [[0, 8, 'k'], [0, 9, 'a'], [0, 10, 'k'], [1, 9, 'k']];
const FLOWER = [[-3, 9, 'P'], [-2, 8, 'P'], [-2, 10, 'P'], [-1, 7, 'L'], [-1, 8, 'P'], [-1, 9, 'Y'], [-1, 10, 'P'], [-1, 11, 'L'],
  [0, 8, 'P'], [0, 10, 'P'], [0, 9, 'G'], [1, 9, 'G'], [1, 10, 'G']];
const EYES_HAPPY = both([[7, 4, 'e'], [6, 5, 'e'], [7, 6, 'e']]);
const EYES_OPEN = both([[6, 5, 'e'], [7, 5, 'e']]);
const MOUTH_W = [[9, 6, 'e'], [10, 7, 'e'], [10, 8, 'e'], [9, 9, 'e']];
const BLUSH = both([[8, 3, 'p'], [8, 4, 'p'], [9, 3, 'l'], [9, 4, 'l']]);
const ARMS = both([[8, 0, 'k'], [9, 0, 'k'], [8, 1, 'w'], [9, 1, 'w']]);

/** The sprite as a map of "row,col" → colour letter, in draw order (later wins), as pet.html paints it. */
function sprite({ flower, arms, happy }) {
  const px = new Map();
  const put = (pts) => { for (const [y, x, c] of pts) px.set(`${y},${x}`, c); };
  const rows = (list, y0, dx) => list.forEach((row, i) => { for (let x = 0; x < row.length; x++) if (row[x] !== '.') px.set(`${y0 + i},${x + dx}`, row[x]); });
  rows(FOOT, 14, 4);
  rows(FOOT, 14, 8);
  rows(BODY, 2, 0);
  put(flower ? FLOWER : ANT_UP);
  if (arms) put(ARMS);
  if (happy) put(BLUSH);
  put(happy ? EYES_HAPPY : EYES_OPEN);
  if (happy) put(MOUTH_W);
  return px;
}

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** Renders onto an RGBA canvas of size n: whole-pixel scale, centred, with an LCD gap and a soft light halo. */
function render(n, opts) {
  const px = sprite(opts);
  const keys = [...px.keys()].map((k) => k.split(',').map(Number));
  const minY = Math.min(...keys.map((k) => k[0])), maxY = Math.max(...keys.map((k) => k[0]));
  const minX = Math.min(...keys.map((k) => k[1])), maxX = Math.max(...keys.map((k) => k[1]));
  const rowsN = maxY - minY + 1, colsN = maxX - minX + 1;
  const pad = n >= 48 ? Math.round(n * 0.06) : 0;
  const s = Math.max(1, Math.floor((n - 2 * pad) / Math.max(rowsN, colsN)));
  const ox = Math.floor((n - colsN * s) / 2), oy = Math.floor((n - rowsN * s) / 2);
  const gap = s >= 8 ? 1 : 0;
  const rgba = new Uint8ClampedArray(n * n * 4);
  const blend = (x, y, [r, g, b], a) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    const i = (y * n + x) * 4, da = rgba[i + 3] / 255, oa = a + da * (1 - a);
    if (oa <= 0) return;
    rgba[i] = (r * a + rgba[i] * da * (1 - a)) / oa;
    rgba[i + 1] = (g * a + rgba[i + 1] * da * (1 - a)) / oa;
    rgba[i + 2] = (b * a + rgba[i + 2] * da * (1 - a)) / oa;
    rgba[i + 3] = oa * 255;
  };
  // the halo: a light lavender glow round the outline, so the dark body reads on a dark taskbar too
  const halo = hex('#e3d6ff'), reach = Math.max(1, Math.round(s * 0.5));
  const filled = new Set();
  for (const [y, x] of keys) for (let v = 0; v < s; v++) for (let u = 0; u < s; u++) filled.add(`${ox + (x - minX) * s + u},${oy + (y - minY) * s + v}`);
  for (const k of filled) {
    const [x, y] = k.split(',').map(Number);
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      if (!dx && !dy) continue;
      const d = Math.hypot(dx, dy);
      if (d > reach + 0.01 || filled.has(`${x + dx},${y + dy}`)) continue;
      blend(x + dx, y + dy, halo, 0.55 * (1 - (d - 1) / (reach + 0.5)));
    }
  }
  for (const [y, x] of keys) {
    const c = hex(PAL[px.get(`${y},${x}`)]);
    const x0 = ox + (x - minX) * s, y0 = oy + (y - minY) * s;
    for (let v = 0; v < s; v++) for (let u = 0; u < s; u++) {
      const edge = gap && (u === s - 1 || v === s - 1);
      blend(x0 + u, y0 + v, edge ? c.map((ch) => ch * 0.6) : c, 1);
    }
  }
  return rgba;
}

// ---- PNG ----
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(n, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(n * (n * 4 + 1));
  for (let y = 0; y < n; y++) {
    raw[y * (n * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * n * 4, n * 4).copy(raw, y * (n * 4 + 1) + 1);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- ICO: 32-bit bitmaps for the small sizes (what every Windows tool reads), PNG for 256 ----
function bmpEntry(n, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); header.writeInt32LE(n, 4); header.writeInt32LE(n * 2, 8);
  header.writeUInt16LE(1, 12); header.writeUInt16LE(32, 14); header.writeUInt32LE(0, 16);
  const pixels = Buffer.alloc(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const s = ((n - 1 - y) * n + x) * 4, d = (y * n + x) * 4;  // bottom-up, BGRA
    pixels[d] = rgba[s + 2]; pixels[d + 1] = rgba[s + 1]; pixels[d + 2] = rgba[s]; pixels[d + 3] = rgba[s + 3];
  }
  const maskRow = Math.ceil(n / 32) * 4;
  const mask = Buffer.alloc(maskRow * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (rgba[((n - 1 - y) * n + x) * 4 + 3] === 0) mask[y * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return Buffer.concat([header, pixels, mask]);
}
function ico(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(({ n, data }, i) => {
    const o = 6 + 16 * i;
    head[o] = n >= 256 ? 0 : n; head[o + 1] = n >= 256 ? 0 : n; head[o + 2] = 0; head[o + 3] = 0;
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(data.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...entries.map((e) => e.data)]);
}

const big = { flower: true, arms: true, happy: true };
const small = { flower: false, arms: false, happy: true };
const art = (n) => render(n, n >= 128 ? big : small);

fs.writeFileSync(path.join(out, 'icon.png'), png(256, art(256)));
fs.writeFileSync(path.join(out, 'icon.ico'), ico([
  ...[16, 24, 32, 48, 64, 128].map((n) => ({ n, data: bmpEntry(n, art(n)) })),
  { n: 256, data: png(256, art(256)) },
]));
fs.writeFileSync(path.join(out, 'tray.png'), png(16, art(16)));
fs.writeFileSync(path.join(out, 'tray@2x.png'), png(32, art(32)));
console.log('icons: gen/icons/icon.png, icon.ico, tray.png, tray@2x.png');

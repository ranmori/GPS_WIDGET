/**
 * Generate the phone home-screen icon: a 256x256 PNG, the widget's gradient
 * with a tick on it. Written by hand with zlib rather than pulling in an image
 * library for one file. Run with: node scripts/make-icon.mjs
 */
import zlib from 'zlib';
import fs from 'fs';
import path from 'path';

const SIZE = 256;
const FROM = [0xc2, 0x41, 0x0c];
const TO = [0xf0, 0x88, 0x3a];
const RADIUS = 56;

const mix = (t) => FROM.map((c, i) => Math.round(c + (TO[i] - c) * t));

/** Distance from the rounded-square's edge, negative inside. */
function outside(x, y) {
  const dx = Math.max(RADIUS - x, x - (SIZE - 1 - RADIUS), 0);
  const dy = Math.max(RADIUS - y, y - (SIZE - 1 - RADIUS), 0);
  return Math.hypot(dx, dy) - RADIUS;
}

/** Distance from the tick's stroke, for a smooth edge. */
function tickDistance(x, y) {
  const points = [
    [74, 132],
    [112, 170],
    [182, 92]
  ];
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const vx = x2 - x1;
    const vy = y2 - y1;
    const t = Math.max(0, Math.min(1, ((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy)));
    best = Math.min(best, Math.hypot(x - (x1 + t * vx), y - (y1 + t * vy)));
  }
  return best;
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
let at = 0;
for (let y = 0; y < SIZE; y++) {
  raw[at++] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    const edge = outside(x, y);
    // One pixel of feather on both the card edge and the tick: no jaggies.
    const alpha = Math.round(255 * Math.max(0, Math.min(1, 0.5 - edge)));
    const [r, g, b] = mix((x + y) / (2 * (SIZE - 1)));
    const ink = Math.max(0, Math.min(1, 13 - tickDistance(x, y)));
    raw[at++] = Math.round(r + (255 - r) * ink);
    raw[at++] = Math.round(g + (255 - g) * ink);
    raw[at++] = Math.round(b + (255 - b) * ink);
    raw[at++] = alpha;
  }
}

const chunk = (type, body) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const payload = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32 ? zlib.crc32(payload) >>> 0 : crc32(payload));
  return Buffer.concat([length, payload, crc]);
};

/** Fallback for a Node without zlib.crc32. */
function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // 8 bits per channel
ihdr[9] = 6; // RGBA

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

const out = path.join('src', 'mobile', 'public', 'icon.png');
fs.writeFileSync(out, png);
console.log(`${out} — ${png.length} bytes`);

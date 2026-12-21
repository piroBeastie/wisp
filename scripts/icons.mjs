// Draws the PNG app icons (Android/iPhone need PNG) without any image library.
// Mark: an open orbit with a signal dot in its gap — the same shape as public/icon.svg.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// Geometry in a 64×64 box (matches icon.svg).
const C = 32, R = 14, HALF = 3; // ring centre, radius, half stroke
const GAP = [-80, -10]; // degrees (y down), where the ring is open
const pt = (deg) => [C + R * Math.cos((deg * Math.PI) / 180), C + R * Math.sin((deg * Math.PI) / 180)];
const CAPS = [pt(GAP[0]), pt(GAP[1])];
const DOT = [41.9, 22.1, 3.6];

function colourAt(x, y) {
  const dx = x - C, dy = y - C;
  const a = (Math.atan2(dy, dx) * 180) / Math.PI;
  const onRing = Math.abs(Math.hypot(dx, dy) - R) <= HALF && !(a > GAP[0] && a < GAP[1]);
  const onCap = CAPS.some(([cx, cy]) => Math.hypot(x - cx, y - cy) <= HALF);
  if (Math.hypot(x - DOT[0], y - DOT[1]) <= DOT[2]) return [0xd4, 0xff, 0x3f];
  if (onRing || onCap) return [0xf4, 0xf2, 0xee];
  return null;
}

function icon(size) {
  const bg = [0x0a, 0x0a, 0x0a], SS = 4;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 3 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 64, y = ((py + (sy + 0.5) / SS) / size) * 64;
          const c = colourAt(x, y) || bg;
          for (let i = 0; i < 3; i++) acc[i] += c[i];
        }
      const o = py * (size * 3 + 1) + 1 + px * 3;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(acc[i] / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const s of [192, 512]) writeFileSync(new URL(`../public/icon-${s}.png`, import.meta.url), icon(s));
console.log("icons written");

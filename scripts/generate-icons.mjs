import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { resolve } from 'node:path';

const OUT_DIR = resolve(process.cwd(), 'public/icons');
mkdirSync(OUT_DIR, { recursive: true });

// Minimal pure-Node PNG encoder using zlib.deflateSync so no native image libs are required.
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function insideRoundedRect(x, y, size, radius) {
  const qx = Math.max(Math.abs(x - (size - 1) / 2) - ((size - 1) / 2 - radius), 0);
  const qy = Math.max(Math.abs(y - (size - 1) / 2) - ((size - 1) / 2 - radius), 0);
  return qx * qx + qy * qy <= radius * radius;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const radius = size * 0.24;
  // Paper plane vertices in normalized [0..1] coords
  const tip = [0.78, 0.23];
  const left = [0.18, 0.49];
  const bottom = [0.53, 0.80];
  const fold = [0.46, 0.56];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      if (!insideRoundedRect(x, y, size, radius)) {
        buf[idx + 3] = 0;
        continue;
      }

      // Indigo -> royal blue diagonal gradient background
      const t = (x + y) / (2 * (size - 1));
      let r = Math.round(79 + (37 - 79) * t);
      let g = Math.round(70 + (99 - 70) * t);
      let b = Math.round(229 + (235 - 229) * t);

      // Supersample 2x2 for smooth edges
      let planeHit = 0;
      let foldHit = 0;
      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          const u = (x + ox) / size;
          const v = (y + oy) / size;
          const upper = pointInTriangle(u, v, tip[0], tip[1], left[0], left[1], fold[0], fold[1]);
          const lower = pointInTriangle(u, v, tip[0], tip[1], fold[0], fold[1], bottom[0], bottom[1]);
          const crease = distToSegment(u, v, tip[0], tip[1], fold[0], fold[1]) < 0.028;
          if (upper || lower) {
            planeHit += 1;
            if (lower && !crease) foldHit += 1;
          }
        }
      }
      if (planeHit > 0) {
        const alpha = planeHit / 4;
        const isLower = foldHit / planeHit > 0.5;
        const pr = isLower ? 219 : 255;
        const pg = isLower ? 234 : 255;
        const pb = isLower ? 254 : 255;
        r = Math.round(r * (1 - alpha) + pr * alpha);
        g = Math.round(g * (1 - alpha) + pg * alpha);
        b = Math.round(b * (1 - alpha) + pb * alpha);
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return encodePNG(size, size, buf);
}

for (const size of [16, 48, 128]) {
  writeFileSync(resolve(OUT_DIR, `icon${size}.png`), renderIcon(size));
}
console.log('Generated ApplyPilot icons (16, 48, 128) in public/icons');

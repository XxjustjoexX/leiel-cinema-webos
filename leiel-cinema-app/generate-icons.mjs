import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function writePng(file, size, paint) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = paint(x, y, size);
      const i = row + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
  fs.writeFileSync(file, png);
}

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function paintIcon(x, y, size) {
  const nx = x / (size - 1);
  const ny = y / (size - 1);
  const cx = 0.5;
  const cy = 0.5;
  const dx = nx - cx;
  const dy = ny - cy;
  const dist = Math.sqrt(dx * dx + dy * dy);

  let r = lerp(18, 28, ny);
  let g = lerp(20, 24, ny);
  let b = lerp(24, 22, nx);

  const ring = Math.abs(dist - 0.42);
  if (ring < 0.035) {
    r = 212; g = 168; b = 74;
  }
  if (dist < 0.34) {
    r = lerp(16, 22, ny);
    g = lerp(48, 78, 1 - dist);
    b = lerp(42, 58, nx);
  }

  const px = nx - 0.46;
  const py = ny - 0.50;
  const inPlay = px > -0.08 && px < 0.16 && Math.abs(py) < (0.16 - px) * 0.95;
  if (inPlay) {
    r = 232; g = 190; b = 96;
  }

  const hole = (hx, hy) => {
    const ddx = nx - hx;
    const ddy = ny - hy;
    return ddx * ddx + ddy * ddy < 0.012 * 0.012;
  };
  if (hole(0.22, 0.22) || hole(0.78, 0.22) || hole(0.22, 0.78) || hole(0.78, 0.78)) {
    r = 212; g = 168; b = 74;
  }

  return [r, g, b, 255];
}

writePng(path.join(__dirname, "icon.png"), 80, paintIcon);
writePng(path.join(__dirname, "largeIcon.png"), 130, paintIcon);
console.log("Wrote icon.png (80x80) and largeIcon.png (130x130)");

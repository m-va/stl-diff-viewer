// 拡張機能のアイコン（128x128 PNG）を生成する: node scripts/make-icon.mjs
// 外部ライブラリを使わず、多角形を塗って PNG に書き出す
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const S = 128;
const SS = 4; // アンチエイリアス用のサブサンプル数（1 辺あたり）
const img = new Float32Array(S * S * 4); // RGBA 0..1

function inPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/** 形を塗る。test(x, y) が true の部分を color(RGBA) で重ねる */
function fill(test, [r, g, b, a]) {
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      let cover = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) if (test(px + (sx + 0.5) / SS, py + (sy + 0.5) / SS)) cover++;
      if (!cover) continue;
      const al = (a * cover) / (SS * SS);
      const o = (py * S + px) * 4;
      const da = img[o + 3];
      const outA = al + da * (1 - al);
      for (let k = 0; k < 3; k++) img[o + k] = ([r, g, b][k] * al + img[o + k] * da * (1 - al)) / (outA || 1);
      img[o + 3] = outA;
    }
  }
}

// 等角投影の直方体（x, y, z は格子座標）
const U = 7;
const proj = ([x, y, z]) => [64 + (x - y) * U * 0.866, 74 + (x + y) * U * 0.5 - z * U];
function box([x, y, z], [w, d, h], top, left, right, alpha = 1) {
  const P = (dx, dy, dz) => proj([x + dx, y + dy, z + dz]);
  fill((px, py) => inPoly(px, py, [P(0, d, 0), P(w, d, 0), P(w, d, h), P(0, d, h)]), [...left, alpha]);
  fill((px, py) => inPoly(px, py, [P(w, 0, 0), P(w, d, 0), P(w, d, h), P(w, 0, h)]), [...right, alpha]);
  fill((px, py) => inPoly(px, py, [P(0, 0, h), P(w, 0, h), P(w, d, h), P(0, d, h)]), [...top, alpha]);
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

// 背景
fill((x, y) => inRoundRect(x, y, 4, 4, 124, 124, 22), [...hex('#1f2430'), 1]);
// 土台（変更なし: グレー）
box([-5, -5, 0], [10, 10, 2], hex('#b8bcc4'), hex('#7d828c'), hex('#5c616b'));
// 削除（赤、半透明）
box([-4, -1, 2], [3, 3, 4], hex('#ff6b6b'), hex('#d63c3c'), hex('#a82a2a'), 0.85);
// 追加（緑）
box([1, -2, 2], [3, 3, 5], hex('#5ee07a'), hex('#25b04a'), hex('#1a8a39'));

// PNG 書き出し
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) {
  raw[y * (S * 4 + 1)] = 0;
  for (let x = 0; x < S * 4; x++) raw[y * (S * 4 + 1) + 1 + x] = Math.round(Math.min(1, Math.max(0, img[y * S * 4 + x])) * 255);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'images', 'icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('wrote', out);

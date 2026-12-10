// 動作確認用の STL（バイナリ）を作る: node test/make-test-stl.mjs <出力フォルダ>
import fs from 'fs';
import path from 'path';

function box([x, y, z], [w, d, h]) {
  const v = (i, j, k) => [x + i * w, y + j * d, z + k * h];
  const quads = [
    [v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0)], // 底
    [v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)], // 上
    [v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)],
    [v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)],
    [v(1, 1, 0), v(0, 1, 0), v(0, 1, 1), v(1, 1, 1)],
    [v(0, 1, 0), v(0, 0, 0), v(0, 0, 1), v(0, 1, 1)],
  ];
  return quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]);
}

function writeStl(file, tris) {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('test stl', 0);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    const o = 84 + i * 50;
    t.flat().forEach((val, j) => buf.writeFloatLE(val, o + 12 + j * 4));
  });
  fs.writeFileSync(file, buf);
}

const out = process.argv[2] ?? '.';
fs.mkdirSync(out, { recursive: true });
const base = box([0, 0, 0], [40, 30, 10]);
// v1: 基板 + ボス
writeStl(path.join(out, 'v1.stl'), [...base, ...box([5, 5, 10], [6, 6, 8])]);
// v2: ボスを移動、ブロックを追加
writeStl(path.join(out, 'v2.stl'), [...base, ...box([12, 5, 10], [6, 6, 8]), ...box([28, 18, 10], [8, 8, 5])]);
console.log('wrote', out);

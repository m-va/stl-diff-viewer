// STL 同士の差分計算（DOM 非依存）
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export type DiffMode = 'triangle' | 'distance';

export interface DiffResult {
  common: THREE.BufferGeometry; // 変更なし（新しい側の三角形）
  added: THREE.BufferGeometry; // 新しい側にだけある／動いた三角形
  removed: THREE.BufferGeometry; // 古い側にだけある三角形
  addedCount: number;
  removedCount: number;
  commonCount: number;
  maxAddedDist: number; // distance モードのみ
  maxRemovedDist: number;
  colorScale: number; // distance モードで色が最大になる距離
}

const GRAY = new THREE.Color(0.62, 0.62, 0.62);
const GREEN = new THREE.Color(0.1, 0.8, 0.25);
const RED = new THREE.Color(0.9, 0.15, 0.15);

function positions(g: THREE.BufferGeometry): Float32Array {
  const a = g.getAttribute('position');
  return a ? (a.array as Float32Array) : new Float32Array(0);
}

/** 三角形インデックスの部分集合から非インデックスのジオメトリを作る */
function subset(src: Float32Array, tris: number[], colors?: Float32Array): THREE.BufferGeometry {
  const pos = new Float32Array(tris.length * 9);
  const col = colors ? new Float32Array(tris.length * 9) : undefined;
  for (let i = 0; i < tris.length; i++) {
    pos.set(src.subarray(tris[i] * 9, tris[i] * 9 + 9), i * 9);
    if (col && colors) col.set(colors.subarray(tris[i] * 9, tris[i] * 9 + 9), i * 9);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals(); // 非インデックスなので面法線（フラット）になる
  return g;
}

// ---- 三角形一致モード ----

function triKey(p: Float32Array, t: number, q: number): string {
  const v: string[] = [];
  for (let k = 0; k < 3; k++) {
    const o = t * 9 + k * 3;
    v.push(`${Math.round(p[o] / q)},${Math.round(p[o + 1] / q)},${Math.round(p[o + 2] / q)}`);
  }
  v.sort(); // 頂点の順序・向きに依存しない
  return v.join('|');
}

function diffByTriangle(oldG: THREE.BufferGeometry, newG: THREE.BufferGeometry, tol: number): DiffResult {
  const po = positions(oldG);
  const pn = positions(newG);
  const q = tol > 0 ? tol : 1e-6;
  const oldMap = new Map<string, number[]>();
  const nOld = po.length / 9;
  const nNew = pn.length / 9;
  for (let t = 0; t < nOld; t++) {
    const k = triKey(po, t, q);
    const list = oldMap.get(k);
    if (list) list.push(t);
    else oldMap.set(k, [t]);
  }
  const common: number[] = [];
  const added: number[] = [];
  for (let t = 0; t < nNew; t++) {
    const list = oldMap.get(triKey(pn, t, q));
    if (list && list.length > 0) {
      list.pop();
      common.push(t);
    } else {
      added.push(t);
    }
  }
  const removed: number[] = [];
  for (const list of oldMap.values()) removed.push(...list);
  return {
    common: subset(pn, common),
    added: subset(pn, added),
    removed: subset(po, removed),
    addedCount: added.length,
    removedCount: removed.length,
    commonCount: common.length,
    maxAddedDist: 0,
    maxRemovedDist: 0,
    colorScale: 0,
  };
}

// ---- 距離モード ----

/** 座標（float32 のビット列）が完全に一致する頂点を探すためのハッシュ表 */
class VertexTable {
  private readonly table: Int32Array;
  private readonly mask: number;
  private readonly bits: Uint32Array;

  constructor(pos: Float32Array) {
    this.bits = new Uint32Array(pos.buffer, pos.byteOffset, pos.length);
    const n = pos.length / 3;
    let size = 16;
    while (size < n * 2) size <<= 1;
    this.table = new Int32Array(size).fill(-1);
    this.mask = size - 1;
    for (let i = 0; i < n; i++) if (this.find(this.bits, i) < 0) this.insert(i);
  }

  private static hash(b: Uint32Array, i: number): number {
    let h = Math.imul(b[i * 3], 0x9e3779b1) ^ Math.imul(b[i * 3 + 1], 0x85ebca77) ^ Math.imul(b[i * 3 + 2], 0xc2b2ae3d);
    h ^= h >>> 15;
    return h >>> 0;
  }

  private insert(i: number) {
    let s = VertexTable.hash(this.bits, i) & this.mask;
    while (this.table[s] >= 0) s = (s + 1) & this.mask;
    this.table[s] = i;
  }

  /** 別の配列 q の i 番目の頂点と同じ座標の頂点番号（なければ -1） */
  find(q: Uint32Array, i: number): number {
    const b = this.bits;
    let s = VertexTable.hash(q, i) & this.mask;
    for (;;) {
      const j = this.table[s];
      if (j < 0) return -1;
      if (b[j * 3] === q[i * 3] && b[j * 3 + 1] === q[i * 3 + 1] && b[j * 3 + 2] === q[i * 3 + 2]) return j;
      s = (s + 1) & this.mask;
    }
  }
}

/** src の各頂点から target メッシュ表面までの最短距離 */
function vertexDistances(src: Float32Array, target: THREE.BufferGeometry | null, tol: number): Float32Array {
  const n = src.length / 3;
  const out = new Float32Array(n);
  if (!target || positions(target).length === 0) {
    out.fill(Infinity);
    return out;
  }
  const srcBits = new Uint32Array(src.buffer, src.byteOffset, src.length);
  // 相手側に全く同じ座標の頂点があれば距離 0（変更なしの部分の大半はこれで済む）
  const targetVerts = new VertexTable(positions(target));
  // 非インデックスなので同じ頂点が何度も出てくる。代表の頂点で 1 回だけ計算する
  const srcVerts = new VertexTable(src);
  let bvh: MeshBVH | undefined;
  const p = new THREE.Vector3();
  const hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  for (let i = 0; i < n; i++) {
    const rep = srcVerts.find(srcBits, i);
    if (rep < i) {
      out[i] = out[rep];
      continue;
    }
    if (targetVerts.find(srcBits, i) >= 0) {
      out[i] = 0;
      continue;
    }
    bvh ??= new MeshBVH(target);
    p.set(src[i * 3], src[i * 3 + 1], src[i * 3 + 2]);
    // 許容差の半分以内に面が見つかった時点で探索を打ち切る
    const r = bvh.closestPointToPoint(p, hit as never, tol * 0.5);
    out[i] = r ? r.distance : Infinity;
  }
  return out;
}

function colorize(dist: Float32Array, tol: number, scale: number, to: THREE.Color): Float32Array {
  const col = new Float32Array(dist.length * 3);
  const c = new THREE.Color();
  for (let i = 0; i < dist.length; i++) {
    const d = dist[i];
    let t = 0;
    if (d > tol) t = scale > tol ? Math.min(1, 0.35 + 0.65 * ((d - tol) / (scale - tol))) : 1;
    c.copy(GRAY).lerp(to, t);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  return col;
}

function finiteMax(a: Float32Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && a[i] > m) m = a[i];
  return m;
}

function diffByDistance(oldG: THREE.BufferGeometry, newG: THREE.BufferGeometry, tol: number): DiffResult {
  const po = positions(oldG);
  const pn = positions(newG);
  const dNew = vertexDistances(pn, po.length ? oldG : null, tol);
  const dOld = vertexDistances(po, pn.length ? newG : null, tol);
  const maxAdded = finiteMax(dNew);
  const maxRemoved = finiteMax(dOld);
  const scale = Math.max(maxAdded, maxRemoved, tol * 2);
  const colNew = colorize(dNew, tol, scale, GREEN);
  const colOld = colorize(dOld, tol, scale, RED);

  const common: number[] = [];
  const added: number[] = [];
  for (let t = 0; t < pn.length / 9; t++) {
    const changed = dNew[t * 3] > tol || dNew[t * 3 + 1] > tol || dNew[t * 3 + 2] > tol;
    (changed ? added : common).push(t);
  }
  const removed: number[] = [];
  for (let t = 0; t < po.length / 9; t++) {
    if (dOld[t * 3] > tol || dOld[t * 3 + 1] > tol || dOld[t * 3 + 2] > tol) removed.push(t);
  }
  return {
    common: subset(pn, common),
    added: subset(pn, added, colNew),
    removed: subset(po, removed, colOld),
    addedCount: added.length,
    removedCount: removed.length,
    commonCount: common.length,
    maxAddedDist: maxAdded,
    maxRemovedDist: maxRemoved,
    colorScale: scale,
  };
}

export function computeDiff(oldG: THREE.BufferGeometry, newG: THREE.BufferGeometry, mode: DiffMode, tol: number): DiffResult {
  return mode === 'triangle' ? diffByTriangle(oldG, newG, tol) : diffByDistance(oldG, newG, tol);
}

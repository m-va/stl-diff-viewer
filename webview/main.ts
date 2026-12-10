import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { computeDiff, DiffMode, DiffResult } from './diff';

declare function acquireVsCodeApi(): { postMessage(msg: unknown): void };
const vscode = acquireVsCodeApi();

interface ModelMsg {
  data: ArrayBuffer | Uint8Array | null;
  label: string;
}
interface Settings {
  mode: DiffMode;
  tolerance: number;
}
type InitMsg =
  | { type: 'single'; model: ModelMsg; settings: Settings; note?: string; role?: 'old' }
  | { type: 'diff'; oldModel: ModelMsg; newModel: ModelMsg; settings: Settings }
  | { type: 'error'; message: string };

// ---------------- UI ----------------

document.head.insertAdjacentHTML(
  'beforeend',
  `<style>
  html, body { margin: 0; padding: 0; height: 100%; overflow: hidden;
    font-family: var(--vscode-font-family, sans-serif); font-size: var(--vscode-font-size, 13px);
    color: var(--vscode-foreground, #ccc); background: var(--vscode-editor-background, #1e1e1e); }
  #app { display: flex; flex-direction: column; height: 100%; }
  #bar { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; padding: 6px 10px;
    border-bottom: 1px solid var(--vscode-panel-border, #444); }
  #bar label { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
  #bar select, #bar input[type=number] { background: var(--vscode-input-background, #333); color: var(--vscode-input-foreground, #ddd);
    border: 1px solid var(--vscode-input-border, #555); padding: 1px 4px; font: inherit; }
  #bar input[type=number] { width: 70px; }
  #bar button { background: var(--vscode-button-secondaryBackground, #444); color: var(--vscode-button-secondaryForeground, #fff);
    border: none; padding: 3px 10px; cursor: pointer; font: inherit; }
  #bar button:hover { background: var(--vscode-button-secondaryHoverBackground, #555); }
  .diffonly { display: contents; }
  .hidden { display: none !important; }
  #view { position: relative; flex: 1; min-height: 0; }
  #view canvas { display: block; }
  #info { position: absolute; left: 10px; top: 8px; pointer-events: none; line-height: 1.6;
    background: color-mix(in srgb, var(--vscode-editor-background, #1e1e1e) 80%, transparent); padding: 4px 8px; border-radius: 4px; }
  .sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
  #status { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none;
    font-size: 1.1em; opacity: 0.8; white-space: pre-wrap; text-align: center; padding: 20px; }
  #status.error { color: var(--vscode-errorForeground, #f48771); opacity: 1; }
</style>`,
);

document.body.innerHTML = `
<div id="app">
  <div id="bar">
    <span class="diffonly">
      <label>判定 <select id="mode">
        <option value="distance">距離（形状のずれ）</option>
        <option value="triangle">三角形の一致</option>
      </select></label>
      <label title="この距離以下の違いは「変更なし」とみなします">許容差 <input id="tol" type="number" min="0" step="0.001"></label>
      <label><input id="showCommon" type="checkbox" checked> 変更なし部分</label>
      <label>透明度 <input id="opacity" type="range" min="0" max="1" step="0.05" value="0.35"></label>
      <label><input id="showAdded" type="checkbox" checked> 追加</label>
      <label><input id="showRemoved" type="checkbox" checked> 削除</label>
    </span>
    <label><input id="wire" type="checkbox"> ワイヤー</label>
    <button id="reset">視点リセット</button>
  </div>
  <div id="view"><div id="info"></div><div id="status">ファイルを読み込み中…</div></div>
</div>`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const modeSel = $<HTMLSelectElement>('mode');
const tolInput = $<HTMLInputElement>('tol');
const showCommon = $<HTMLInputElement>('showCommon');
const opacity = $<HTMLInputElement>('opacity');
const showAdded = $<HTMLInputElement>('showAdded');
const showRemoved = $<HTMLInputElement>('showRemoved');
const wire = $<HTMLInputElement>('wire');
const info = $<HTMLDivElement>('info');
const status = $<HTMLDivElement>('status');
const view = $<HTMLDivElement>('view');

function setStatus(text: string, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
  status.classList.toggle('hidden', !text);
  if (error) vscode.postMessage({ type: 'log', message: `error: ${text}` });
}

// 想定外のエラーも画面に出す（「読み込み中」のまま止まらないように）
window.addEventListener('error', (e) => setStatus(`エラー: ${e.message}`, true));
window.addEventListener('unhandledrejection', (e) => setStatus(`エラー: ${String(e.reason)}`, true));

// ---------------- three.js ----------------

let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch (e) {
  setStatus(`3D 表示（WebGL）を初期化できませんでした: ${(e as Error).message}`, true);
  vscode.postMessage({ type: 'ready' });
  throw e;
}
renderer.setPixelRatio(window.devicePixelRatio);
view.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const bg = getComputedStyle(document.body).getPropertyValue('--vscode-editor-background').trim();
scene.background = new THREE.Color(bg || '#1e1e1e');

const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1e6);
camera.up.set(0, 0, 1); // STL は Z 上向きが一般的
scene.add(camera);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.2));
const headLight = new THREE.DirectionalLight(0xffffff, 1.6);
headLight.position.set(0.5, 1, 1);
camera.add(headLight);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const group = new THREE.Group();
scene.add(group);

function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  if (w === 0 || h === 0) return;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);
resize();

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

function material(color: number | null, opts: Partial<THREE.MeshPhongMaterialParameters> = {}) {
  return new THREE.MeshPhongMaterial({
    color: color ?? 0xffffff,
    vertexColors: color === null,
    side: THREE.DoubleSide,
    flatShading: true,
    shininess: 20,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    ...opts,
  });
}

const commonMat = material(0x9e9e9e, { transparent: true, opacity: 0.35, depthWrite: false });
const addedMat = material(0x1acc40);
const addedColorMat = material(null);
const removedMat = material(0xe62626);
const removedColorMat = material(null);
const singleMat = material(0xb0b0b0);
const allMats = [commonMat, addedMat, addedColorMat, removedMat, removedColorMat, singleMat];

let fitBox = new THREE.Box3();

function fitCamera() {
  if (fitBox.isEmpty()) return;
  const center = fitBox.getCenter(new THREE.Vector3());
  const radius = fitBox.getSize(new THREE.Vector3()).length() / 2 || 1;
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
  const dir = new THREE.Vector3(1, -1.4, 0.9).normalize();
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.near = dist / 1000;
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
}

function clearGroup() {
  for (const child of [...group.children]) {
    group.remove(child);
    (child as THREE.Mesh).geometry?.dispose();
  }
}

/** 届いたデータを ArrayBuffer にそろえる（ArrayBuffer / TypedArray / JSON 化された Buffer のどれでも受ける） */
function toArrayBuffer(data: unknown): ArrayBuffer | null {
  if (!data) return null;
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const arr = (data as { data?: unknown }).data;
  if (Array.isArray(arr)) return Uint8Array.from(arr as number[]).buffer;
  throw new Error(`想定外のデータ形式です (${Object.prototype.toString.call(data)})`);
}

function parseStl(model: ModelMsg): THREE.BufferGeometry {
  const buf = toArrayBuffer(model.data);
  if (!buf || buf.byteLength === 0) return new THREE.BufferGeometry();
  const g = new STLLoader().parse(buf);
  return g.index ? g.toNonIndexed() : g;
}

function triCount(g: THREE.BufferGeometry) {
  return (g.getAttribute('position')?.count ?? 0) / 3;
}

const fmt = (n: number) => (n >= 100 ? n.toFixed(1) : n >= 1 ? n.toFixed(3) : n.toPrecision(3));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// ---------------- 状態 ----------------

let oldGeom: THREE.BufferGeometry | null = null;
let newGeom: THREE.BufferGeometry | null = null;
let oldLabel = '';
let newLabel = '';
let meshes: { common?: THREE.Mesh; added?: THREE.Mesh; removed?: THREE.Mesh } = {};

function applyVisibility() {
  commonMat.opacity = Number(opacity.value);
  commonMat.transparent = commonMat.opacity < 1;
  commonMat.depthWrite = !commonMat.transparent;
  commonMat.needsUpdate = true;
  if (meshes.common) meshes.common.visible = showCommon.checked;
  if (meshes.added) meshes.added.visible = showAdded.checked;
  if (meshes.removed) meshes.removed.visible = showRemoved.checked;
  for (const m of allMats) m.wireframe = wire.checked;
}

function renderDiff() {
  if (!oldGeom || !newGeom) return;
  const mode = modeSel.value as DiffMode;
  const tol = Math.max(0, Number(tolInput.value) || 0);
  setStatus('差分を計算中…');
  // ステータス表示を描画させてから重い計算をする
  setTimeout(() => {
    const t0 = performance.now();
    let r: DiffResult;
    try {
      r = computeDiff(oldGeom!, newGeom!, mode, tol);
    } catch (e) {
      setStatus(`差分の計算に失敗しました: ${(e as Error).message}`, true);
      return;
    }
    const ms = performance.now() - t0;
    clearGroup();
    const colored = mode === 'distance';
    meshes = {
      common: new THREE.Mesh(r.common, commonMat),
      removed: new THREE.Mesh(r.removed, colored ? removedColorMat : removedMat),
      added: new THREE.Mesh(r.added, colored ? addedColorMat : addedMat),
    };
    meshes.common!.renderOrder = 2; // 半透明は最後に描く
    group.add(meshes.removed!, meshes.added!, meshes.common!);
    applyVisibility();

    const nothing = r.addedCount === 0 && r.removedCount === 0;
    const distLine = colored
      ? `<br>最大ずれ: 追加側 ${fmt(r.maxAddedDist)} / 削除側 ${fmt(r.maxRemovedDist)}（色の濃さ最大 = ${fmt(r.colorScale)}）`
      : '';
    info.innerHTML =
      `<span class="sw" style="background:#e62626"></span>${esc(oldLabel)}<br>` +
      `<span class="sw" style="background:#1acc40"></span>${esc(newLabel)}<br>` +
      `追加 ${r.addedCount.toLocaleString()} / 削除 ${r.removedCount.toLocaleString()} / 変更なし ${r.commonCount.toLocaleString()} 三角形` +
      distLine +
      `<br><span style="opacity:.6">計算 ${ms.toFixed(0)} ms</span>`;
    setStatus(nothing ? '差分はありません（許容差以内）' : '');
  }, 20);
}

function showSingle(geom: THREE.BufferGeometry, label: string, note?: string, role?: 'old') {
  clearGroup();
  group.add(new THREE.Mesh(geom, role === 'old' ? material(0xc07070) : singleMat));
  info.innerHTML = `${esc(label)}<br>${triCount(geom).toLocaleString()} 三角形${note ? `<br>${esc(note)}` : ''}`;
  setStatus(triCount(geom) === 0 ? 'このリビジョンにはファイルがありません' : '');
}

window.addEventListener('message', (ev: MessageEvent<InitMsg>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'error') {
      setStatus(msg.message, true);
      return;
    }
    setStatus('STL を解析中…');
    if (msg.type === 'single') {
      document.querySelector('.diffonly')!.classList.add('hidden');
      const g = parseStl(msg.model);
      fitBox = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute ?? new THREE.BufferAttribute(new Float32Array(0), 3));
      showSingle(g, msg.model.label, msg.note, msg.role);
      fitCamera();
      return;
    }
    if (msg.type === 'diff') {
      oldGeom = parseStl(msg.oldModel);
      newGeom = parseStl(msg.newModel);
      oldLabel = msg.oldModel.label;
      newLabel = msg.newModel.label;
      modeSel.value = msg.settings.mode;
      tolInput.value = String(msg.settings.tolerance);
      fitBox = new THREE.Box3();
      for (const g of [oldGeom, newGeom]) {
        if (triCount(g) > 0) {
          g.computeBoundingBox();
          fitBox.union(g.boundingBox!);
        }
      }
      fitCamera();
      renderDiff();
    }
  } catch (e) {
    setStatus(`STL を読み込めませんでした: ${(e as Error).message}`, true);
  }
});

modeSel.addEventListener('change', renderDiff);
tolInput.addEventListener('change', renderDiff);
for (const el of [showCommon, opacity, showAdded, showRemoved, wire]) el.addEventListener('input', applyVisibility);
$('reset').addEventListener('click', fitCamera);

vscode.postMessage({ type: 'ready' });

import * as vscode from 'vscode';
import * as path from 'path';
import { decodeGitGraphQuery, gitShowFile, resolveLfs } from './git';
import { disableGitGraph, enableGitGraph } from './gitGraphSetup';

const VIEW_TYPE = 'stlDiffViewer.viewer';
const PANEL_TYPE = 'stlDiffViewer.panel';

let output: vscode.OutputChannel | undefined;
function log(message: string) {
  output?.appendLine(`${new Date().toLocaleTimeString()} ${message}`);
}

export function activate(context: vscode.ExtensionContext) {
  output = vscode.window.createOutputChannel('STL Diff Viewer');
  const panels = new DiffPanels(context.extensionUri);
  context.subscriptions.push(
    output,
    vscode.commands.registerCommand('stlDiffViewer.enableGitGraph', () =>
      enableGitGraph(gitPath()).catch((e) => vscode.window.showErrorMessage(`設定に失敗しました: ${(e as Error).message}`)),
    ),
    vscode.commands.registerCommand('stlDiffViewer.disableGitGraph', () =>
      disableGitGraph(gitPath()).catch((e) => vscode.window.showErrorMessage(`解除に失敗しました: ${(e as Error).message}`)),
    ),
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, new StlEditorProvider(context.extensionUri), {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    // Git Graph の差分（git-graph: スキーム）は VS Code がカスタムエディタを使わずテキスト差分で開くので、
    // STL のテキスト差分タブが開いたら閉じて、この拡張の差分パネルに差し替える
    vscode.window.tabGroups.onDidChangeTabs((e) => {
      for (const tab of [...e.opened, ...e.changed]) panels.replaceIfStlTextTab(tab);
    }),
  );
  // 起動前にすでに開いていたタブも対象にする
  for (const group of vscode.window.tabGroups.all) for (const tab of group.tabs) panels.replaceIfStlTextTab(tab);
}

export function deactivate() {}

// ---------------- 読み込み ----------------

interface LoadedModel {
  data: ArrayBuffer | null; // null = このリビジョンにファイルが存在しない
  label: string;
}

type Target = { kind: 'single'; uri: vscode.Uri; role?: 'old' } | { kind: 'diff'; original: vscode.Uri; modified: vscode.Uri };

/**
 * Webview へはそのまま渡せる ArrayBuffer にして送る。
 * Node の Buffer は toJSON を持つため、そのまま postMessage すると
 * {type:'Buffer', data:[...]} という別物になって届いてしまう。
 */
function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

function gitPath(): string {
  const p = vscode.workspace.getConfiguration('git').get<string | string[]>('path');
  if (typeof p === 'string' && p) return p;
  if (Array.isArray(p) && p.length > 0) return p[0];
  return 'git';
}

function shortRev(rev: string): string {
  const m = /^([0-9a-f]{7,40})(.*)$/i.exec(rev);
  return m ? m[1].substring(0, 8) + m[2] : rev;
}

async function loadModel(uri: vscode.Uri): Promise<LoadedModel> {
  const git = gitPath();

  if (uri.scheme === 'git-graph') {
    const ref = decodeGitGraphQuery(uri.query);
    if (!ref) throw new Error('Git Graph の URI を解析できませんでした');
    const label = `${path.posix.basename(ref.filePath)} @ ${shortRev(ref.commit)}`;
    if (!ref.exists) return { data: null, label: `${label}（ファイルなし）` };
    try {
      return { data: toArrayBuffer(await gitShowFile(git, ref.repo, ref.commit, ref.filePath)), label };
    } catch (e) {
      // 親コミットが無い（最初のコミット）などの場合は「ファイルなし」として扱う
      return { data: null, label: `${label}（取得不可: ${(e as Error).message.split('\n')[0]}）` };
    }
  }

  let label = path.basename(uri.path);
  if (uri.scheme === 'git') {
    try {
      const q = JSON.parse(uri.query) as { ref?: string };
      label += ` @ ${q.ref === '' || q.ref === '~' ? 'インデックス' : shortRev(q.ref ?? '?')}`;
    } catch {
      /* ignore */
    }
  } else if (uri.scheme === 'file') {
    label += '（作業ツリー）';
  }

  let data: Uint8Array;
  try {
    data = await vscode.workspace.fs.readFile(uri);
  } catch {
    return { data: null, label: `${label}（取得不可）` };
  }
  if (uri.scheme === 'git' || uri.scheme === 'file') {
    data = await resolveLfs(git, data, path.dirname(uri.fsPath));
  }
  return { data: toArrayBuffer(data), label };
}

async function buildMessage(target: Target): Promise<unknown> {
  const config = vscode.workspace.getConfiguration('stlDiffViewer');
  const settings = {
    mode: config.get<string>('defaultMode', 'distance'),
    tolerance: config.get<number>('tolerance', 0.01),
  };
  if (target.kind === 'single') {
    const model = await loadModel(target.uri);
    return target.role === 'old'
      ? { type: 'single', model, settings, note: '変更前のモデルです。差分は右側に表示されます。', role: 'old' }
      : { type: 'single', model, settings };
  }
  const [oldModel, newModel] = await Promise.all([loadModel(target.original), loadModel(target.modified)]);
  return { type: 'diff', oldModel, newModel, settings };
}

function describe(target: Target): string {
  return target.kind === 'single' ? `single ${target.uri.toString()}` : `diff ${target.original.toString()} -> ${target.modified.toString()}`;
}

// ---------------- Webview ----------------

function getHtml(webview: vscode.Webview, distUri: vscode.Uri): string {
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'webview.js'));
  const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  return /* html */ `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>STL Diff Viewer</title>
</head>
<body>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

/**
 * Webview に HTML を設定し、読み込みを裏で進めて結果を送る。
 * 呼び出し側（resolveCustomEditor）で待つと VS Code が Webview を表示せず ready が届かないので、待たずに返す。
 */
function showInWebview(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, target: Target): void {
  const distUri = vscode.Uri.joinPath(extensionUri, 'dist');
  panel.webview.options = { enableScripts: true, localResourceRoots: [distUri] };
  panel.webview.html = getHtml(panel.webview, distUri);

  const ready = new Promise<void>((resolve) => {
    const sub = panel.webview.onDidReceiveMessage((m) => {
      if (m?.type === 'ready') {
        sub.dispose();
        resolve();
      } else if (m?.type === 'log') {
        log(`[webview] ${m.message}`);
      }
    });
  });

  void (async () => {
    const t0 = Date.now();
    log(`open ${describe(target)}`);
    try {
      const message = await buildMessage(target);
      log(`loaded in ${Date.now() - t0} ms, waiting for webview`);
      await ready;
      await panel.webview.postMessage(message);
      log(`sent to webview (${Date.now() - t0} ms)`);
    } catch (e) {
      log(`error: ${(e as Error).stack ?? e}`);
      await ready;
      panel.webview.postMessage({ type: 'error', message: (e as Error).message });
    }
  })();
}

// ---------------- Git Graph のテキスト差分タブの差し替え ----------------

const isStl = (u: vscode.Uri) => /\.stl$/i.test(u.path);

class DiffPanels {
  private readonly open = new Map<string, vscode.WebviewPanel>();
  private readonly pending = new Set<string>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  replaceIfStlTextTab(tab: vscode.Tab): void {
    if (!vscode.workspace.getConfiguration('stlDiffViewer').get<boolean>('replaceGitGraphTextDiff', true)) return;
    const input = tab.input;
    let target: Target | undefined;
    if (input instanceof vscode.TabInputTextDiff) {
      const { original, modified } = input;
      const fromGitGraph = original.scheme === 'git-graph' || modified.scheme === 'git-graph';
      // 追加・削除の差分では存在しない側の URI に拡張子が付かないので、どちらか一方が .stl なら対象
      if (fromGitGraph && (isStl(original) || isStl(modified))) target = { kind: 'diff', original, modified };
    } else if (input instanceof vscode.TabInputText) {
      // Git Graph の「View File at this Revision」
      if (input.uri.scheme === 'git-graph' && isStl(input.uri)) target = { kind: 'single', uri: input.uri };
    }
    if (!target) return;

    const key = describe(target);
    if (this.pending.has(key)) return;
    this.pending.add(key);
    log(`replace text tab "${tab.label}" -> ${key}`);
    const column = tab.group.viewColumn;
    // タブ変更イベントの処理中に閉じないよう、少し後で差し替える
    setTimeout(async () => {
      try {
        await vscode.window.tabGroups.close(tab);
      } catch (e) {
        log(`close failed: ${(e as Error).message}`);
      }
      this.show(key, target!, tab.label, column);
      this.pending.delete(key);
    }, 0);
  }

  private show(key: string, target: Target, title: string, column: vscode.ViewColumn) {
    const existing = this.open.get(key);
    if (existing) {
      existing.reveal(column);
      return;
    }
    const panel = vscode.window.createWebviewPanel(PANEL_TYPE, title, column, {
      enableScripts: true,
      retainContextWhenHidden: true,
    });
    this.open.set(key, panel);
    panel.onDidDispose(() => this.open.delete(key));
    showInWebview(panel, this.extensionUri, target);
  }
}

// ---------------- カスタムエディタ（エクスプローラーや標準 Git の差分から開いたとき） ----------------

interface Pair {
  self: 'original' | 'modified';
  other: vscode.Uri;
}

/** 開いているタブから、この URI と対になる差分の相手側を探す */
function findPairInTabs(uri: vscode.Uri): Pair | undefined {
  const key = uri.toString();
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input as { original?: unknown; modified?: unknown } | undefined;
      if (!input) continue;
      const original = input.original;
      const modified = input.modified;
      if (!(original instanceof vscode.Uri) || !(modified instanceof vscode.Uri)) continue;
      if (modified.toString() === key) return { self: 'modified', other: original };
      if (original.toString() === key) return { self: 'original', other: modified };
    }
  }
  return undefined;
}

async function findPair(uri: vscode.Uri): Promise<Pair | undefined> {
  // カスタムエディタの解決時点ではタブがまだ登録されていないことがあるので少し待つ
  for (let i = 0; i < 5; i++) {
    const pair = findPairInTabs(uri);
    if (pair) return pair;
    await new Promise((r) => setTimeout(r, 100));
  }
  return undefined;
}

class StlDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose() {}
}

class StlEditorProvider implements vscode.CustomReadonlyEditorProvider<StlDocument> {
  constructor(private readonly extensionUri: vscode.Uri) {}

  openCustomDocument(uri: vscode.Uri): StlDocument {
    return new StlDocument(uri);
  }

  resolveCustomEditor(document: StlDocument, panel: vscode.WebviewPanel): void {
    const uri = document.uri;
    // 相手側の判定には少し時間がかかるので、先に HTML を出してから決める
    void findPair(uri).then((pair) => {
      let target: Target;
      if (!pair) target = { kind: 'single', uri };
      else if (pair.self === 'original' && vscode.workspace.getConfiguration('stlDiffViewer').get('originalSide', 'old') === 'old')
        target = { kind: 'single', uri, role: 'old' };
      else target = pair.self === 'modified' ? { kind: 'diff', original: pair.other, modified: uri } : { kind: 'diff', original: uri, modified: pair.other };
      showInWebview(panel, this.extensionUri, target);
    });
  }
}

// Git Graph はバイナリ扱いのファイルの差分をクリックできないため、
// リポジトリのローカル設定（コミットされない .git/info/attributes と .git/config）で
// STL を「差分が取れるファイル」として扱わせる。
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { runGit } from './git';

// gitattributes は行末コメントを書けない（書くとその行全体が無効になる）ので、
// 目印のコメントは独立した行で前後に置く
const BEGIN = '# stl-diff-viewer: begin';
const END = '# stl-diff-viewer: end';
const BLOCK = [BEGIN, '*.stl diff=stl', '*.STL diff=stl', END];
const LEGACY_MARK = '# stl-diff-viewer'; // 0.1.0 が書いた壊れた行の目印

/** 本拡張が書いた行（ブロックと旧形式の行）を取り除く */
function stripOurLines(lines: string[]): string[] {
  const out: string[] = [];
  let inBlock = false;
  for (const l of lines) {
    if (l === BEGIN) inBlock = true;
    else if (l === END) inBlock = false;
    else if (!inBlock && !l.endsWith(LEGACY_MARK)) out.push(l);
  }
  return out;
}

async function pickRepo(gitPath: string): Promise<string | undefined> {
  const roots = new Set<string>();
  for (const f of vscode.workspace.workspaceFolders ?? []) {
    try {
      roots.add((await runGit(gitPath, ['rev-parse', '--show-toplevel'], f.uri.fsPath)).toString('utf8').trim());
    } catch {
      /* git リポジトリではない */
    }
  }
  const list = [...roots];
  if (list.length === 0) {
    vscode.window.showWarningMessage('開いているフォルダに Git リポジトリが見つかりません。');
    return undefined;
  }
  if (list.length === 1) return list[0];
  return vscode.window.showQuickPick(list, { placeHolder: '設定するリポジトリを選んでください' });
}

async function attributesPath(gitPath: string, repo: string): Promise<string> {
  const p = (await runGit(gitPath, ['rev-parse', '--git-path', 'info/attributes'], repo)).toString('utf8').trim();
  return path.resolve(repo, p);
}

export async function enableGitGraph(gitPath: string) {
  const repo = await pickRepo(gitPath);
  if (!repo) return;
  const ok = await vscode.window.showInformationMessage(
    `${path.basename(repo)} で Git Graph から STL の差分を開けるようにします。`,
    {
      modal: true,
      detail:
        'このリポジトリのローカル設定（.git/info/attributes と .git/config）だけを変更します。コミットされるファイルは変わりません。\n' +
        'ターミナルの git diff / git show では STL の中身がそのまま（読めない文字で）表示されるようになります。\n' +
        '元に戻すには「STL Diff Viewer: Git Graph 連携を解除」を実行します。',
    },
    '設定する',
  );
  if (ok !== '設定する') return;

  const file = await attributesPath(gitPath, repo);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const kept = stripOurLines(current);
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop();
  fs.writeFileSync(file, [...kept, ...BLOCK].join('\n') + '\n');
  await runGit(gitPath, ['config', '--local', 'diff.stl.binary', 'false'], repo);

  // 実際に効いているか確かめる
  const sample = (await runGit(gitPath, ['ls-files', '--', '*.stl', '*.STL'], repo)).toString('utf8').split('\n')[0];
  if (sample) {
    const attr = (await runGit(gitPath, ['check-attr', 'diff', '--', sample], repo)).toString('utf8');
    if (!attr.includes('diff: stl')) {
      vscode.window.showWarningMessage(`設定を書き込みましたが、git に反映されていません（${attr.trim()}）。`);
      return;
    }
  }
  vscode.window.showInformationMessage(
    `${path.basename(repo)} の設定が終わりました。Git Graph を更新（リフレッシュ）してから STL をクリックしてください。`,
  );
}

export async function disableGitGraph(gitPath: string) {
  const repo = await pickRepo(gitPath);
  if (!repo) return;
  const file = await attributesPath(gitPath, repo);
  if (fs.existsSync(file)) {
    const kept = stripOurLines(fs.readFileSync(file, 'utf8').split(/\r?\n/));
    fs.writeFileSync(file, kept.join('\n'));
  }
  try {
    await runGit(gitPath, ['config', '--local', '--unset', 'diff.stl.binary'], repo);
  } catch {
    /* 設定が無ければ何もしない */
  }
  vscode.window.showInformationMessage(`${path.basename(repo)} の Git Graph 連携を解除しました。`);
}

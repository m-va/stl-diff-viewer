// vscode に依存しない git 操作（単体テストしやすいよう分離）
import { spawn } from 'child_process';

export interface GitGraphRef {
  filePath: string; // リポジトリ相対パス（/ 区切り）
  commit: string; // コミットハッシュ。'abc123^' や 'HEAD' のこともある
  repo: string; // リポジトリの絶対パス
  exists: boolean; // このコミットにファイルが存在するか
}

/** Git Graph の差分 URI（scheme = git-graph）の query を解析する */
export function decodeGitGraphQuery(query: string): GitGraphRef | undefined {
  try {
    const data = JSON.parse(Buffer.from(query, 'base64').toString('utf8'));
    if (typeof data?.filePath === 'string' && typeof data?.commit === 'string' && typeof data?.repo === 'string') {
      return { filePath: data.filePath, commit: data.commit, repo: data.repo, exists: data.exists !== false };
    }
  } catch {
    /* 解析できない URI は無視 */
  }
  return undefined;
}

export function runGit(gitPath: string, args: string[], cwd: string, input?: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(gitPath, args, { cwd, windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => err.push(d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`git ${args.join(' ')} failed (${code}): ${Buffer.concat(err).toString('utf8').trim()}`));
    });
    if (input) p.stdin.end(input);
    else p.stdin.end();
  });
}

const LFS_HEADER = 'version https://git-lfs';

export function isLfsPointer(data: Uint8Array): boolean {
  if (data.length > 1024) return false;
  return Buffer.from(data.subarray(0, LFS_HEADER.length)).toString('ascii') === LFS_HEADER;
}

/** Git LFS のポインタファイルなら実体に変換する */
export async function resolveLfs(gitPath: string, data: Uint8Array, cwd: string): Promise<Uint8Array> {
  if (!isLfsPointer(data)) return data;
  try {
    return await runGit(gitPath, ['lfs', 'smudge'], cwd, Buffer.from(data));
  } catch (e) {
    throw new Error(`Git LFS のファイルを取得できませんでした: ${(e as Error).message}`);
  }
}

/** 指定コミットのファイルをバイト列のまま取得する */
export async function gitShowFile(gitPath: string, repo: string, commit: string, filePath: string): Promise<Uint8Array> {
  const data = await runGit(gitPath, ['show', `${commit}:${filePath}`], repo);
  return resolveLfs(gitPath, data, repo);
}

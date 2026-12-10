# STL Diff Viewer

Git の差分表示で `.stl` を開いたとき、変更前と変更後のモデルを 1 つの 3D ビューに重ね、
変わった部分だけを色分けして表示する VS Code 拡張機能です。
[Git Graph](https://marketplace.visualstudio.com/items?itemName=mhutchie.git-graph) と VS Code 標準の Git（ソース管理）の差分に対応しています。

> **English summary:** A VS Code extension that shows STL diffs in 3D. When you open an `.stl` diff from Git Graph or VS Code's built-in Git, the old and new models are overlaid in one view, with added geometry in green, removed geometry in red and unchanged parts in translucent gray. For Git Graph, run the command *"STL Diff Viewer: Git Graph で STL の差分を開けるようにする"* once per repository.

- 緑 = 追加された形状、移動した先の形状（変更後）
- 赤 = 削除された形状、移動する前の形状（変更前）
- 半透明グレー = 変更なし

## 判定方法

ツールバーで切り替えられます。許容差（STL の単位、通常 mm）を変えるとその場で再計算します。

| モード | 内容 | 向いている変更 |
|---|---|---|
| 距離（既定） | 各頂点から相手のメッシュ表面までの最短距離を計算し、許容差を超えた三角形を色付けします。ずれが大きいほど濃い色になります | 寸法の変更、穴の移動など。CAD から書き出し直して三角形の分割が変わっても、誤って差分と判定されにくい |
| 三角形の一致 | 頂点座標を許容差で丸め、三角形同士を照合します | 部品の追加・削除。高速 |

## 使い方

### エクスプローラー・VS Code 標準の Git から開く

`.stl` をクリックすると 3D ビューで開きます。ソース管理ビューで変更された `.stl` をクリックすると、差分が表示されます。

### Git Graph から開く

Git Graph はバイナリ扱いのファイルの差分をクリックできません。そのため、リポジトリごとに一度だけ次の設定をしてください。

1. コマンドパレット（Ctrl+Shift+P）で「**STL Diff Viewer: Git Graph で STL の差分を開けるようにする**」を実行します。
2. Git Graph の表示を更新し、コミットの `.stl` をクリックします。

このコマンドが変更するのは、そのリポジトリのローカル設定（`.git/info/attributes` と `.git/config`）だけです。コミットされるファイルは変わりません。
副作用として、ターミナルの `git diff` で STL の中身がそのまま（読めない文字で）表示されるようになります。
元に戻すには「**STL Diff Viewer: Git Graph 連携を解除**」を実行してください。

Git Graph の差分は VS Code がテキスト差分として開きます。この拡張機能は、STL のテキスト差分タブを見つけると閉じて 3D の差分画面に差し替えます。

## 設定

| 設定 | 既定値 | 内容 |
|---|---|---|
| `stlDiffViewer.defaultMode` | `distance` | 判定方法の初期値（`distance` / `triangle`） |
| `stlDiffViewer.tolerance` | `0.01` | 差分とみなす距離のしきい値 |
| `stlDiffViewer.originalSide` | `old` | VS Code 標準の差分画面の左側に、変更前モデルだけを出すか（`old`）、差分を出すか（`diff`） |
| `stlDiffViewer.replaceGitGraphTextDiff` | `true` | Git Graph の STL のテキスト差分を 3D の差分画面に差し替える |

### 他の STL ビューア拡張と併用する場合

どのビューアで開くかを聞かれる場合は、settings.json で既定を指定してください。

```json
"workbench.editorAssociations": {
  "*.stl": "stlDiffViewer.viewer"
}
```

## 制限

- 頂点ごとの距離計算は画面の処理と同じスレッドで行います。数百万三角形の STL では数秒かかることがあります。
- Git Graph との連携は、Git Graph が差分を開くときに渡すファイル指定の形式に依存しています。Git Graph の更新で形式が変わると動かなくなる可能性があります。
- この拡張機能は Git Graph とは別のもので、Git Graph の作者とは関係ありません。

## 開発

```powershell
npm install
npm run build
```

VS Code でこのフォルダを開き、F5（「拡張機能を実行」）で拡張機能開発ホストを起動します。

```powershell
npm run package
```

で VSIX を作れます。

- `src/extension.ts`: カスタムエディタ、Git Graph の差分タブの差し替え
- `src/git.ts`: Git Graph の差分 URI の解析、`git show` でのファイル取得、Git LFS
- `src/gitGraphSetup.ts`: Git Graph 連携の設定・解除コマンド
- `webview/diff.ts`: 差分計算（three-mesh-bvh による距離計算）
- `webview/main.ts`: 3D 表示（three.js）とツールバー
- `test/make-test-stl.mjs`: テスト用 STL の生成（`node test/make-test-stl.mjs test/out`）
- `test/harness.html` + `test/serve.mjs`: VS Code の外で表示を確認するページ（`node test/serve.mjs` → `http://127.0.0.1:5179/test/harness.html?case=diff|single|added&mode=distance|triangle`）

## ライセンス

[MIT](LICENSE)。同梱しているライブラリ（three.js、three-mesh-bvh）のライセンスは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。

# STL Diff Viewer

**English** | [日本語](README.ja.md)

A VS Code extension that shows STL diffs in 3D. When you open an `.stl` diff, the old and new models are overlaid in a single view, and only the parts that changed are colored.
It works with [Git Graph](https://marketplace.visualstudio.com/items?itemName=mhutchie.git-graph) and with VS Code's built-in Git (Source Control) diffs.

- Green = added geometry, or where geometry moved to (new version)
- Red = removed geometry, or where geometry moved from (old version)
- Translucent gray = unchanged

## Comparison modes

Switch modes from the toolbar. Changing the tolerance (in STL units, usually mm) recalculates the diff immediately.

| Mode | How it works | Best for |
|---|---|---|
| Distance (default) | Computes the shortest distance from each vertex to the other mesh's surface and colors triangles that exceed the tolerance. Larger deviations get stronger colors | Dimension changes, moved holes, etc. Robust when a CAD re-export changes the triangulation |
| Triangle match | Rounds vertex coordinates to the tolerance and matches triangles one to one | Added or removed parts. Fast |

## Usage

### From the Explorer or VS Code's built-in Git

Click an `.stl` file to open it in the 3D viewer. Click a changed `.stl` in the Source Control view to see the diff.

### From Git Graph

Git Graph does not let you click diffs of files that Git treats as binary. Run the following once per repository:

1. Open the Command Palette (Ctrl+Shift+P) and run **"STL Diff Viewer: Enable STL Diffs in Git Graph"**.
2. Refresh Git Graph and click an `.stl` file in a commit.

This command only changes the repository's local settings (`.git/info/attributes` and `.git/config`). No committed files are changed.
As a side effect, `git diff` in a terminal will print the raw (unreadable) contents of STL files.
To undo it, run **"STL Diff Viewer: Disable Git Graph Integration"**.

VS Code opens Git Graph's diffs as text diffs. When this extension detects an STL text diff tab, it closes it and opens the 3D diff view instead.

## Settings

| Setting | Default | Description |
|---|---|---|
| `stlDiffViewer.defaultMode` | `distance` | Initial comparison mode (`distance` / `triangle`) |
| `stlDiffViewer.tolerance` | `0.01` | Distance threshold for treating geometry as changed |
| `stlDiffViewer.originalSide` | `old` | Left side of VS Code's built-in diff view: show only the old model (`old`) or the diff (`diff`) |
| `stlDiffViewer.replaceGitGraphTextDiff` | `true` | Replace Git Graph's STL text diffs with the 3D diff view |

### Using it alongside another STL viewer extension

If VS Code asks which viewer to use, set the default in settings.json:

```json
"workbench.editorAssociations": {
  "*.stl": "stlDiffViewer.viewer"
}
```

## Limitations

- Per-vertex distances are computed on the same thread as the UI. STL files with millions of triangles can take a few seconds.
- The Git Graph integration depends on the format of the file URIs that Git Graph uses when it opens a diff. It may stop working if a Git Graph update changes that format.
- This extension is not affiliated with Git Graph or its author.

## Development

```powershell
npm install
npm run build
```

Open this folder in VS Code and press F5 ("Run Extension") to start the Extension Development Host.

```powershell
npm run package
```

builds a VSIX.

- `src/extension.ts`: custom editor, replacing Git Graph's diff tabs
- `src/git.ts`: parsing Git Graph's diff URIs, reading files with `git show`, Git LFS
- `src/gitGraphSetup.ts`: commands that enable and disable the Git Graph integration
- `webview/diff.ts`: diff computation (distance queries with three-mesh-bvh)
- `webview/main.ts`: 3D view (three.js) and toolbar
- `test/make-test-stl.mjs`: generates test STL files (`node test/make-test-stl.mjs test/out`)
- `test/harness.html` + `test/serve.mjs`: a page for checking the view outside VS Code (`node test/serve.mjs` → `http://127.0.0.1:5179/test/harness.html?case=diff|single|added&mode=distance|triangle`)

## License

[MIT](LICENSE). Licenses for the bundled libraries (three.js, three-mesh-bvh) are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

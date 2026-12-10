# Changelog

## 0.1.1

- Marketplace listing, README and changelog are now in English (Japanese README: README.ja.md)
- Command titles and setting descriptions follow the VS Code display language (English / Japanese)

## 0.1.0

Initial release.

- Custom editor that shows STL files in 3D (opens from the Explorer and from VS Code's built-in Git diffs)
- Overlays the old and new versions in one view: added (green), removed (red), unchanged (translucent gray)
- Two comparison modes: distance (geometric deviation) and triangle match. The tolerance can be changed from the toolbar
- Git Graph integration
  - Command that makes STL files diffable for Git Graph (changes only the repository's local settings)
  - Automatically replaces the STL text diff tabs that Git Graph opens with the 3D diff view
- Supports STL files stored in Git LFS

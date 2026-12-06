# Changelog

## 0.9.8

- Remove white corner artifacts from the Marketplace PNG icon.
- Keep the rounded transparent corner treatment consistent with the SVG source.

## 0.9.7

- Replace the document-style extension icon with a symbolic neural memory core.
- Update the VS Code activity-bar icon to match the memory-core design.
- Refresh the 128x128 Marketplace package icon.

## 0.9.6

- Allow `save_checkpoint` to create a stable work item from title or summary when work-item fields are omitted.
- Accept decision and verification object arrays and preserve checkpoint idempotency behavior.
- Document the relaxed checkpoint requirements and add MCP regression coverage.

## 0.9.5

- Gate bundled Agent Memory usage instructions by the enabled workspace state.
- Support the new instruction activation context and add repository-only Agent Memory usage guidance.
- Correct release publishing to package the 0.9.5 platform builds.

## 0.9.4

- Update GitHub Actions to Node.js 24-compatible releases.
- Reduce VSIX package noise by excluding unnecessary dependency documentation and source files.

## 0.9.3

- Normalize null and empty optional fields in `remember` and `save_checkpoint`.
- Prevent duplicate tag verification runs in GitHub Actions.
- Improve MCP instruction guidance for durable memories and checkpoint alternatives.

## 0.9.2

- Lower the minimum VS Code compatibility from 1.148 to 1.143.
- Re-publish Windows x64 and Linux x64 packages with the updated compatibility range.

## 0.9.1

- Re-publish separate Windows x64 and Linux x64 packages.
- Add Marketplace platform target verification to release CI.

## 0.9.0

- Add localized English and Korean Agent Memory MCP guidance.
- Add an English-first dashboard and filter repetitive agent-stop activity.
- Add lazy semantic-model downloads and platform-specific VSIX packaging.
- Reduce the Windows VSIX package substantially.

## 0.1.1

- Introduce Agent Memory MCP.
- Prepare Windows x64 and Linux x64 platform-specific builds.

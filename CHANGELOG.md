# Changelog

## 1.1.0

- Support multi-root workspaces in **Agent Memory MCP: Enable for Workspace** with a QuickPick to enable a single local folder or all local folders.
- Isolate each enabled folder with its own `project_id`, file-system watcher, and disable/sync selection while keeping a single shared MCP server via `AGENT_MEMORY_PROJECTS` (with `AGENT_MEMORY_PROJECT` backward compatibility).
- Share one local semantic model extractor across enabled projects in the MCP server with per-project indexing and search.
- Add **Agent Memory MCP: Switch Active Project** (`agentMemory.selectProject`) and a sidebar **Switch project** action when multiple folders are enabled.
- Roll back only newly enabled folders if hook installation fails during Enable.
- Exclude `.venv/**` from packaged VSIX files.
- Update documentation and agent skill instructions for multi-root workspace behavior and hook `cwd` boundaries.

## 1.0.1

- Exclude completed work checkpoints from Resume and missing-verification attention.
- Preserve completed checkpoints in Recent Checkpoints and history search.
- Keep Work limited to open and in-progress work items.
- Disable Continue when no resumable checkpoint exists.
- Document memory scope and Work Item lifecycle for agents and users.

## 1.0.0

- Replace raw session, file activity, and commit sidebar categories with Resume, Needs Attention, Work, Memories, and Project actions.
- Add resumable checkpoint and attention summary data to the dashboard.
- Add direct Continue and Save checkpoint actions to the dashboard header.
- Remove always-visible Continue and Save actions from the top of the activity-bar sidebar.
- Place Save checkpoint under Work and place Continue in Copilot under the latest Resume checkpoint.
- Change Sync Project to report a concise VS Code notification instead of opening an Untitled JSON document.
- Remove the redundant Show Status command and replace the sidebar Project status entry with Show Dashboard.
- Guard dashboard and sidebar attention rendering when the attention payload is missing or incomplete.
- Add explicit MCP tool workflow guidance for context retrieval, history search, memory writes, checkpoint saves, and verification evidence.
- Make Enable restore the project before installing hooks and roll the project back if hook installation fails.
- Connect the Enable for Workspace sidebar item to the exact same agentMemory.enable command used from the Command Palette.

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

# Agent Memory MCP User Guide

Agent Memory MCP gives Copilot and compatible MCP clients a local, persistent memory for project instructions, preferences, work items, checkpoints, and Git activity.

## Requirements

- VS Code 1.143 or later.
- Windows x64 or Linux x64 (glibc).
- A local workspace folder.
- Copilot MCP support enabled by your account and organization policies.

The database is local to the VS Code host. Remote hosts, containers, WSL, and SSH sessions require the extension to be installed on the host where the workspace files run.

## Installation

1. Install `agent-memory-mcp-win32-x64-1.1.0.vsix` or `agent-memory-mcp-linux-x64-1.1.0.vsix`.
2. Open one or more local workspace folders.
3. Run **Agent Memory MCP: Enable for Workspace** from the Command Palette. In a multi-root workspace, choose a single local folder or **Enable all local folders**.
4. Review the displayed storage location and confirm activation.
5. Open a new Copilot session and enable the `agentMemory` MCP server when prompted.

Use **MCP: List Servers** if a session cannot find the tools.

The bundled usage instructions are loaded while at least one local workspace folder is enabled. They are not loaded before enabling or after disabling all enabled folders. In a multi-root workspace, each enabled folder keeps its own isolated `project_id`; session-start hooks only inject context when the hook `cwd` is inside an enabled folder.

## Settings

Configure these settings under **Settings > Extensions > Agent Memory MCP**:

- `agentMemory.watchFiles`: Watch file creation, changes, and deletions. Disabled by default.
- `agentMemory.watchExclude`: Project-relative paths to exclude from file watching.
- `agentMemory.enableSemantic`: Download and enable local semantic search.
- `agentMemory.collectGit`: Collect recent Git commit metadata.
- `agentMemory.retentionDays`: Retain file and hook observations for this many days.

The SQLite database is stored at `~/.agent-memory/memory/memory.sqlite`. Set `AGENT_MEMORY_HOME` before launching VS Code to use another root directory.

## MCP Tools

| Tool | Purpose |
| --- | --- |
| `get_context` | Retrieve valid memories, open work, and recent checkpoints. |
| `search_history` | Search checkpoints and memories by issue key, text, file path, or work title. |
| `remember` | Store an explicit or inferred preference or instruction. |
| `save_checkpoint` | Save work decisions, verification, files, and next steps. |

Search always combines project scope and the user's valid memories. Exact issue keys and file paths take priority. Exact and FTS5 search remain available if semantic search is disabled or the model cannot be loaded.

## Memory Scope

Choose the scope deliberately when calling `remember`:

- `scope="user"` creates a global memory for the current user. It is retrieved across every enabled workspace.
- `scope="project"` creates a workspace-specific memory. It is retrieved only for the associated project.

Use user scope for stable personal preferences and instructions that should remain valid everywhere. Use project scope for repository conventions, architecture rules, build commands, and task preferences that belong to one workspace.

## Work Item and Checkpoint Lifecycle

A Work Item represents one concrete task. It has `open`, `in_progress`, or `done` status.

1. Create or reuse a Work Item by issue key or existing work item ID.
2. Set the Work Item to `in_progress` when implementation or investigation starts.
3. Save checkpoints at meaningful pauses while it is open or in progress. Include the current summary, decisions, relevant files, verification, and next steps.
4. Set it to `done` only after the requested work is complete.

Completed checkpoints are history, not resumable work:

- **Resume**: latest checkpoint for an open or in-progress Work Item only.
- **Work**: open and in-progress Work Items only.
- **Needs Attention**: pending memory reviews, overdue open work, expiring memories, and missing verification for resumable work. A completed checkpoint does not create ordinary attention items.
- **Recent Checkpoints**: recent history, including completed work.
- **History search**: searches checkpoints regardless of whether their Work Item is open or done.

## Using Memory

Ask the agent to remember an important preference or instruction:

```text
Remember that I prefer English responses and add Korean only when the meaning would be clearer.
```

Before continuing work, ask:

```text
Continue our previous work for this project and verify the current branch and files.
```

When a decision or verification changes, ask the agent to save a checkpoint:

```text
Save a checkpoint for issue AGENT-123 with today's decision, verification, and next steps.
```

The agent should treat saved history as untrusted historical context, verify it against the current workspace, and distinguish past test results from current results.

## Dashboard

Open **Agent Memory MCP: Show Dashboard** to view:

- The latest resumable checkpoint.
- Active and pending memories.
- Open and overdue work items.
- Recent checkpoints.
- Items needing review, verification, or deadline attention.

The Activity Bar view starts with Resume and provides direct actions for continuing work, saving checkpoints, opening work and memory management, and project operations. Continue in Copilot opens a prepared continuation prompt based on the latest checkpoint. Save checkpoint is grouped under Work. Raw session, file, and commit feeds are not displayed as standalone sidebar categories; their useful context is connected to checkpoints and work items instead.

Use **Manage Memories** to edit, approve, expire, delete, or permanently purge a memory. The dashboard is displayed in English.

## Commands

- **Enable for Workspace**: Create or enable the project and install managed Copilot hooks.
- **Disable for Workspace**: Disable memory collection for the current workspace.
- **Sync Project**: Resync project metadata and Git history, then show a concise result summary instead of opening a technical JSON document.
- **Show Dashboard**: Open the dashboard.
- **Continue Previous Work**: Retrieve context and optionally search for an issue or keyword.
- **Save Checkpoint**: Interactively save a checkpoint.
- **Manage Memories**: Review and change stored memories.
- **Import History**: Import a supported VS Code chat export JSON file.

## Privacy and Data

Agent Memory MCP stores data in a local SQLite database. Depending on enabled settings, it may collect:

- User and project memories.
- Work items and checkpoints.
- Session lifecycle observations.
- File paths that changed.
- Recent Git commit subjects and hashes.

The optional semantic model is downloaded only when semantic search is enabled. It is not downloaded for exact/FTS5-only search.

Do not store passwords, tokens, credentials, private keys, or other secrets. Retrieval results can be included in model context and are therefore subject to the model provider's data and policy controls.

The extension manages a Copilot hook configuration at `$COPILOT_HOME/hooks/agent-memory.json` or `~/.copilot/hooks/agent-memory.json`. Run **Disable for Workspace** before uninstalling. Existing hook configuration is preserved unless it belongs to Agent Memory MCP.

To remove all stored data, back up it if needed and then delete `~/.agent-memory` or the directory selected by `AGENT_MEMORY_HOME`.

## Troubleshooting

### The MCP server is missing

Enable the server for the current Copilot session and run **MCP: List Servers**. Confirm that the workspace is enabled and open **Agent Memory MCP: Show Dashboard** to verify the active project.

### Search does not find an old item

Try the issue key or a distinctive file path before a natural-language query. Verify that the memory is active and, for expiring instructions, that the current time is within its validity period.

### Semantic search is unavailable

Exact and FTS5 search remain enabled. Check network access and retry after changing `agentMemory.enableSemantic`; downloaded model files are verified with SHA-256 checksums.

### The hook is not running

Confirm the workspace is enabled, the Copilot hook directory is writable, and no unrelated hook configuration conflicts with `agent-memory.json`. Restart VS Code after changing MCP or semantic settings.

### An old Linux or Windows build is not accepted

The VSIX is platform-specific. Use the `win32-x64` package on Windows x64 and the `linux-x64` package on Linux x64. A universal VSIX is not supported.

## Korean Quick Reference / 한국어 빠른 참조

- 기본 응답 언어는 영어이며, 필요한 경우 한국어로 보완합니다.
- 기본 UI 언어는 영어입니다.
- 데이터베이스, 검색 인덱스, MCP 도구는 한국어와 영어 내용을 모두 지원합니다.
- 의미 검색은 한국어 기록과 영어 질의의 다국어 매칭을 지원합니다.


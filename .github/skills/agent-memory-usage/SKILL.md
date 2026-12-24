---
name: agent-memory-usage
description: "Use Agent Memory MCP (VS Code extension KevinSeo.agent-memory-mcp) for local long-term memory across sessions. Sets it up in a workspace that does not have it yet (install the extension, guide the user through Enable for Workspace) and, once enabled, recalls work history, remembers preferences, and saves checkpoints. Use when the user asks to remember something, continue previous work, save a checkpoint, mentions Agent Memory MCP, agent memory, long-term or cross-session memory, or when agentMemory tools are missing."
argument-hint: '[memory content or query]'
---

# Agent Memory Usage

This is a workspace skill: it is meant to live in a workspace's
`.github/skills/` folder, including where the extension is **not installed yet**.
It covers setup first, then day-to-day usage. Copy the whole
`agent-memory-usage/` folder (including `references/`) to reuse it elsewhere.

## Start here

| Situation | Go to |
| --- | --- |
| `agentMemory` tools (`get_context`, `search_history`, `remember`, `save_checkpoint`) are available in this session | [Using memory](#using-memory) |
| The tools are missing | [Setup](#setup-when-the-tools-are-missing) |

## Ground rules

- Agent Memory is opt-in per workspace. Raise setup only when the user asks for
  memory or the task clearly needs it. Otherwise continue without memory.
- Install the extension only after the user agrees. **Enable is always done by
  the user** in the VS Code UI; the agent cannot run it and must not claim it
  did (neither `code --install-extension` nor `extensions_reload` enables a
  workspace).
- Never substitute another memory service, notes file, or local store unless
  the user explicitly asks for that.
- Do not say memory is ready until an `agentMemory` tool has returned a result.

## Setup when the tools are missing

### 1. Check compatibility

- VS Code 1.143 or later, with Copilot Chat and MCP servers enabled.
- Packages are published for Windows x64 and Linux x64 only.
- Exactly one local folder must be open. Multi-root and virtual workspaces are
  not supported.
- In Remote, WSL, container, or SSH windows the extension and its data live on
  the host where the workspace files run; install it there (run `code` in that
  host's terminal).

If any item fails, tell the user and stop.

### 2. Check and install the extension

```powershell
code --list-extensions --show-versions |
  Where-Object { $_ -match '^kevinseo\.agent-memory-mcp@' }
```

If nothing is listed, ask the user for approval, then run:

```powershell
code --install-extension KevinSeo.agent-memory-mcp
```

Run the list command again to confirm, then ask the user to reload the window
(**Developer: Reload Window**) so the extension activates. To test a locally
built package instead, the user installs the `.vsix` file
(`code --install-extension <path>.vsix`).

### 3. Ask the user to enable the workspace

Tell the user that **Enable is required** and what it does before they confirm:

- Registers this folder as an enabled project and syncs project metadata and
  recent Git commit metadata (subjects and changed paths).
- Stores everything locally in `~/.agent-memory/memory/memory.sqlite`
  (`AGENT_MEMORY_HOME` overrides the root). The confirmation dialog shows the
  exact location. File-change watching and semantic search are off by default.
- Installs a user-level Copilot hook file, `agent-memory.json` under
  `$COPILOT_HOME/hooks` or `~/.copilot/hooks`. It only acts in enabled
  workspaces and supplies the `project_id` and `session_id` at session start.

Then ask them to:

1. Open **Agent Memory MCP: Enable for Workspace** from the Command Palette or click **Enable for Workspace** in the Activity Bar view.
2. Review the data location and choose **Enable**.
3. **Start a new Copilot chat session** and enable the `agentMemory` MCP server
   if VS Code asks (**MCP: List Servers** shows its state). Sessions that began
   before Enable have no project or session context.

If the command is unavailable and the user explicitly wants a fallback, see
[references/cli-fallback.md](references/cli-fallback.md). It only partially
activates the workspace.

To stop later, the user runs **Agent Memory MCP: Disable for Workspace**. That
keeps stored records; **Manage Memories** edits, expires, deletes, or purges
them. Disable each workspace before uninstalling the extension.

### 4. Verify

Call `agentMemory-get_context` with the `project_id` from the
"Agent Memory MCP context" block injected at session start. If that block is
absent, ask the user to start a new session; open **Agent Memory MCP: Show Dashboard**
for a read-only project view. Report which checks passed, and treat setup
as incomplete until the call succeeds.

### Troubleshooting

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Enable command not in the palette | Extension not installed or not activated; VS Code older than 1.143 | Install, reload the window, check the version |
| "Open at least one local folder." | No local folder open (empty or non-local workspace) | Open one or more local folders |
| No context block in a multi-root workspace | Hook `cwd` is outside any enabled folder | Start the session inside an enabled folder, or pass the enabled folder's `project_id` |
| "Run Enable for Workspace first." | Workspace not enabled | Ask the user to enable it |
| Tools missing after Enable | MCP server not started or enabled for this session | **MCP: List Servers**, then a new session or window reload |
| No context block at session start | Session began before Enable, or the hook file is missing | New session; re-run Enable |
| "Review the existing hook configuration" | A hook file the extension does not own exists | The user reviews that file; do not overwrite it |
| `PROJECT_NOT_ENABLED` | `project_id` is not the active workspace's project, or it was disabled | Use the ID from the context block; re-enable |
| `SESSION_CONTEXT_UNAVAILABLE` on `save_checkpoint` | The `session_id` was not registered by the hook | New session; never invent a session ID |

## Using memory

While the workspace is enabled, VS Code loads the extension's bundled
instructions (the "Agent Memory MCP" instructions). They hold the tool rules, so
follow them and do not restate them here. If they are not in your context
(for example another harness), at least: never store secrets, search before
saving, omit unused optional fields instead of sending `null`, and reuse the
idempotency key when retrying.

What this skill adds:

| User intent | Approach |
| --- | --- |
| "Remember that I prefer ..." | `remember`. Use `scope: user` for preferences across projects and `scope: project` for this workspace only. |
| "Continue the previous work" | `get_context`, then `search_history` by issue key, file path, or description. Verify the result against the current branch, files, and tests before acting. If several work items match, ask which one. |
| "Save a checkpoint" | First confirm what changed, which commands ran, and their results. Then reuse the existing work item (via `search_history`) rather than creating another. |
| "What do you remember?" | `get_context`; summarize and label stale or unverified items. |
| "Forget / delete this" | There is no delete tool. Point the user to **Manage Memories**. |

## Tool workflow

For continuation work:

1. Call `get_context` with the `project_id` and, when useful, `task_hint`.
2. Call `search_history` with an exact issue key or file path for a specific task.
3. Inspect the current branch, changed files, tests, and relevant source before acting.
4. Distinguish verified current evidence from recalled or unverified history.
5. If multiple work items remain plausible, ask the user which one to continue.

Before `remember`:

- Confirm whether it is a `user` preference or a `project` instruction.
- Use `explicit` only for a clear user instruction.
- Use `inferred` and `pending_review` when a preference is inferred rather than directly stated.
- Omit `expires_at` and `valid_from` unless there is an explicit date range.

Before `save_checkpoint`:

- Search for an existing issue key or work item before creating a new title/key.
- Include actual verification rather than claiming success.
- Include only short, factual, actionable `decisions`, `files`, `verification`, and `next_steps`.
- Preserve the original `idempotency_key` when retrying the same checkpoint.

Practical notes:

- Semantic search is off by default, so exact issue keys and distinctive file
  paths find records best; natural-language queries rely on keyword matching.
- Save facts that go stale (paths, settings, branch, environment status) with
  the time observed and their scope.
- When handing a memory to another agent, pass the factual summary, its source
  and time, and the current evidence that confirms or contradicts it. Never pass
  credentials or raw private records.
- Use the session todo/SQL mechanism, not Agent Memory, for short-lived task
  state that will not matter in a later session.

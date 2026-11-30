---
name: agent-memory-usage
description: "Repository-only guide for developing the agent-memory-mcp repository with its own Agent Memory MCP extension: enabling the workspace, recalling work history, remembering preferences, and saving checkpoints while working in this repository. Not shipped in the extension package."
argument-hint: '[memory content or query]'
---

# Agent Memory Usage

## Scope and consent

This skill lives in `.github/skills/` of the agent-memory-mcp repository and is
excluded from the extension package (`.vscodeignore` contains `.github/**`).
It supports contributors working in this repository only. The rules shipped to
users are in `resources/instructions/agent-memory.instructions.md`; keep tool
usage rules there and keep this skill for repository-specific setup and
verification.

Agent Memory is opt-in per workspace. Never install the extension, enable the
workspace, run the CLI fallback, or change hook configuration on your own
initiative. Do these only when the user explicitly asks for memory setup in
this session. When the memory tools are unavailable and setup was not
requested, continue the task without memory and, if relevant, tell the user how
to enable it.

## Purpose

Use Agent Memory for short, actionable, non-sensitive records that must survive
across sessions: durable preferences, confirmed decisions, problem and
resolution history, work procedures, and resumable next steps. Use the session
SQL/todo mechanism for short-lived task state.

## Extension preflight

The published extension identifier is:

`kevinseo.agent-memory-mcp`

Check it before using memory tools:

```powershell
code --list-extensions --show-versions |
  Where-Object { $_ -match '^kevinseo\.agent-memory-mcp@' }
```

If the extension is not installed:

```powershell
code --install-extension kevinseo.agent-memory-mcp
```

Run the install command only after the user has asked for memory setup. The
published extension may differ from the code in this repository; when testing
local changes, the user installs the locally packaged VSIX
(`npm run package:win32` or `npm run package:linux`) instead. After
installation, verify the extension and available MCP tools; do not claim memory
is available until a memory tool responds successfully.

If the extension is installed but its MCP tools are missing or unavailable,
report that the VS Code extension/MCP server must be enabled or reloaded.
Do not substitute another memory service, filesystem notes, or local text
storage unless the user explicitly requests that fallback.

## Workspace enabling

The Agent Memory extension must be enabled for the active local workspace
before project-scoped memory tools can be used. Open exactly one local
workspace folder; remote hosts, containers, WSL, and SSH sessions require the
extension to be installed on the host where the workspace files run.

The extension registers the `agentMemory` MCP server automatically for the
enabled project, passing `AGENT_MEMORY_DB` and `AGENT_MEMORY_PROJECT`. Do not
register or start the server manually for normal use.

The README's **Agent Memory MCP: Enable for Workspace** command performs:

1. workspace-folder validation;
2. review of the resolved local data location, such as
   `$USERPROFILE\.agent-memory\memory\memory.sqlite` on Windows;
3. registration of the folder as an enabled project;
4. project synchronization;
5. MCP hook and server-provider activation.

### Direct UI execution

The VS Code command is registered as `agentMemory.enable` and is titled
**Agent Memory MCP: Enable for Workspace**. It is interactive: it validates
the workspace, asks for database-location confirmation, installs Copilot hooks,
and enables the project.

The agent cannot execute this command directly through the current
`code --install-extension` or general MCP tool surface. Do not claim that
`code --install-extension` or `extensions_reload` enabled the workspace.

When the command is available in the VS Code UI:

1. Ask the user to open the Command Palette.
2. Have the user select **Agent Memory MCP: Enable for Workspace**.
3. Have the user review and confirm the displayed database location.
4. Start a new Copilot session or reload MCP servers when VS Code prompts
   for it.
5. Verify that a memory MCP tool returns a result before storing or reading
   memory.

### CLI fallback

Use the CLI fallback only when the UI command is unavailable and the user
explicitly chooses the database fallback. It is not equivalent to the UI
command: it registers and synchronizes the project, but it does not install
the Copilot hook configuration or provide the UI's database-location
confirmation flow.

Before fallback activation:

1. Resolve and disclose the exact absolute workspace root.
2. Confirm the database path. The default is
   `%USERPROFILE%\.agent-memory\memory\memory.sqlite`; if `AGENT_MEMORY_HOME`
   is set, the data root is that directory instead.
3. Obtain the user's authorization unless the UI confirmation already ran.
4. Confirm that the runtime directory for the **installed extension version**
   (`<data root>\runtime\<version>`) has been prepared. It must contain
   `ready`, `node.exe`/`node`, `src\cli.js`, and `src\mcp-server.js`. Do not
   pick a runtime by modification time; older versions may remain on disk.
5. For a multi-root VS Code window, do not guess a folder. Use the selected
   workspace only after the user or current workspace context identifies it.

Set `$ProjectRoot` to the validated absolute path of the selected workspace:

```powershell
$projectRoot = (Resolve-Path $ProjectRoot).Path
$installed = @(code --list-extensions --show-versions |
  Where-Object { $_ -match '^kevinseo\.agent-memory-mcp@' }) | Select-Object -First 1
if (-not $installed) { throw 'Agent Memory MCP extension is not installed.' }
$version = ($installed -split '@', 2)[1].Trim()

$homeDir = if ($env:USERPROFILE) { $env:USERPROFILE } elseif ($env:HOME) { $env:HOME } else { [Environment]::GetFolderPath([Environment+SpecialFolder]::UserProfile) }
$dataRoot = if ($env:AGENT_MEMORY_HOME) { $env:AGENT_MEMORY_HOME } else { Join-Path $homeDir '.agent-memory' }
$database = Join-Path (Join-Path $dataRoot 'memory') 'memory.sqlite'
$runtime = Join-Path (Join-Path $dataRoot 'runtime') $version
$nodeName = if ($env:OS -eq 'Windows_NT') { 'node.exe' } else { 'node' }
$node = Join-Path $runtime $nodeName
$cli = Join-Path (Join-Path $runtime 'src') 'cli.js'
foreach ($required in @((Join-Path $runtime 'ready'), $node, $cli, (Join-Path (Join-Path $runtime 'src') 'mcp-server.js'))) {
  if (-not (Test-Path $required)) { throw "Runtime is not prepared: missing $required. Reload VS Code so the extension can prepare it." }
}

$json = @{ root = $projectRoot } | ConvertTo-Json -Compress
$env:AGENT_MEMORY_DB = $database
$json | & $node $cli enable

$syncJson = @{
  root = $projectRoot
  collect_git = $true
  retention_days = 30
} | ConvertTo-Json -Compress
$syncJson | & $node $cli sync

# Verify: the exact root must resolve to the same project ID returned by enable.
$json | & $node $cli find
```

The CLI reads one JSON object from stdin and writes one JSON object to stdout;
errors are written to stderr as `{"code","message"}` with a non-zero exit code.
Record the returned project `id` only from this output.

### Activation verification

After enable and sync, verify all applicable facts separately:

- The CLI `enable` response contains the exact root and `enabled:1`.
- A CLI `find` response with the exact root returns the same project ID.
- The runtime has a `ready` marker.
- A new Copilot session or MCP server reload is completed before tool use.
- The `agentMemory` MCP server is listed (VS Code **MCP: List Servers**) and
  running. It is started by the extension with both required environment
  variables: `AGENT_MEMORY_DB` and `AGENT_MEMORY_PROJECT`. If the server is not
  listed, ask the user to reload the window or re-run **Enable for Workspace**;
  do not start `mcp-server.js` by hand as a substitute.
- At least one read tool, preferably `agentMemory-get_context`, responds
  successfully.

Example MCP server environment values:

```text
AGENT_MEMORY_DB=<data root>\memory\memory.sqlite
AGENT_MEMORY_PROJECT=<project-id from the find/enable response>
```

Do not infer the project ID from memory text, workspace-folder names, or the
database's display name. Use the CLI/extension response.

If runtime preparation is missing, if `mcp-server.js` reports
`Project and database configuration are required`, or if MCP tools remain
unavailable after activation, stop and report that the extension or MCP server
must be enabled/reloaded through VS Code. Do not continue by inventing project
IDs, copying runtime files, or substituting another storage implementation.

The CLI `enable` and `sync` commands do not establish:

- MCP server `AGENT_MEMORY_PROJECT` configuration;
- the Copilot session hook file;
- MCP tool availability in the current Copilot session.

Report fallback activation as partial until a memory read tool succeeds.

## Memory usage

Tool usage rules (project and session IDs, `remember`, `save_checkpoint`,
duplicate checks, verification, and reporting) are defined once in
`resources/instructions/agent-memory.instructions.md`. Do not restate them
here. Additional rules for this repository:

- Take `project_id` only from the active Agent Memory context or the
  CLI/extension response; never invent identifiers.
- To continue prior work, call `agentMemory-get_context`, then
  `agentMemory-search_history` by issue key, file path, or description, and
  reconcile the result with the current branch, files, and tests. Ask only when
  missing information changes the next action.
- For facts that go stale (workspace paths, settings, branch revisions,
  environment status), include the observed time or scope when saving.
- In a handoff to another agent, pass the factual summary, source
  session/time, and current evidence that confirms or contradicts it; never
  pass credentials or raw private records.
- Report unresolved or unverified information when summarizing a saved record.

## Repository verification

When a checkpoint concerns changes to this repository, record only commands
that were actually run, for example `npm test` (`node --test tests/*.test.js`),
and the commit observed. The semantic-search test is skipped when the local
model is absent; report it as skipped, not passed.
# CLI fallback for enabling a workspace

Use this only when the user explicitly asks for it because the
**Agent Memory MCP: Enable for Workspace** command is unavailable. It is
**partial** activation: it registers and synchronizes the project, but it does
not install the Copilot hook file, does not start the MCP server, and does not
show the UI's data-location confirmation.

## Before running

1. Resolve and disclose the exact absolute workspace root (one local folder;
   never guess in a multi-root window).
2. Disclose the database path: `<data root>\memory\memory.sqlite`, where the
   data root is `AGENT_MEMORY_HOME` if set, otherwise `~/.agent-memory`.
3. Obtain the user's explicit authorization, because the script writes to the
   user's database.
4. The runtime for the **installed extension version**
   (`<data root>\runtime\<version>`) must already exist. It contains `ready`,
   `node.exe`/`node`, `src\cli.js`, and `src\mcp-server.js`. The extension
   prepares it on activation; if it is missing, ask the user to reload VS Code.
   Never pick a runtime by modification time, and never copy runtime files by
   hand.

## Script

Set `$ProjectRoot` to the validated absolute workspace path first.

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

# The exact root must resolve to the same project ID returned by enable.
$json | & $node $cli find
```

The CLI reads one JSON object from stdin and writes one JSON object to stdout.
Errors go to stderr as `{"code","message"}` with a non-zero exit code. Take the
project `id` only from this output; never infer it from folder or database
names.

## After running

Check each item separately and report the activation as partial until the last
one succeeds:

- `enable` returned the exact root with `enabled:1`, and `find` returned the
  same project `id`.
- The user reloaded the window or started a new Copilot session, and the
  extension started the `agentMemory` MCP server (**MCP: List Servers**). The
  extension passes `AGENT_MEMORY_DB` and `AGENT_MEMORY_PROJECT` itself; do not
  start `mcp-server.js` by hand.
- `agentMemory-get_context` responds successfully.

If `mcp-server.js` reports `Project and database configuration are required`,
or the tools stay unavailable, stop and ask the user to re-run **Enable for
Workspace** from the Command Palette. Do not invent project IDs or use another
storage mechanism.

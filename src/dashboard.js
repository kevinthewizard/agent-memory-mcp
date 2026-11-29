'use strict';

const crypto = require('node:crypto');
const vscode = require('vscode');

function dashboardHtml(webview, extensionUri) {
  const nonce = crypto.randomBytes(18).toString('base64');
  const stylesheet = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'resources','dashboard.css'));
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'resources','dashboard.js'));
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${stylesheet}">
  <title>Agent Memory MCP</title>
</head>
<body>
  <main class="shell">
    <header class="header">
      <div><p class="eyebrow">AGENT MEMORY MCP</p><h1 id="project">Project</h1><p class="subtitle">Memory and work history</p></div>
      <div class="header-actions"><button id="refresh" class="secondary">Refresh</button><button id="manage" class="primary">Manage memories</button></div>
    </header>
    <p id="notice" class="notice" role="status" hidden></p>
    <section class="metrics" aria-label="Project overview">
      <div class="metric"><span>Active memories</span><strong id="active-count">—</strong><small id="pending-count"></small></div>
      <div class="metric"><span>Open work items</span><strong id="work-count">—</strong><small id="overdue-count"></small></div>
      <div class="metric"><span>Recorded sessions</span><strong id="session-count">—</strong><small id="last-session"></small></div>
    </section>
    <div class="columns">
      <div class="stack">
        <section class="card"><div class="section-heading"><h2>Work status</h2><button id="save" class="text-button">Save checkpoint</button></div><div id="work-list" class="list"></div></section>
        <section class="card"><div class="section-heading"><h2>Recent checkpoints</h2></div><div id="checkpoint-list" class="list"></div></section>
      </div>
      <div class="stack">
        <section class="card"><div class="section-heading"><h2>User memories</h2></div><div id="memory-list" class="list"></div></section>
        <section class="card"><div class="section-heading"><h2>Recent activity</h2></div><div id="activity-list" class="list"></div></section>
      </div>
    </div>
    <footer>Last updated <span id="updated">—</span></footer>
  </main>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

module.exports = { dashboardHtml };

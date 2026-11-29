'use strict';

const crypto = require('node:crypto');
const vscode = require('vscode');

function dashboardHtml(webview, extensionUri) {
  const nonce = crypto.randomBytes(18).toString('base64');
  const stylesheet = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'resources','dashboard.css'));
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'resources','dashboard.js'));
  return `<!DOCTYPE html>
<html lang="ko">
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
      <div><p class="eyebrow">AGENT MEMORY MCP</p><h1 id="project">프로젝트</h1><p class="subtitle">기억과 작업 이력</p></div>
      <div class="header-actions"><button id="refresh" class="secondary">새로고침</button><button id="manage" class="primary">기억 관리</button></div>
    </header>
    <p id="notice" class="notice" role="status" hidden></p>
    <section class="metrics" aria-label="프로젝트 현황">
      <div class="metric"><span>유효한 기억</span><strong id="active-count">—</strong><small id="pending-count"></small></div>
      <div class="metric"><span>진행 중인 작업</span><strong id="work-count">—</strong><small id="overdue-count"></small></div>
      <div class="metric"><span>기록된 세션</span><strong id="session-count">—</strong><small id="last-session"></small></div>
    </section>
    <div class="columns">
      <div class="stack">
        <section class="card"><div class="section-heading"><h2>작업 현황</h2><button id="save" class="text-button">체크포인트 저장</button></div><div id="work-list" class="list"></div></section>
        <section class="card"><div class="section-heading"><h2>최근 체크포인트</h2></div><div id="checkpoint-list" class="list"></div></section>
      </div>
      <div class="stack">
        <section class="card"><div class="section-heading"><h2>사용자 기억</h2></div><div id="memory-list" class="list"></div></section>
        <section class="card"><div class="section-heading"><h2>최근 활동</h2></div><div id="activity-list" class="list"></div></section>
      </div>
    </div>
    <footer>마지막 갱신 <span id="updated">—</span></footer>
  </main>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

module.exports = { dashboardHtml };

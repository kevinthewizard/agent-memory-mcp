'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vscode = require('vscode');

exports.run = async function () {
  const extension = vscode.extensions.getExtension('agent-memory.agent-memory-mcp');
  assert.ok(extension);
  await extension.activate();
  await vscode.commands.executeCommand('agentMemory.dashboard');
  await vscode.commands.executeCommand('agentMemory.dashboard');
  let dashboards = [];
  for (let attempt = 0; attempt < 30 && !dashboards.length; attempt++) {
    await new Promise(resolve => setTimeout(resolve,100));
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs);
    dashboards = tabs.filter(tab => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith('agentMemoryDashboard'));
  }
  if (process.env.AGENT_TEST_RESULT) {
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).map(tab => ({label:tab.label,viewType:tab.input?.viewType,type:tab.input?.constructor?.name}));
    fs.writeFileSync(process.env.AGENT_TEST_RESULT,JSON.stringify({workspace:vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,tabs}));
  }
  assert.equal(dashboards.length,1,'대시보드를 반복해서 열어도 탭은 하나여야 합니다.');
  if (process.env.AGENT_TEST_HOOK_FILE) {
    const hooks=JSON.parse(fs.readFileSync(process.env.AGENT_TEST_HOOK_FILE,'utf8')).hooks;
    for (const event of ['sessionStart','agentStop','preCompact','sessionEnd']) assert.match(hooks[event][0].powershell,/runtime[\\/]0\.1\.1[\\/]/);
  }
  if (process.env.AGENT_TEST_RESULT) fs.writeFileSync(process.env.AGENT_TEST_RESULT,'dashboard webview passed');
};

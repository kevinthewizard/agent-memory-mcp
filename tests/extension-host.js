'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vscode = require('vscode');

exports.run = async function () {
  const extension = vscode.extensions.getExtension('agent-memory.agent-memory-mcp');
  assert.ok(extension, '확장이 검색되어야 합니다.');
  await extension.activate();
  assert.equal(extension.isActive,true);
  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes('agentMemory.enable'));
  assert.ok(commands.includes('agentMemory.manage'));
  assert.ok(commands.includes('agentMemory.importHistory'));
  assert.ok(commands.includes('agentMemory.dashboard'));
  assert.ok(!commands.includes('agentMemory.status'));
  if (process.env.AGENT_TEST_RESULT) fs.writeFileSync(process.env.AGENT_TEST_RESULT,'passed');
  console.log('Agent Memory MCP extension activation passed');
};

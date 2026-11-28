'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vscode = require('vscode');

exports.run = async function () {
  const extension = vscode.extensions.getExtension('lupa-platform.lupa-memory');
  assert.ok(extension, '확장이 검색되어야 합니다.');
  await extension.activate();
  assert.equal(extension.isActive,true);
  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes('lupaMemory.enable'));
  assert.ok(commands.includes('lupaMemory.manage'));
  assert.ok(commands.includes('lupaMemory.importHistory'));
  if (process.env.LUPA_TEST_RESULT) fs.writeFileSync(process.env.LUPA_TEST_RESULT,'passed');
  console.log('LUPA Memory extension activation passed');
};

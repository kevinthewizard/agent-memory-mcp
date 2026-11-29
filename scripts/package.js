'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const targets = { win32: 'win32-x64', linux: 'linux-x64' };
if (process.arch !== 'x64' || !targets[process.platform]) {
  throw new Error('Package on a Windows x64 or Linux x64 host.');
}
const cli = require.resolve('@vscode/vsce/vsce');
const result = spawnSync(process.execPath, [cli, 'package', '--target', targets[process.platform]], { stdio: 'inherit', cwd: path.join(__dirname, '..') });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

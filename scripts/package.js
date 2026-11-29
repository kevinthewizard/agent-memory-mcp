'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const targets = { win32: 'win32-x64', linux: 'linux-x64' };
if (process.arch !== 'x64') {
  throw new Error('Package on an x64 Windows or Linux host.');
}
const targetArg = process.argv.find(arg => arg.startsWith('--target='));
const target = targetArg ? targetArg.slice('--target='.length) : targets[process.platform];
const hostTargets = {win32:'win32-x64',linux:'linux-x64'};
if (!target || !Object.values(hostTargets).includes(target)) {
  throw new Error('Target must be win32-x64 or linux-x64.');
}
if (hostTargets[process.platform] !== target) {
  throw new Error(`Build ${target} on the matching ${target.startsWith('win32') ? 'Windows' : 'Linux'} x64 host.`);
}
const cli = require.resolve('@vscode/vsce/vsce');
const root = path.join(__dirname, '..');
const npmCli = process.env.npm_execpath;
function run(command,args) {
  const result = spawnSync(command,args,{stdio:'inherit',cwd:root});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
}
try {
  const result = spawnSync(process.execPath,[cli,'package','--target',target],{stdio:'inherit',cwd:root});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (!npmCli) throw new Error('npm CLI path is unavailable');
  run(process.execPath,[npmCli,'ci']);
}

'use strict';
// Run on the target OS after npm ci: native dependencies must match the target.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..', 'runtime');
async function download(url, destination, hash) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!response.ok) throw new Error(`Download failed: ${url}: ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (crypto.createHash('sha256').update(data).digest('hex') !== hash.toLowerCase()) throw new Error(`SHA-256 mismatch: ${url}`);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, data);
}
async function main() {
  if (process.arch !== 'x64' || !['win32','linux'].includes(process.platform)) throw new Error('Build on Windows x64 or Linux x64 for the corresponding target.');
  await fs.mkdir(root, { recursive: true });
  if (process.platform === 'win32') {
    await download('https://nodejs.org/dist/v22.15.1/win-x64/node.exe', path.join(root, 'node.exe'), 'b3191cc083480282f1edaa3324002c320704a00d7564cf1f7c48b610d1c060b6');
  } else {
    const archive = path.join(root, 'node.tar.gz');
    await download('https://nodejs.org/dist/v22.15.1/node-v22.15.1-linux-x64.tar.gz', archive, 'f4b8eec683708acb1a2a73c7182ba2de5466a5dd5f705934a0830903df28821c');
    execFileSync('tar', ['-xzf', archive, '-C', root, '--strip-components=2', 'node-v22.15.1-linux-x64/bin/node']);
    await fs.chmod(path.join(root,'node'), 0o755);
    await fs.unlink(archive);
  }
  await fs.rm(path.join(root,'node_modules'),{recursive:true,force:true});
  const projectRoot = path.join(__dirname,'..');
  const lock = JSON.parse(await fs.readFile(path.join(projectRoot,'package-lock.json'),'utf8'));
  for (const [key, metadata] of Object.entries(lock.packages || {})) {
    if (!key.startsWith('node_modules/') || metadata.dev) continue;
    if (key === 'node_modules/onnxruntime-web' ||
        key.startsWith('node_modules/sharp') ||
        key.startsWith('node_modules/@img')) continue;
    const source = path.join(projectRoot,key);
    const destination = path.join(root,key);
    try {
      await fs.cp(source,destination,{recursive:true});
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const onnxRoot = path.join(root,'node_modules','onnxruntime-node','bin','napi-v6');
  for (const platform of ['darwin','linux','win32']) {
    if (platform === process.platform) continue;
    await fs.rm(path.join(onnxRoot,platform),{recursive:true,force:true});
  }
  if (process.platform === 'win32') await fs.rm(path.join(onnxRoot,'win32','arm64'),{recursive:true,force:true});
  await fs.rm(path.join(root,'model'),{recursive:true,force:true});
}
main().catch(error => { console.error(error); process.exitCode = 1; });

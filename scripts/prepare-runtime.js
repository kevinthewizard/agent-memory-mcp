'use strict';
// Run on the target OS after npm ci: native dependencies must match the target.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..', 'runtime');
const model = 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900';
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
  for (const [file, hash] of Object.entries({
    'config.json':'05b570bff786faa5c4604152aa16f19f77ed6dfc31e47dd0f3dd987078693ac7',
    'tokenizer.json':'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441',
    'tokenizer_config.json':'3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2',
    'special_tokens_map.json':'06e405a36dfe4b9604f484f6a1e619af1a7f7d09e34a8555eb0b77b66318067f',
    'onnx/model_quantized.onnx':'66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc'
  })) await download(`${model}/${file}`, path.join(root,'model',file), hash);
}
main().catch(error => { console.error(error); process.exitCode = 1; });

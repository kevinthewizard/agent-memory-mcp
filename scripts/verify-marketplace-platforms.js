'use strict';

const version = process.argv[2];
const publisher = 'KevinSeo';
const extension = 'agent-memory-mcp';
const targets = ['win32-x64', 'linux-x64'];
const attempts = 20;

async function query() {
  const body = {
    filters: [{ criteria: [{ filterType: 7, value: `${publisher}.${extension}` }], direction: 2, pageSize: 100, pageNumber: 1, sortBy: 0, sortOrder: 0 }],
    assetTypes: [],
    flags: 9143
  };
  const response = await fetch(`https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery?api-version=7.1-preview.1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`Marketplace query failed: ${response.status}`);
  const result = await response.json();
  return result.results?.[0]?.extensions?.[0];
}

async function main() {
  if (!version) throw new Error('Version argument is required.');
  let found;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      found = await query();
      const targetsFound = new Set((found?.versions || []).filter(item => item.version === version).map(item => item.targetPlatform));
      const missing = targets.filter(target => !targetsFound.has(target));
      if (!missing.length) {
        console.log(`Marketplace verified ${publisher}.${extension} ${version}: ${targets.join(', ')}`);
        return;
      }
      console.log(`Marketplace indexing attempt ${attempt}/${attempts}; missing: ${missing.join(', ')}`);
    } catch (error) {
      console.log(`Marketplace verification attempt ${attempt}/${attempts}: ${error.message}`);
    }
    await new Promise(resolve => setTimeout(resolve, 30000));
  }
  throw new Error(`Marketplace did not expose ${targets.join(' and ')} for ${publisher}.${extension} ${version}.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

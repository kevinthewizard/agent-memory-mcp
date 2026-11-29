'use strict';

const core = require('./core');

let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { data += chunk; });
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(data);
    const db = core.open(process.env.AGENT_MEMORY_DB);
    const result = core.runHook(db, process.argv[2], input);
    db.close();
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    console.error(`Agent Memory MCP hook: ${error.message}`);
    process.stdout.write('{}');
  }
});

'use strict';

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const core = require('./core');

function parseAllowedProjects() {
  const ids = new Set();
  if (process.env.AGENT_MEMORY_PROJECTS) {
    try {
      const parsed = JSON.parse(process.env.AGENT_MEMORY_PROJECTS);
      if (Array.isArray(parsed)) {
        for (const id of parsed) if (typeof id === 'string' && id.trim()) ids.add(id.trim());
      }
    } catch {
      for (const id of process.env.AGENT_MEMORY_PROJECTS.split(',')) if (id.trim()) ids.add(id.trim());
    }
  }
  if (process.env.AGENT_MEMORY_PROJECT && process.env.AGENT_MEMORY_PROJECT.trim()) {
    ids.add(process.env.AGENT_MEMORY_PROJECT.trim());
  }
  return ids;
}

async function main() {
  const allowedProjects = parseAllowedProjects();
  if (!process.env.AGENT_MEMORY_DB || !allowedProjects.size) throw new Error('Project and database configuration are required.');
  const db = core.open(process.env.AGENT_MEMORY_DB);
  let semantic;
  try { semantic = require('./semantic').createSemantic(db,Array.from(allowedProjects),process.env.AGENT_MEMORY_MODEL); }
  catch (error) { console.error(`Agent Memory MCP model: ${error.message}`); semantic = require('./semantic').createSemantic(db,Array.from(allowedProjects)); }
  semantic.schedule();
  const server = new McpServer({ name: 'agentMemory', version: '1.1.0' });
  const projectId = z.string().uuid();
  const optionalDate = z.preprocess(value => value == null || value === '' ? undefined : value, z.string().optional());
  const optionalId = z.preprocess(value => value == null || value === '' ? undefined : value, z.string().uuid().optional());
  const optionalText = z.preprocess(value => value == null || value === '' ? undefined : value, z.string().optional());
  const optionalStatus = z.preprocess(value => value == null || value === '' ? undefined : value, z.enum(['open','in_progress','done']).optional());
  const optionalArray = z.preprocess(value => value == null ? undefined : value, z.array(z.unknown()).optional());
  function handle(fn) {
    return async args => {
      try {
        if (!allowedProjects.has(args.project_id)) throw new core.MemoryError('PROJECT_NOT_ENABLED', 'This project is not the active workspace project.');
        const normalized = {...args};
        for (const field of ['expires_at','valid_from','supersedes_id','session_id','work_item_id','issue_key','title','due_at','status','decisions','files','verification','next_steps']) {
          if (normalized[field] == null || normalized[field] === '') delete normalized[field];
        }
        const result = await fn(normalized);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code:error.code || 'STORAGE_UNAVAILABLE', message:error.message }) }] };
      }
    };
  }
  server.registerTool('get_context', { description:'Retrieve active user instructions and project work history.', inputSchema:{ project_id:projectId, task_hint:z.string().optional() } }, handle(args => core.context(db,args.project_id,args.task_hint)));
  server.registerTool('search_history', { description:'Search checkpoints by issue key, work description, or file path.', inputSchema:{ project_id:projectId, query:z.string().min(1), issue_key:z.string().optional(), limit:z.number().int().min(1).max(50).optional() } }, handle(async args => {
    const found=core.search(db,args);
    semantic.schedule(args.project_id);
    const semanticHits=await semantic.search(args.query,args.project_id);
    if (semanticHits.length) {
      const ids=new Set(found.results.map(row=>row.id));
      for (const hit of semanticHits.filter(hit=>hit.type==='checkpoint' && hit.score>=0.35 && !ids.has(hit.id))) {
        const row=db.prepare('SELECT c.*,w.issue_key,w.title,w.status,w.due_at FROM checkpoints c JOIN work_items w ON w.id=c.work_item_id WHERE c.id=? AND c.project_id=?').get(hit.id,args.project_id);
        if(row) found.results.push({...row,semantic_score:hit.score});
      }
      for (const hit of semanticHits.filter(hit=>hit.type==='memory' && hit.score>=0.35 && !ids.has(hit.id))) {
        const stamp=new Date().toISOString();
        const row=db.prepare("SELECT * FROM memories WHERE id=? AND status='active' AND (project_id=? OR scope='user') AND (valid_from IS NULL OR valid_from<=?) AND (expires_at IS NULL OR expires_at>?)").get(hit.id,args.project_id,stamp,stamp);
        if(row) found.results.push({...row,record_type:'memory',semantic_score:hit.score});
      }
      found.results=found.results.slice(0,args.limit || 10);
      found.mode='exact/fts5/semantic';
    }
    return found;
  }));
  server.registerTool('remember', { description:'Store a user preference or time-limited instruction. Omit expires_at and valid_from for durable memories.', inputSchema:{ project_id:projectId, kind:z.enum(['preference','instruction']), text:z.string().min(1), scope:z.enum(['user','project']), source_type:z.enum(['explicit','inferred']), session_id:optionalId, valid_from:optionalDate, expires_at:optionalDate, supersedes_id:optionalId } }, handle(args => { const result=core.remember(db,args); semantic.schedule(args.project_id); return result; }));
  server.registerTool('save_checkpoint', { description:'Save work decisions, verification, and next steps. Work-item fields are optional: existing work_item_id takes priority; otherwise issue_key and title form a work item, or title/summary creates a stable checkpoint work item. Reuse the same idempotency_key when retrying.', inputSchema:{ project_id:projectId, work_item_id:optionalId, issue_key:optionalText, title:optionalText, session_id:z.string().uuid(), summary:z.string().min(1), decisions:optionalArray, files:optionalArray, verification:optionalArray, next_steps:optionalArray, idempotency_key:z.string().uuid(), due_at:optionalDate, status:optionalStatus } }, handle(args => { const result=core.checkpoint(db,args); semantic.schedule(args.project_id); return result; }));
  await server.connect(new StdioServerTransport());
}
main().catch(error => { console.error(error); process.exitCode = 1; });

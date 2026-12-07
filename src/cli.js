'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const core = require('./core');

function readInput() { const value = fs.readFileSync(0,'utf8'); return value ? JSON.parse(value) : {}; }
function sync(db, root, collectGit = true, retentionDays = 30) {
  const p = core.findByCwd(db, root);
  if (!p) throw new core.MemoryError('PROJECT_NOT_ENABLED', 'Enable the workspace first.');
  const stamp = core.now();
  const ignored = new Set(['.git','node_modules','dist','build','.next','coverage']);
  const dirs = fs.readdirSync(root,{withFileTypes:true}).filter(e => e.isDirectory() && !ignored.has(e.name)).map(e => e.name).sort();
  const manifests = ['package.json','CMakeLists.txt','pyproject.toml','Cargo.toml','go.mod'].filter(f => fs.existsSync(path.join(root,f)));
  const upsert = db.prepare('INSERT INTO project_facts VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,fact_key) DO UPDATE SET value=excluded.value,source_path=excluded.source_path,observed_at=excluded.observed_at');
  db.transaction(() => {
    upsert.run(core.id(),p.id,'directories',JSON.stringify(dirs),'.',stamp);
    upsert.run(core.id(),p.id,'manifests',JSON.stringify(manifests),'.',stamp);
    db.prepare('DELETE FROM observations WHERE observed_at<?').run(new Date(Date.now()-Math.max(1,Number(retentionDays) || 30)*86400000).toISOString());
  })();
  let commits = 0;
  if (!collectGit) return { project:p, directories:dirs, manifests, new_commits:0 };
  let log = '';
  try {
    log = execFileSync('git',['-C',root,'log','-100','--format=%H%x09%cI%x09%s'],{encoding:'utf8',timeout:5000,windowsHide:true});
  } catch {}
  const records = [];
  for (const line of log.split(/\r?\n/)) {
    const [hash,date,...title] = line.split('\t');
    if (!/^[a-f0-9]{40,64}$/i.test(hash || '') || !date) continue;
    const subject = title.join(' ').replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,'[email]').replace(/(?:token|password|secret|api[_-]?key)\s*[:=]\s*\S+/gi,'[sensitive]');
    let files = [];
    try { files = execFileSync('git',['-C',root,'diff-tree','--root','--no-commit-id','--name-only','-r','-z',hash],{encoding:'utf8',timeout:5000,windowsHide:true}).split('\0').filter(Boolean).slice(0,200); } catch {}
    records.push([p.id,hash,date,subject,JSON.stringify(files),stamp]);
  }
  const insert = db.prepare('INSERT OR IGNORE INTO commits VALUES(?,?,?,?,?,?)');
  db.transaction(() => { for (const record of records) commits += insert.run(...record).changes; })();
  return { project:p, directories:dirs, manifests, new_commits:commits };
}
function main() {
  const args = readInput();
  const db = core.open(process.env.AGENT_MEMORY_DB);
  let result;
  switch (process.argv[2]) {
    case 'enable': result = core.enable(db,args.root); break;
    case 'find': result = core.findByCwd(db,args.root); break;
    case 'disable': {
      const p = core.findByCwd(db,args.root);
      if (p) db.prepare('UPDATE projects SET enabled=0,updated_at=? WHERE id=?').run(core.now(),p.id);
      result = { disabled:!!p, remaining:db.prepare('SELECT COUNT(*) AS count FROM projects WHERE enabled=1').get().count };
      break;
    }
    case 'sync': result = sync(db,args.root,args.collect_git,args.retention_days); break;
    case 'context': result = core.context(db,args.project_id,args.query); break;
    case 'checkpoint': {
      const session = core.startSession(db,args.project_id,args.harness_session_id || `manual:${core.id()}`);
      result = core.checkpoint(db,{ ...args, session_id:session.id });
      break;
    }
    case 'import': {
      core.project(db,args.project_id);
      if (!args.content_hash || !args.summary || !args.title) throw new core.MemoryError('INVALID_INPUT','Import content, summary, and title are required.');
      result = db.transaction(() => {
        const existing = db.prepare('SELECT checkpoint_id FROM import_sources WHERE project_id=? AND content_hash=?').get(args.project_id,args.content_hash);
        if (existing) return {id:existing.checkpoint_id,repeated:true};
        const session = core.startSession(db,args.project_id,`import:${args.content_hash}`);
        const saved = core.checkpoint(db,{project_id:args.project_id,session_id:session.id,issue_key:`IMPORT-${args.content_hash.slice(0,12)}`,title:args.title,summary:args.summary,decisions:[],files:[],verification:[],next_steps:[],idempotency_key:crypto.randomUUID()});
        db.prepare('INSERT INTO import_sources VALUES(?,?,?,?,?)').run(core.id(),args.project_id,args.content_hash,core.now(),saved.id);
        return saved;
      })();
      break;
    }
    case 'fileEvent': {
      const p=core.project(db,args.project_id);
      if (!args.relative_path || path.isAbsolute(args.relative_path) || args.relative_path.split(/[\\/]/).includes('..')) throw new core.MemoryError('INVALID_INPUT','Invalid relative path.');
      db.prepare('INSERT INTO observations VALUES(?,?,?,?,?,?,?,?,?)').run(core.id(),p.id,null,'file:'+args.type,core.now(),null,null,JSON.stringify([args.relative_path]),null);
      result = {ok:true}; break;
    }
    case 'dashboard': {
      core.project(db,args.project_id);
      const stamp = core.now();
      const checkpoints = db.prepare('SELECT c.*,w.title,w.issue_key FROM checkpoints c JOIN work_items w ON w.id=c.work_item_id WHERE c.project_id=? ORDER BY c.created_at DESC LIMIT 10').all(args.project_id);
      const resumableCheckpoints = db.prepare("SELECT c.*,w.title,w.issue_key FROM checkpoints c JOIN work_items w ON w.id=c.work_item_id WHERE c.project_id=? AND w.status!='done' ORDER BY c.created_at DESC LIMIT 10").all(args.project_id);
      const workItems = db.prepare("SELECT * FROM work_items WHERE project_id=? AND status!='done' ORDER BY updated_at DESC LIMIT 30").all(args.project_id);
      const memories = db.prepare("SELECT * FROM memories WHERE (project_id=? OR (scope='user' AND project_id IS NULL)) AND status IN ('active','pending_review') ORDER BY updated_at DESC LIMIT 20").all(args.project_id);
      const resume = resumableCheckpoints[0] ? {
        ...resumableCheckpoints[0],
        decisions: (() => { try { return JSON.parse(resumableCheckpoints[0].decisions || '[]'); } catch { return []; } })(),
        files: (() => { try { return JSON.parse(resumableCheckpoints[0].files || '[]'); } catch { return []; } })(),
        verification: (() => { try { return JSON.parse(resumableCheckpoints[0].verification || '[]'); } catch { return []; } })(),
        next_steps: (() => { try { return JSON.parse(resumableCheckpoints[0].next_steps || '[]'); } catch { return []; } })()
      } : null;
      const missingVerification = resumableCheckpoints.filter(item => {
        try { return JSON.parse(item.verification || '[]').length === 0; } catch { return true; }
      }).length;
      const pendingMemories = db.prepare("SELECT count(*) AS n FROM memories WHERE (project_id=? OR (scope='user' AND project_id IS NULL)) AND status='pending_review'").get(args.project_id).n;
      const overdueWork = db.prepare("SELECT count(*) AS n FROM work_items WHERE project_id=? AND status!='done' AND due_at IS NOT NULL AND due_at<=?").get(args.project_id,stamp).n;
      const expiringSoon = db.prepare("SELECT count(*) AS n FROM memories WHERE (project_id=? OR (scope='user' AND project_id IS NULL)) AND status='active' AND expires_at IS NOT NULL AND expires_at>? AND expires_at<=?").get(args.project_id,stamp,new Date(Date.now()+14*86400000).toISOString()).n;
      result = {
        work_items: workItems,
        sessions: db.prepare('SELECT * FROM sessions WHERE project_id=? ORDER BY started_at DESC LIMIT 20').all(args.project_id),
        observations: db.prepare('SELECT * FROM observations WHERE project_id=? ORDER BY observed_at DESC LIMIT 20').all(args.project_id),
        commits: db.prepare('SELECT * FROM commits WHERE project_id=? ORDER BY committed_at DESC LIMIT 20').all(args.project_id),
        facts: db.prepare('SELECT * FROM project_facts WHERE project_id=?').all(args.project_id),
        memories,
        checkpoints,
        resume,
        attention: {
          pending_memories: pendingMemories,
          overdue_work: overdueWork,
          missing_verification: missingVerification,
          expiring_soon: expiringSoon
        },
        counts: {
          active_memories: db.prepare("SELECT count(*) AS n FROM memories WHERE (project_id=? OR (scope='user' AND project_id IS NULL)) AND status='active' AND (valid_from IS NULL OR valid_from<=?) AND (expires_at IS NULL OR expires_at>?)").get(args.project_id,stamp,stamp).n,
          pending_memories: pendingMemories,
          open_work: db.prepare("SELECT count(*) AS n FROM work_items WHERE project_id=? AND status!='done'").get(args.project_id).n,
          overdue_work: overdueWork,
          attention: pendingMemories + overdueWork + expiringSoon + missingVerification,
          sessions: db.prepare('SELECT count(*) AS n FROM sessions WHERE project_id=?').get(args.project_id).n
        }
      }; break;
    }
    case 'list': core.project(db,args.project_id); result = db.prepare("SELECT * FROM memories WHERE (project_id=? OR scope='user') AND status!='deleted' ORDER BY updated_at DESC").all(args.project_id); break;
    case 'edit': {
      core.project(db,args.project_id);
      const m = db.prepare("SELECT * FROM memories WHERE id=? AND (project_id=? OR scope='user') AND status!='deleted'").get(args.id,args.project_id);
      if (!m) throw new core.MemoryError('NOT_FOUND','Memory not found.');
      db.transaction(() => {
        const text = args.text === undefined ? m.text : args.text.trim();
        if (!text) throw new core.MemoryError('INVALID_INPUT','Memory text is required.');
        const status = args.status || m.status;
        if (!['active','pending_review','superseded','deleted'].includes(status)) throw new core.MemoryError('INVALID_INPUT','Invalid memory status.');
        const expires = args.expires_at === undefined ? m.expires_at : core.validDate(args.expires_at);
        if (expires && m.valid_from && expires <= m.valid_from) throw new core.MemoryError('INVALID_INPUT','Expiration must be after the start time.');
        if (status === 'active' && m.status === 'pending_review' && m.supersedes_id) {
          db.prepare("UPDATE memories SET status='superseded',updated_at=? WHERE id=?").run(core.now(),m.supersedes_id);
          db.prepare('DELETE FROM memory_fts WHERE id=?').run(m.supersedes_id);
          db.prepare("DELETE FROM embeddings WHERE record_type='memory' AND record_id=?").run(m.supersedes_id);
        }
        db.prepare('UPDATE memories SET text=?,status=?,expires_at=?,updated_at=? WHERE id=?').run(text,status,expires,core.now(),m.id);
        if (args.expires_at !== undefined) {
          db.prepare("DELETE FROM timestamp_metadata WHERE record_type='memory' AND record_id=? AND field_name='expires_at'").run(m.id);
          if (args.expires_at) db.prepare('INSERT INTO timestamp_metadata VALUES(?,?,?,?)').run('memory',m.id,'expires_at',args.expires_at);
        }
        db.prepare('DELETE FROM memory_fts WHERE id=?').run(m.id);
        db.prepare("DELETE FROM embeddings WHERE record_type='memory' AND record_id=?").run(m.id);
        db.prepare("DELETE FROM timestamp_metadata WHERE record_type='memory' AND record_id=?").run(m.id);
        if (status !== 'deleted') db.prepare('INSERT INTO memory_fts VALUES(?,?)').run(m.id,text);
      })();
      result = { ok:true }; break;
    }
    case 'purge': {
      core.project(db,args.project_id);
      db.transaction(() => {
        const m = db.prepare("SELECT id FROM memories WHERE id=? AND (project_id=? OR scope='user')").get(args.id,args.project_id);
        if (!m) throw new core.MemoryError('NOT_FOUND','Memory not found.');
        db.prepare('UPDATE memories SET supersedes_id=NULL WHERE supersedes_id=?').run(m.id);
        db.prepare('DELETE FROM memory_fts WHERE id=?').run(m.id);
        db.prepare("DELETE FROM embeddings WHERE record_type='memory' AND record_id=?").run(m.id);
        db.prepare('DELETE FROM memories WHERE id=?').run(m.id);
      })();
      result = { ok:true }; break;
    }
    default: throw new core.MemoryError('INVALID_INPUT','Unknown command.');
  }
  db.close();
  process.stdout.write(JSON.stringify(result));
}
try { main(); } catch (error) { process.stderr.write(JSON.stringify({ code:error.code || 'STORAGE_UNAVAILABLE', message:error.message })); process.exitCode=1; }

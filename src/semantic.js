'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function createSemantic(db, projectId, modelPath) {
  if (!modelPath) return { schedule() {}, async search() { return []; }, status:'disabled' };
  let extractor;
  let running = false;
  let pending = false;
  let error = null;
  const modelId = crypto.createHash('sha256').update(fs.readFileSync(path.join(modelPath,'config.json'))).update(fs.readFileSync(path.join(modelPath,'onnx','model_quantized.onnx'))).digest('hex');
  async function embed(text) {
    if (!extractor) {
      const transformers = require('@huggingface/transformers');
      transformers.env.allowRemoteModels = false;
      extractor = await transformers.pipeline('feature-extraction', modelPath, { local_files_only:true, dtype:'q8' });
    }
    const result = await extractor(text,{pooling:'mean',normalize:true});
    return Array.from(result.data);
  }
  function sources() {
    const memories = db.prepare("SELECT id,text FROM memories WHERE status='active' AND (project_id=? OR scope='user') AND (valid_from IS NULL OR valid_from<=?) AND (expires_at IS NULL OR expires_at>?)").all(projectId,new Date().toISOString(),new Date().toISOString()).map(row => ({...row,type:'memory'}));
    const checkpoints = db.prepare('SELECT c.id,c.summary,c.decisions,c.files,c.next_steps,w.title,w.issue_key FROM checkpoints c JOIN work_items w ON w.id=c.work_item_id WHERE c.project_id=?').all(projectId).map(row => ({ id:row.id,type:'checkpoint',text:[row.issue_key,row.title,row.summary,row.decisions,row.files,row.next_steps].join(' ') }));
    return [...memories,...checkpoints];
  }
  async function reindex() {
    if (running) { pending = true; return; }
    running = true;
    try {
      const get = db.prepare('SELECT content_hash FROM embeddings WHERE record_type=? AND record_id=? AND model_id=?');
      const put = db.prepare('INSERT INTO embeddings VALUES(?,?,?,?,?) ON CONFLICT(record_type,record_id,model_id) DO UPDATE SET content_hash=excluded.content_hash,vector=excluded.vector');
      for (const row of sources()) {
        const hash = crypto.createHash('sha256').update(row.text).digest('hex');
        if (get.get(row.type,row.id,modelId)?.content_hash === hash) continue;
        const vector = await embed(row.text);
        put.run(row.type,row.id,modelId,hash,JSON.stringify(vector));
      }
      error = null;
    } catch (e) { error = e; console.error(`Agent Memory MCP semantic index: ${e.message}`); }
    finally { running = false; if (pending) { pending = false; void reindex(); } }
  }
  return {
    status:'enabled',
    schedule() { void reindex(); },
    async search(query) {
      if (!extractor || error) return [];
      try {
        const vector = await embed(query);
        const lookup = db.prepare('SELECT vector,content_hash FROM embeddings WHERE record_type=? AND record_id=? AND model_id=?');
        return sources().flatMap(row => {
          const saved = lookup.get(row.type,row.id,modelId);
          if (!saved || saved.content_hash !== crypto.createHash('sha256').update(row.text).digest('hex')) return [];
          const values = JSON.parse(saved.vector);
          if (values.length !== vector.length) return [];
          let score = 0;
          for (let i=0;i<vector.length;i++) score += vector[i] * values[i];
          return [{type:row.type,id:row.id,score}];
        }).sort((a,b)=>b.score-a.score).slice(0,10);
      } catch (e) { console.error(`Agent Memory MCP semantic search: ${e.message}`); return []; }
    }
  };
}
module.exports = { createSemantic };

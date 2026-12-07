'use strict';

const vscode = acquireVsCodeApi();
const byId = id => document.getElementById(id);
const date = value => {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short'}).format(parsed);
};
const text = (element,value) => { element.textContent = value == null ? '' : String(value); };

function row(title, badge, meta, detail, attention = false) {
  const container = document.createElement('article');
  container.className = 'row';
  const top = document.createElement('div'); top.className = 'row-top';
  const heading = document.createElement('span'); heading.className = 'row-title'; text(heading,title);
  const label = document.createElement('span'); label.className = attention ? 'badge attention' : 'badge'; text(label,badge);
  top.append(heading,label); container.append(top);
  if (meta) { const line=document.createElement('div'); line.className='row-meta'; text(line,meta); container.append(line); }
  if (detail) { const line=document.createElement('p'); line.className='row-detail'; text(line,detail); container.append(line); }
  return container;
}

function fill(id, rows, empty) {
  const container=byId(id); container.replaceChildren();
  if (!rows.length) { const message=document.createElement('p'); message.className='empty'; text(message,empty); container.append(message); return; }
  container.append(...rows);
}

function render(data) {
  data=data || {};
  const project=data.project || {display_name:'Project'};
  const counts={active_memories:0,pending_memories:0,open_work:0,overdue_work:0,attention:0,...(data.counts || {})};
  const work_items=Array.isArray(data.work_items)?data.work_items:[];
  const checkpoints=Array.isArray(data.checkpoints)?data.checkpoints:[];
  const memories=Array.isArray(data.memories)?data.memories:[];
  const resume=data.resume || null;
  const attention=data.attention || {pending_memories:0,overdue_work:0,missing_verification:0,expiring_soon:0};
  text(byId('project'),project.display_name);
  text(byId('active-count'),counts.active_memories);
  text(byId('pending-count'),counts.pending_memories ? `${counts.pending_memories} pending review` : 'No pending reviews');
  text(byId('work-count'),counts.open_work);
  text(byId('overdue-count'),counts.overdue_work ? `${counts.overdue_work} overdue` : 'None overdue');
  text(byId('attention-count'),counts.attention || 0);
  const attentionDetails=[];
  if (attention.pending_memories) attentionDetails.push(`${attention.pending_memories} pending memory`);
  if (attention.overdue_work) attentionDetails.push(`${attention.overdue_work} overdue`);
  if (attention.expiring_soon) attentionDetails.push(`${attention.expiring_soon} expiring`);
  text(byId('attention-detail'),attentionDetails.join(' · ') || 'Nothing needs attention');
  const stepText = value => value?.detail || value?.summary || value?.status || (typeof value === 'string' ? value : '');
  if (resume) {
    const next = (resume.next_steps || []).map(stepText).filter(Boolean).join(' · ');
    const verification = (resume.verification || []).map(stepText).filter(Boolean).join(' · ');
    const meta=[resume.issue_key,date(resume.created_at),resume.branch,resume.head_commit ? resume.head_commit.slice(0,8) : ''].filter(Boolean).join(' · ');
    const detail=[resume.summary,next ? `Next: ${next}` : '',verification ? `Verification: ${verification}` : ''].filter(Boolean).join('\n');
    fill('resume-list',[row(resume.title || resume.issue_key,'Resume',meta,detail)],'No checkpoint saved.');
    byId('continue').disabled=false;
  } else {
    fill('resume-list',[],'No checkpoint saved.');
    byId('continue').disabled=true;
  }
  const status = {open:'Open',in_progress:'In progress',done:'Done'};
  fill('work-list',work_items.slice(0,8).map(item => {
    const overdue=item.status !== 'done' && item.due_at && new Date(item.due_at).getTime()<=Date.now();
    return row(item.title,overdue?'Overdue':(status[item.status] || item.status),[item.issue_key,item.due_at ? `Due ${date(item.due_at)}` : ''].filter(Boolean).join(' · '),'',overdue);
  }),'No work items saved.');
  fill('checkpoint-list',checkpoints.slice(0,5).map(item=>row(item.title,item.issue_key,date(item.created_at),item.summary)),'No checkpoints saved.');
  const attentionRows=[];
  if (attention.pending_memories) attentionRows.push(row(`${attention.pending_memories} memory review${attention.pending_memories === 1 ? '' : 's'} pending`,'Review','','Approve or edit pending memories.',true));
  if (attention.overdue_work) attentionRows.push(row(`${attention.overdue_work} overdue work item${attention.overdue_work === 1 ? '' : 's'}`,'Overdue','','Update the deadline or complete the work.',true));
  if (attention.expiring_soon) attentionRows.push(row(`${attention.expiring_soon} memory${attention.expiring_soon === 1 ? '' : 's'} expire within 14 days`,'Expiring','','Review validity and renewal.'));
  if (attention.missing_verification) attentionRows.push(row(`${attention.missing_verification} checkpoint${attention.missing_verification === 1 ? '' : 's'} lack verification`,'Verify','','Record current test or validation results.',true));
  fill('attention-list',attentionRows,'Nothing needs attention.');
  fill('memory-list',memories.slice(0,7).map(item=>{
    const expired=item.expires_at && new Date(item.expires_at).getTime()<=Date.now();
    const future=item.valid_from && new Date(item.valid_from).getTime()>Date.now();
    const label=item.status === 'pending_review' ? 'Pending review' : expired ? 'Expired' : future ? 'Scheduled' : 'Active';
    const meta=[item.scope === 'user' ? 'User' : 'Project',item.kind === 'preference' ? 'Preference' : 'Instruction',item.expires_at ? `Expires ${date(item.expires_at)}` : ''].filter(Boolean).join(' · ');
    return row(item.text,label,meta,'',item.status === 'pending_review');
  }),'No memories saved.');
  text(byId('updated'),date(data.updated_at));
  byId('notice').hidden=true;
}

window.addEventListener('message',event=>{
  if (event.data.type === 'data') render(event.data.data);
  if (event.data.type === 'error') { text(byId('notice'),event.data.message); byId('notice').hidden=false; }
});
byId('refresh').addEventListener('click',()=>vscode.postMessage({command:'refresh'}));
byId('continue').addEventListener('click',()=>vscode.postMessage({command:'continue'}));
byId('manage').addEventListener('click',()=>vscode.postMessage({command:'manage'}));
byId('save').addEventListener('click',()=>vscode.postMessage({command:'save'}));
vscode.postMessage({command:'ready'});

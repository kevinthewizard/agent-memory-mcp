'use strict';

const vscode = acquireVsCodeApi();
const byId = id => document.getElementById(id);
const date = value => {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short'}).format(parsed);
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
  const { project, counts, work_items, checkpoints, memories, sessions, commits, observations }=data;
  text(byId('project'),project.display_name);
  text(byId('active-count'),counts.active_memories);
  text(byId('pending-count'),counts.pending_memories ? `검토 대기 ${counts.pending_memories}건` : '검토 대기 없음');
  text(byId('work-count'),counts.open_work);
  text(byId('overdue-count'),counts.overdue_work ? `기한 경과 ${counts.overdue_work}건` : '기한 경과 없음');
  text(byId('session-count'),counts.sessions);
  text(byId('last-session'),sessions[0] ? `최근 ${date(sessions[0].started_at)}` : '기록 없음');
  const status = {open:'대기',in_progress:'진행 중',done:'완료'};
  fill('work-list',work_items.slice(0,8).map(item => {
    const overdue=item.status !== 'done' && item.due_at && new Date(item.due_at).getTime()<=Date.now();
    return row(item.title,overdue?'기한 경과':(status[item.status] || item.status),[item.issue_key,item.due_at ? `기한 ${date(item.due_at)}` : ''].filter(Boolean).join(' · '),'',overdue);
  }),'저장된 작업이 없습니다.');
  fill('checkpoint-list',checkpoints.slice(0,5).map(item=>row(item.title,item.issue_key,date(item.created_at),item.summary)),'저장된 체크포인트가 없습니다.');
  fill('memory-list',memories.slice(0,7).map(item=>{
    const expired=item.expires_at && new Date(item.expires_at).getTime()<=Date.now();
    const future=item.valid_from && new Date(item.valid_from).getTime()>Date.now();
    const label=item.status === 'pending_review' ? '검토 대기' : expired ? '만료' : future ? '적용 전' : '유효';
    const meta=[item.scope === 'user' ? '사용자' : '프로젝트',item.kind === 'preference' ? '선호' : '지시',item.expires_at ? `만료 ${date(item.expires_at)}` : ''].filter(Boolean).join(' · ');
    return row(item.text,label,meta,'',item.status === 'pending_review');
  }),'저장된 기억이 없습니다.');
  const activities=[...sessions.map(item=>({time:item.started_at,title:'세션 시작',detail:item.end_reason ? `종료 · ${item.end_reason}` : '진행 중'})),...commits.map(item=>({time:item.committed_at,title:item.subject,detail:item.commit_hash.slice(0,8)})),...observations.map(item=>({time:item.observed_at,title:item.event_type.startsWith('file:') ? '파일 변경' : '세션 기록',detail:item.event_type}))].sort((a,b)=>String(b.time).localeCompare(String(a.time))).slice(0,7);
  fill('activity-list',activities.map(item=>row(item.title,'',date(item.time),item.detail)),'기록된 활동이 없습니다.');
  text(byId('updated'),date(data.updated_at));
  byId('notice').hidden=true;
}

window.addEventListener('message',event=>{
  if (event.data.type === 'data') render(event.data.data);
  if (event.data.type === 'error') { text(byId('notice'),event.data.message); byId('notice').hidden=false; }
});
byId('refresh').addEventListener('click',()=>vscode.postMessage({command:'refresh'}));
byId('manage').addEventListener('click',()=>vscode.postMessage({command:'manage'}));
byId('save').addEventListener('click',()=>vscode.postMessage({command:'save'}));
vscode.postMessage({command:'ready'});

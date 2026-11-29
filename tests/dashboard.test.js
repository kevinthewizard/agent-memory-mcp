'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

test('대시보드는 사용자 텍스트를 안전하게 표시하고 버튼 명령을 전달한다', () => {
  const ids=['project','notice','active-count','pending-count','work-count','overdue-count','session-count','last-session','work-list','checkpoint-list','memory-list','activity-list','updated','refresh','manage','save'];
  const dom=new JSDOM(ids.map(id=>`<div id="${id}"></div>`).join(''),{runScripts:'outside-only'});
  const messages=[];
  dom.window.acquireVsCodeApi=()=>({postMessage:message=>messages.push(message.command)});
  dom.window.eval(fs.readFileSync(path.join(__dirname,'..','resources','dashboard.js'),'utf8'));
  dom.window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'data',data:{
    project:{display_name:'AGENT'},
    counts:{active_memories:1,pending_memories:1,open_work:1,overdue_work:1,sessions:1},
    work_items:[{title:'<img src=x onerror=alert(1)>',issue_key:'AGENT-217',status:'open',due_at:'2020-01-01T00:00:00Z'}],
    checkpoints:[{title:'작업',issue_key:'AGENT-217',summary:'요약',created_at:'2026-01-01T00:00:00Z'}],
    memories:[{text:'한국어 선호',scope:'user',kind:'preference',status:'pending_review'}],
    sessions:[{started_at:'2026-01-03T00:00:00Z',end_reason:null}],commits:[],observations:[{observed_at:'2026-01-02T00:00:00Z',event_type:'agentStop'}],updated_at:'2026-01-01T00:00:00Z'
  }}}));
  assert.equal(dom.window.document.getElementById('project').textContent,'AGENT');
  assert.match(dom.window.document.getElementById('work-list').textContent,/Overdue/);
  assert.match(dom.window.document.getElementById('work-list').textContent,/<img/);
  assert.equal(dom.window.document.querySelector('img'),null);
  assert.match(dom.window.document.getElementById('memory-list').textContent,/Pending review/);
  assert.doesNotMatch(dom.window.document.getElementById('activity-list').textContent,/agentStop|Session activity|Session started/);
  for (const id of ['refresh','manage','save']) dom.window.document.getElementById(id).click();
  assert.deepEqual(messages,['ready','refresh','manage','save']);
  dom.window.close();
});

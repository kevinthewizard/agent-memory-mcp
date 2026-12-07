'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

test('대시보드는 사용자 텍스트를 안전하게 표시하고 버튼 명령을 전달한다', () => {
  const ids=['project','notice','active-count','pending-count','work-count','overdue-count','attention-count','attention-detail','resume-list','work-list','checkpoint-list','attention-list','memory-list','updated','refresh','continue','manage','save'];
  const dom=new JSDOM(ids.map(id=>`<div id="${id}"></div>`).join(''),{runScripts:'outside-only'});
  const messages=[];
  dom.window.acquireVsCodeApi=()=>({postMessage:message=>messages.push(message.command)});
  dom.window.eval(fs.readFileSync(path.join(__dirname,'..','resources','dashboard.js'),'utf8'));
  dom.window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'data',data:{
    project:{display_name:'AGENT'},
    counts:{active_memories:1,pending_memories:1,open_work:1,overdue_work:1,attention:2,sessions:1},
    work_items:[{title:'<img src=x onerror=alert(1)>',issue_key:'AGENT-217',status:'open',due_at:'2020-01-01T00:00:00Z'}],
    checkpoints:[{title:'작업',issue_key:'AGENT-217',summary:'요약',created_at:'2026-01-01T00:00:00Z',next_steps:[],verification:[]}],
    memories:[{text:'한국어 선호',scope:'user',kind:'preference',status:'pending_review'}],
    resume:{title:'작업',issue_key:'AGENT-217',summary:'요약',created_at:'2026-01-01T00:00:00Z',next_steps:['실기기 테스트'],verification:[],head_commit:''},
    attention:{pending_memories:1,overdue_work:1,missing_verification:0,expiring_soon:0},
    sessions:[{started_at:'2026-01-03T00:00:00Z',end_reason:null}],commits:[],observations:[{observed_at:'2026-01-02T00:00:00Z',event_type:'agentStop'}],updated_at:'2026-01-01T00:00:00Z'
  }}}));
  assert.equal(dom.window.document.getElementById('project').textContent,'AGENT');
  assert.match(dom.window.document.getElementById('work-list').textContent,/Overdue/);
  assert.match(dom.window.document.getElementById('work-list').textContent,/<img/);
  assert.equal(dom.window.document.querySelector('img'),null);
  assert.match(dom.window.document.getElementById('memory-list').textContent,/Pending review/);
  assert.match(dom.window.document.getElementById('resume-list').textContent,/실기기 테스트/);
  assert.equal(dom.window.document.getElementById('continue').disabled,false);
  assert.doesNotMatch(dom.window.document.body.textContent,/Recorded sessions|Recent activity|agentStop|Session activity|Session started/);
  for (const id of ['refresh','continue','manage','save']) dom.window.document.getElementById(id).click();
  assert.deepEqual(messages,['ready','refresh','continue','manage','save']);
  dom.window.close();
});

test('대시보드는 attention 데이터가 없어도 안전하게 빈 상태를 표시한다', () => {
  const ids=['project','notice','active-count','pending-count','work-count','overdue-count','attention-count','attention-detail','resume-list','work-list','checkpoint-list','attention-list','memory-list','updated','refresh','continue','manage','save'];
  const dom=new JSDOM(ids.map(id=>`<div id="${id}"></div>`).join(''),{runScripts:'outside-only'});
  dom.window.acquireVsCodeApi=()=>({postMessage(){}});
  dom.window.eval(fs.readFileSync(path.join(__dirname,'..','resources','dashboard.js'),'utf8'));
  dom.window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'data',data:{
    project:{display_name:'AGENT'},
    counts:{active_memories:0,pending_memories:0,open_work:0,overdue_work:0,attention:0},
    work_items:[],
    checkpoints:[],
    memories:[],
    resume:null,
    updated_at:'2026-01-01T00:00:00Z'
  }}}));
  assert.equal(dom.window.document.getElementById('attention-count').textContent,'0');
  assert.equal(dom.window.document.getElementById('continue').disabled,true);
  assert.equal(dom.window.document.getElementById('attention-detail').textContent,'Nothing needs attention');
  assert.equal(dom.window.document.getElementById('attention-list').textContent,'Nothing needs attention.');
  dom.window.close();
});

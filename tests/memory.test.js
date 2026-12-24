'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const core = require('../src/core');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

test('remember는 expires_at와 valid_from의 null 또는 빈 값을 저장하지 않는다', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-empty-expiration-'));
  let db=core.open(path.join(dir,'memory.sqlite'));
  try {
    const project=core.enable(db,dir);
    const saved=core.remember(db,{project_id:project.id,kind:'preference',scope:'user',source_type:'explicit',text:'장기 선호',expires_at:null,valid_from:''});
    const memory=db.prepare('SELECT expires_at,valid_from FROM memories WHERE id=?').get(saved.id);
    assert.equal(memory.expires_at,null);
    assert.equal(memory.valid_from,null);
  } finally { db.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

test('세션 간 기억, 만료, 작업 검색과 멱등 저장', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agent-test-'));
  const root = path.join(dir,'project'); fs.mkdirSync(root);
  const file = path.join(dir,'memory.sqlite');
  let db = core.open(file);
  try {
    const project = core.enable(db,root);
    const start = core.runHook(db,'sessionStart',{cwd:root,sessionId:'session-a',initialPrompt:'AGENT-217'});
    assert.match(start.additionalContext,/session_id=/);
    const session = db.prepare('SELECT * FROM sessions WHERE harness_session_id=?').get('session-a');
    db.prepare('INSERT INTO project_facts VALUES(?,?,?,?,?,?)').run(crypto.randomUUID(),project.id,'manifests','["CMakeLists.txt"]','.',new Date().toISOString());
    core.remember(db,{project_id:project.id,kind:'preference',scope:'user',source_type:'explicit',text:'한국어로 답변'});
    core.remember(db,{project_id:project.id,kind:'instruction',scope:'project',source_type:'explicit',text:'만료된 지시',expires_at:'2020-01-01T00:00:00+09:00'});
    core.remember(db,{project_id:project.id,kind:'preference',scope:'project',source_type:'inferred',text:'검토 필요'});
    const input = {project_id:project.id,session_id:session.id,issue_key:'AGENT-217',title:'VESTA 문제',summary:'검증 완료',decisions:['원인 확인'],files:['src/main.c'],next_steps:['실기기 테스트'],due_at:'2020-01-01T00:00:00+09:00',idempotency_key:crypto.randomUUID()};
    const saved = core.checkpoint(db,input);
    assert.equal(core.checkpoint(db,input).id,saved.id);
    assert.throws(()=>core.checkpoint(db,{...input,summary:'변경'}),/idempotency key/);
    db.close(); db=core.open(file);
    const context = core.context(db,project.id,'AGENT-217');
    assert.deepEqual(context.memories.map(m=>m.text),['한국어로 답변']);
    assert.equal(context.project_facts[0].fact_key,'manifests');
    assert.equal(core.search(db,{project_id:project.id,query:'AGENT-217'}).results[0].overdue,true);
    assert.equal(context.work_items[0].due_original,'2020-01-01T00:00:00+09:00');
    assert.equal(core.runHook(db,'sessionStart',{cwd:dir,sessionId:'other'}).additionalContext,undefined);
  } finally { db.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

test('hook 프로세스가 JSON으로 시작 컨텍스트와 종료 관측을 교환한다', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-hook-'));
  const root=path.join(dir,'project'); fs.mkdirSync(root);
  const file=path.join(dir,'memory.sqlite');
  const db=core.open(file); const p=core.enable(db,root); db.close();
  const run=(event,input)=>spawnSync(process.execPath,[path.join(__dirname,'..','src','hook.js'),event],{input:JSON.stringify(input),encoding:'utf8',env:{...process.env,AGENT_MEMORY_DB:file}});
  try {
    const start=run('sessionStart',{cwd:root,sessionId:'hook-session'});
    assert.equal(start.status,0);
    assert.match(JSON.parse(start.stdout).additionalContext,new RegExp(p.id));
    const stop=run('agentStop',{cwd:root,sessionId:'hook-session'});
    assert.deepEqual(JSON.parse(stop.stdout),{});
    const verify=core.open(file);
    assert.equal(verify.prepare('SELECT count(*) AS n FROM observations').get().n,1);
    verify.close();
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('프로젝트 disable 후 enable로 재활성화된다', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-reactivate-'));
  const file=path.join(dir,'memory.sqlite');
  const run=(command,root)=>spawnSync(process.execPath,[path.join(__dirname,'..','src','cli.js'),command],{input:JSON.stringify({root}),encoding:'utf8',env:{...process.env,AGENT_MEMORY_DB:file}});
  try {
    const enabled=run('enable',dir);
    assert.equal(enabled.status,0,enabled.stderr);
    const project=JSON.parse(enabled.stdout);
    const disabled=run('disable',dir);
    assert.equal(disabled.status,0,disabled.stderr);
    assert.equal(JSON.parse(disabled.stdout).disabled,true);
    const reenabled=run('enable',dir);
    assert.equal(reenabled.status,0,reenabled.stderr);
    assert.equal(JSON.parse(reenabled.stdout).id,project.id);
    const db=core.open(file);
    assert.equal(core.findByCwd(db,dir)?.id,project.id);
    assert.equal(db.prepare('SELECT enabled FROM projects WHERE id=?').get(project.id).enabled,1);
    db.close();
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('이력 가져오기는 같은 파일을 중복 저장하지 않는다', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-import-'));
  const root=path.join(dir,'project'); fs.mkdirSync(root);
  const file=path.join(dir,'memory.sqlite');
  const db=core.open(file); const p=core.enable(db,root); db.close();
  const input={project_id:p.id,content_hash:'a'.repeat(64),title:'이전 작업',summary:'이전 작업 요약'};
  const run=()=>spawnSync(process.execPath,[path.join(__dirname,'..','src','cli.js'),'import'],{input:JSON.stringify(input),encoding:'utf8',env:{...process.env,AGENT_MEMORY_DB:file}});
  try {
    const first=run(), second=run();
    assert.equal(first.status,0,first.stderr);
    assert.equal(second.status,0,second.stderr);
    assert.equal(JSON.parse(second.stdout).repeated,true);
    assert.equal(JSON.parse(first.stdout).id,JSON.parse(second.stdout).id);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('프로젝트 스캔과 Git 커밋 재수집은 중복을 만들지 않는다', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-sync-'));
  const root=path.join(dir,'project'); fs.mkdirSync(root);
  const git=args=>spawnSync('git',['-C',root,...args],{encoding:'utf8'});
  assert.equal(git(['init']).status,0);
  fs.writeFileSync(path.join(root,'CMakeLists.txt'),'test');
  assert.equal(git(['add','CMakeLists.txt']).status,0);
  assert.equal(git(['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-m','initial']).status,0);
  const file=path.join(dir,'memory.sqlite'), db=core.open(file), p=core.enable(db,root); db.close();
  const run=()=>spawnSync(process.execPath,[path.join(__dirname,'..','src','cli.js'),'sync'],{input:JSON.stringify({root}),encoding:'utf8',env:{...process.env,AGENT_MEMORY_DB:file}});
  try {
    const first=run(), second=run();
    assert.equal(first.status,0,first.stderr);
    assert.equal(second.status,0,second.stderr);
    assert.equal(JSON.parse(first.stdout).new_commits,1);
    assert.equal(JSON.parse(second.stdout).new_commits,0);
    const check=core.open(file);
    assert.equal(check.prepare('SELECT count(*) AS n FROM commits WHERE project_id=?').get(p.id).n,1);
    assert.deepEqual(JSON.parse(check.prepare('SELECT changed_paths FROM commits WHERE project_id=?').get(p.id).changed_paths),['CMakeLists.txt']);
    check.close();
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('두 프로세스가 새 데이터베이스를 동시에 열어도 프로젝트는 하나만 생성된다', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-concurrent-'));
  const root=path.join(dir,'project'); fs.mkdirSync(root);
  const file=path.join(dir,'memory.sqlite');
  const run=(attempt=1)=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(__dirname,'..','src','cli.js'),'enable'],{env:{...process.env,AGENT_MEMORY_DB:file}});
    let output='',error='';
    child.stdout.on('data',chunk=>{output+=chunk;}); child.stderr.on('data',chunk=>{error+=chunk;});
    child.on('error',reject); child.on('close',code=>{
      if(code===0) return resolve(JSON.parse(output));
      if(attempt<5 && /SQLITE_BUSY|database is locked/i.test(error)) {
        setTimeout(()=>run(attempt+1).then(resolve,reject),attempt*50);
        return;
      }
      reject(new Error(error));
    });
    child.stdin.end(JSON.stringify({root}));
  });
  let db;
  try {
    const [first,second]=await Promise.all([run(),run()]);
    assert.equal(first.id,second.id);
    db=core.open(file);
    assert.equal(db.prepare('SELECT count(*) AS n FROM projects').get().n,1);
  } finally {
    if (db) db.close();
    for (let attempt=0; attempt<20; attempt++) {
      try { fs.rmSync(dir,{recursive:true,force:true}); break; }
      catch (error) {
        if (error.code !== 'EBUSY' && error.code !== 'EPERM') throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50);
      }
    }
  }
});

test('대시보드는 유효한 기억과 미완료 작업을 정확한 범위에서 집계한다', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-dashboard-'));
  const root=path.join(dir,'project'), otherRoot=path.join(dir,'other');
  fs.mkdirSync(root); fs.mkdirSync(otherRoot);
  const file=path.join(dir,'memory.sqlite'), db=core.open(file);
  const p=core.enable(db,root), other=core.enable(db,otherRoot), session=core.startSession(db,p.id,'dashboard-test');
  try {
    core.remember(db,{project_id:p.id,scope:'user',kind:'preference',source_type:'explicit',text:'사용자 선호'});
    core.remember(db,{project_id:p.id,scope:'project',kind:'instruction',source_type:'explicit',text:'만료된 지시',expires_at:'2020-01-01T00:00:00Z'});
    core.remember(db,{project_id:p.id,scope:'project',kind:'preference',source_type:'inferred',text:'검토 필요'});
    core.remember(db,{project_id:other.id,scope:'project',kind:'instruction',source_type:'explicit',text:'다른 프로젝트'});
    core.checkpoint(db,{project_id:p.id,session_id:session.id,issue_key:'AGENT-217',title:'대시보드 작업',summary:'작업 요약',due_at:'2020-01-01T00:00:00Z',idempotency_key:crypto.randomUUID()});
    core.checkpoint(db,{project_id:p.id,session_id:session.id,issue_key:'AGENT-DONE',title:'완료 작업',summary:'완료 이력',status:'done',idempotency_key:crypto.randomUUID()});
    const child=spawnSync(process.execPath,[path.join(__dirname,'..','src','cli.js'),'dashboard'],{input:JSON.stringify({project_id:p.id}),encoding:'utf8',env:{...process.env,AGENT_MEMORY_DB:file}});
    assert.equal(child.status,0,child.stderr);
    const result=JSON.parse(child.stdout);
    assert.equal(result.counts.active_memories,1);
    assert.equal(result.counts.pending_memories,1);
    assert.equal(result.counts.open_work,1);
    assert.equal(result.counts.overdue_work,1);
    assert.equal(result.checkpoints[0].summary,'완료 이력');
    assert.equal(result.memories.some(item=>item.text==='다른 프로젝트'),false);
    assert.equal(result.resume.issue_key,'AGENT-217');
    assert.equal(result.attention.overdue_work,1);
    assert.equal(result.attention.missing_verification,1);
  } finally { db.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

test('완료된 Work의 체크포인트는 Resume과 Work에서 제외되고 이력 검색에는 남는다', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agent-done-resume-'));
  const root=path.join(dir,'project');
  fs.mkdirSync(root);
  const file=path.join(dir,'memory.sqlite'), db=core.open(file);
  const p=core.enable(db,root), session=core.startSession(db,p.id,'done-resume-test');
  try {
    core.checkpoint(db,{project_id:p.id,session_id:session.id,issue_key:'AGENT-DONE',title:'완료 작업',summary:'완료 이력 요약',status:'done',next_steps:[],idempotency_key:crypto.randomUUID()});

    const child=spawnSync(process.execPath,[path.join(__dirname,'..','src','cli.js'),'dashboard'],{input:JSON.stringify({project_id:p.id}),encoding:'utf8',env:{...process.env,AGENT_MEMORY_DB:file}});
    assert.equal(child.status,0,child.stderr);
    const result=JSON.parse(child.stdout);
    assert.equal(result.resume,null);
    assert.equal(result.work_items.length,0);
    assert.equal(result.checkpoints.length,1);
    assert.equal(result.checkpoints[0].issue_key,'AGENT-DONE');
    assert.equal(result.attention.missing_verification,0);

    const history=core.search(db,{project_id:p.id,issue_key:'AGENT-DONE',query:'완료 이력 요약',limit:10});
    assert.equal(history.results.some(item=>item.record_type==='checkpoint' && item.issue_key==='AGENT-DONE'),true);
  } finally { db.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

test('MCP stdio 도구 호출과 프로젝트 경계', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agent-mcp-'));
  const root = path.join(dir,'workspace'); fs.mkdirSync(root);
  const file = path.join(dir,'memory.sqlite');
  const db = core.open(file);
  const p = core.enable(db,root);
  const session=core.startSession(db,p.id,'mcp-test');
  db.close();
  const transport = new StdioClientTransport({command:process.execPath,args:[path.join(__dirname,'..','src','mcp-server.js')],env:{...process.env,AGENT_MEMORY_DB:file,AGENT_MEMORY_PROJECT:p.id}});
  const client = new Client({name:'test',version:'1.0.0'});
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map(item=>item.name).sort(),['get_context','remember','save_checkpoint','search_history']);
    const stored = await client.callTool({name:'remember',arguments:{project_id:p.id,scope:'project',kind:'preference',source_type:'explicit',text:'한국어 사용'}});
    assert.equal(stored.isError,undefined);
    const durable = await client.callTool({name:'remember',arguments:{project_id:p.id,scope:'project',kind:'preference',source_type:'explicit',text:'영구 선호',expires_at:null,valid_from:''}});
    assert.equal(durable.isError,undefined);
    const checkpoint = await client.callTool({name:'save_checkpoint',arguments:{project_id:p.id,work_item_id:null,issue_key:'AGENT-NULL',title:'Checkpoint with null alternatives',session_id:session.id,summary:'Null optional fields are normalized',decisions:null,files:null,verification:null,next_steps:null,due_at:null,status:null,idempotency_key:crypto.randomUUID()}});
    assert.equal(checkpoint.isError,undefined);
    const relaxedPayload = {
      project_id:p.id,
      session_id:session.id,
      status:'done',
      title:'DRAM 현물가와 반도체주 상관관계 분석',
      summary:'최근 상관관계를 분석하고 시나리오를 산출했다.',
      decisions:[{summary:'과거 롤링 수익률 범위로 제시했다.'}],
      verification:[{summary:'현물지수와 주가 데이터를 정렬했다.'}],
      due_at:'2026-12-13T02:52:01.625+09:00',
      idempotency_key:crypto.randomUUID()
    };
    const relaxed = await client.callTool({name:'save_checkpoint',arguments:relaxedPayload});
    assert.equal(relaxed.isError,undefined);
    const repeated = await client.callTool({name:'save_checkpoint',arguments:relaxedPayload});
    assert.equal(repeated.isError,undefined);
    assert.match(repeated.content[0].text,/\"repeated\":true/);
    const context = await client.callTool({name:'get_context',arguments:{project_id:p.id}});
    assert.match(context.content[0].text,/한국어 사용/);
    const denied = await client.callTool({name:'get_context',arguments:{project_id:crypto.randomUUID()}});
    assert.equal(denied.isError,true);
  } finally {
    await client.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('다국어 로컬 모델이 한국어 기록을 영어 질의로 검색한다', { timeout:90000 }, async t => {
  const model = path.join(__dirname,'..','runtime','model');
  if (!fs.existsSync(path.join(model,'onnx','model_quantized.onnx'))) return t.skip('로컬 모델이 준비되지 않았습니다.');
  const {createSemantic} = require('../src/semantic');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agent-semantic-'));
  const root = path.join(dir,'project'); fs.mkdirSync(root);
  const db = core.open(path.join(dir,'memory.sqlite'));
  try {
    const p=core.enable(db,root), session=core.startSession(db,p.id,'semantic-test');
    const saved=core.checkpoint(db,{project_id:p.id,session_id:session.id,issue_key:'AGENT-123',title:'메모리 누수 조사',summary:'메모리 사용량이 계속 증가하는 원인을 조사',idempotency_key:crypto.randomUUID()});
    const semantic=createSemantic(db,p.id,model); semantic.schedule();
    const deadline=Date.now()+60000;
    while (!db.prepare('SELECT count(*) AS n FROM embeddings').get().n && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,250));
    assert.equal(db.prepare('SELECT count(*) AS n FROM embeddings').get().n,1);
    const hits=await semantic.search('memory leak');
    assert.equal(hits[0].id,saved.id);
    assert.ok(hits[0].score>0.35);
  } finally { db.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

test('MCP stdio 서버는 AGENT_MEMORY_PROJECTS로 다중 프로젝트를 허용하고 격리한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agent-mcp-multi-'));
  const rootA = path.join(dir,'frontend');
  const rootB = path.join(dir,'backend');
  const rootOther = path.join(dir,'other');
  fs.mkdirSync(rootA); fs.mkdirSync(rootB); fs.mkdirSync(rootOther);
  const file = path.join(dir,'memory.sqlite');
  const db = core.open(file);
  const projectA = core.enable(db,rootA);
  const projectB = core.enable(db,rootB);
  const projectOther = core.enable(db,rootOther);
  db.close();
  const transport = new StdioClientTransport({
    command:process.execPath,
    args:[path.join(__dirname,'..','src','mcp-server.js')],
    env:{...process.env,AGENT_MEMORY_DB:file,AGENT_MEMORY_PROJECTS:JSON.stringify([projectA.id,projectB.id])}
  });
  const client = new Client({name:'test-multi',version:'1.0.0'});
  try {
    await client.connect(transport);
    const saveA = await client.callTool({name:'remember',arguments:{project_id:projectA.id,scope:'project',kind:'preference',source_type:'explicit',text:'프론트엔드 전용 규칙'}});
    const saveB = await client.callTool({name:'remember',arguments:{project_id:projectB.id,scope:'project',kind:'preference',source_type:'explicit',text:'백엔드 전용 규칙'}});
    assert.equal(saveA.isError,undefined);
    assert.equal(saveB.isError,undefined);
    const ctxA = await client.callTool({name:'get_context',arguments:{project_id:projectA.id}});
    const ctxB = await client.callTool({name:'get_context',arguments:{project_id:projectB.id}});
    assert.match(ctxA.content[0].text,/프론트엔드 전용 규칙/);
    assert.doesNotMatch(ctxA.content[0].text,/백엔드 전용 규칙/);
    assert.match(ctxB.content[0].text,/백엔드 전용 규칙/);
    assert.doesNotMatch(ctxB.content[0].text,/프론트엔드 전용 규칙/);
    const denied = await client.callTool({name:'get_context',arguments:{project_id:projectOther.id}});
    assert.equal(denied.isError,true);
    const hookDb = core.open(file);
    try {
      const hookOutside = core.runHook(hookDb,'sessionStart',{cwd:dir,sessionId:'outside-session'});
      assert.deepEqual(hookOutside,{});
      const hookA = core.runHook(hookDb,'sessionStart',{cwd:rootA,sessionId:'inside-a'});
      assert.match(hookA.additionalContext,new RegExp(`project_id=${projectA.id}`));
    } finally { hookDb.close(); }
  } finally {
    await client.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('다중 폴더 워크스페이스에서 Enable/Disable/실패 롤백이 동작한다', async () => {
  const Module = require('node:module');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agent-ext-multi-'));
  const home = path.join(dir,'home');
  const copilotHome = path.join(dir,'copilot');
  const folderA = path.join(dir,'frontend');
  const folderB = path.join(dir,'backend');
  fs.mkdirSync(home,{recursive:true});
  fs.mkdirSync(path.join(copilotHome,'hooks'),{recursive:true});
  fs.mkdirSync(folderA,{recursive:true});
  fs.mkdirSync(folderB,{recursive:true});

  const runtimeDir = path.join(home,'runtime','1.1.0');
  fs.mkdirSync(path.join(runtimeDir,'src'),{recursive:true});
  fs.mkdirSync(path.join(runtimeDir,'node_modules'),{recursive:true});
  fs.copyFileSync(path.join(__dirname,'..','src','cli.js'),path.join(runtimeDir,'src','cli.js'));
  fs.copyFileSync(path.join(__dirname,'..','src','core.js'),path.join(runtimeDir,'src','core.js'));
  fs.symlinkSync(path.join(__dirname,'..','node_modules','better-sqlite3'),path.join(runtimeDir,'node_modules','better-sqlite3'),'junction');
  const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
  fs.copyFileSync(process.execPath,path.join(runtimeDir,nodeName));
  fs.writeFileSync(path.join(runtimeDir,'ready'),'1.1.0');

  const commands = new Map();
  let mcpProvider = null;
  let quickPickChoice = items => items[0];
  let modalChoice = 'Enable';
  const errors = [];
  const disposables = [];
  const workspaceFolders = [
    { name:'frontend', uri:{ scheme:'file', fsPath:folderA } },
    { name:'backend', uri:{ scheme:'file', fsPath:folderB } },
    { name:'remote', uri:{ scheme:'vscode-remote', fsPath:'/remote/app' } }
  ];
  class FakeEventEmitter {
    constructor() { this.listeners = []; }
    get event() { return listener => { this.listeners.push(listener); return { dispose() {} }; }; }
    fire(data) { for (const listener of this.listeners) listener(data); }
  }
  const fakeVscode = {
    EventEmitter: FakeEventEmitter,
    RelativePattern: class { constructor(base,pattern) { this.base=base; this.pattern=pattern; } },
    Uri: { file: fsPath => ({ scheme:'file', fsPath }) },
    McpStdioServerDefinition: class { constructor(label,command,args,env,version) { Object.assign(this,{label,command,args,env,version}); } },
    TreeItem: class { constructor(label,state) { this.label=label; this.collapsibleState=state; } },
    ThemeIcon: class { constructor(id) { this.id=id; } },
    TreeItemCollapsibleState: { Collapsed:1, Expanded:2, None:0 },
    workspace: {
      workspaceFolders,
      getConfiguration: () => ({ get: key => ({ watchFiles:false, watchExclude:[], collectGit:false, retentionDays:30, enableSemantic:false })[key] }),
      onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      createFileSystemWatcher: () => ({ onDidCreate() {}, onDidChange() {}, onDidDelete() {}, dispose() {} })
    },
    window: {
      createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
      registerTreeDataProvider: () => ({ dispose() {} }),
      showInformationMessage: async () => modalChoice,
      showErrorMessage: async message => { errors.push(message); },
      showWarningMessage: async () => {},
      showQuickPick: async items => quickPickChoice(items)
    },
    commands: {
      registerCommand: (id,fn) => { commands.set(id,fn); return { dispose() {} }; },
      executeCommand: async () => {}
    },
    lm: {
      registerMcpServerDefinitionProvider: (_id,provider) => { mcpProvider = provider; return { dispose() {} }; }
    }
  };

  const prevHome = process.env.AGENT_MEMORY_HOME;
  const prevCopilot = process.env.COPILOT_HOME;
  const prevResolve = Module._resolveFilename;
  process.env.AGENT_MEMORY_HOME = home;
  process.env.COPILOT_HOME = copilotHome;
  Module._resolveFilename = function(request,parent,isMain,options) {
    if (request === 'vscode') return 'vscode';
    return prevResolve.call(this,request,parent,isMain,options);
  };
  const prevCache = require.cache.vscode;
  require.cache.vscode = { id:'vscode', filename:'vscode', loaded:true, exports:fakeVscode };
  delete require.cache[require.resolve('../src/extension')];

  try {
    const ext = require('../src/extension');
    const context = { extensionPath:path.join(__dirname,'..'), extension:{ packageJSON:{ version:'1.1.0' } }, subscriptions:disposables };
    await ext.activate(context);

    // Enable only frontend first.
    quickPickChoice = items => items.find(item => item.label === 'frontend');
    await commands.get('agentMemory.enable')();
    assert.equal(errors.length,0);
    let defs = mcpProvider.provideMcpServerDefinitions();
    assert.equal(defs.length,1);
    assert.equal(JSON.parse(defs[0].env.AGENT_MEMORY_PROJECTS).length,1);

    // Simulate unmanaged hook file so enabling backend fails and rolls back ONLY backend.
    fs.writeFileSync(path.join(copilotHome,'hooks','agent-memory.json'),JSON.stringify({version:1,hooks:{custom:[]}}));
    quickPickChoice = items => items.find(item => item.label === 'backend');
    await commands.get('agentMemory.enable')();
    assert.equal(errors.length,1);
    defs = mcpProvider.provideMcpServerDefinitions();
    assert.equal(defs.length,1);
    assert.equal(JSON.parse(defs[0].env.AGENT_MEMORY_PROJECTS).length,1);

    // Restore valid hook and enable all local folders.
    fs.unlinkSync(path.join(copilotHome,'hooks','agent-memory.json'));
    quickPickChoice = items => items.find(item => item.label === 'Enable all local folders');
    await commands.get('agentMemory.enable')();
    defs = mcpProvider.provideMcpServerDefinitions();
    assert.equal(defs.length,1);
    assert.equal(JSON.parse(defs[0].env.AGENT_MEMORY_PROJECTS).length,2);

    // Disable only backend; frontend remains enabled.
    quickPickChoice = items => items.find(item => item.label === 'backend');
    await commands.get('agentMemory.disable')();
    defs = mcpProvider.provideMcpServerDefinitions();
    assert.equal(defs.length,1);
    assert.equal(JSON.parse(defs[0].env.AGENT_MEMORY_PROJECTS).length,1);
  } finally {
    for (const d of disposables) d?.dispose?.();
    Module._resolveFilename = prevResolve;
    if (prevCache) require.cache.vscode = prevCache; else delete require.cache.vscode;
    if (prevHome === undefined) delete process.env.AGENT_MEMORY_HOME; else process.env.AGENT_MEMORY_HOME = prevHome;
    if (prevCopilot === undefined) delete process.env.COPILOT_HOME; else process.env.COPILOT_HOME = prevCopilot;
    delete require.cache[require.resolve('../src/extension')];
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

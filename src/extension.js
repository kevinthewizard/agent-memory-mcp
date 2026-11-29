'use strict';

const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { dashboardHtml } = require('./dashboard');

let runtime, database, activeProject, output;
const changes = new vscode.EventEmitter();
const treeChanges = new vscode.EventEmitter();
let watcher;
let dashboardPanel;
let dashboardTimer;
let dashboardRequest = 0;
let dashboardLastData;
const fileTimers = new Map();
const semanticModelBase = 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900';
const semanticModelFiles = {
  'config.json':'05b570bff786faa5c4604152aa16f19f77ed6dfc31e47dd0f3dd987078693ac7',
  'tokenizer.json':'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441',
  'tokenizer_config.json':'3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2',
  'special_tokens_map.json':'06e405a36dfe4b9604f484f6a1e619af1a7f7d09e34a8555eb0b77b66318067f',
  'onnx/model_quantized.onnx':'66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc'
};

async function ensureSemanticModel(modelPath) {
  await fs.promises.mkdir(modelPath,{recursive:true});
  for (const [relative,hash] of Object.entries(semanticModelFiles)) {
    const destination=path.join(modelPath,...relative.split('/'));
    let valid=false;
    try {
      const data=await fs.promises.readFile(destination);
      valid=crypto.createHash('sha256').update(data).digest('hex')===hash;
    } catch {}
    if (valid) continue;
    const response=await fetch(`${semanticModelBase}/${relative}`,{signal:AbortSignal.timeout(300000)});
    if (!response.ok) throw new Error(`Semantic model download failed: ${response.status}`);
    const data=Buffer.from(await response.arrayBuffer());
    if (crypto.createHash('sha256').update(data).digest('hex')!==hash) throw new Error(`Semantic model checksum mismatch: ${relative}`);
    await fs.promises.mkdir(path.dirname(destination),{recursive:true});
    await fs.promises.writeFile(destination,data);
  }
  return modelPath;
}

function invoke(command, input) {
  return new Promise((resolve,reject) => {
    const child = spawn(runtime.node,[path.join(runtime.root,'src','cli.js'),command],{ env:{...process.env,AGENT_MEMORY_DB:database}, windowsHide:true });
    let stdout='', stderr='';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) { try { reject(new Error(JSON.parse(stderr).message)); } catch { reject(new Error(stderr)); } return; }
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify(input || {}));
  });
}
function root() {
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length !== 1 || folders[0].uri.scheme !== 'file') throw new Error('로컬 폴더 하나를 열어 주세요.');
  return folders[0].uri.fsPath;
}
function hookPath() { return path.join(process.env.COPILOT_HOME || path.join(os.homedir(),'.copilot'),'hooks','agent-memory.json'); }
function ownsHook(configPath) {
  try {
    const hooks=JSON.parse(fs.readFileSync(configPath,'utf8')).hooks;
    return ['sessionStart','agentStop','preCompact','sessionEnd'].every(event => Array.isArray(hooks[event]) && hooks[event].length === 1 && hooks[event][0].env?.AGENT_MEMORY_DB === database && (hooks[event][0].powershell || hooks[event][0].bash)?.includes('hook.js'));
  } catch { return false; }
}
function installHooks() {
  const configPath = hookPath();
  fs.mkdirSync(path.dirname(configPath),{recursive:true});
  if (fs.existsSync(configPath) && !ownsHook(configPath)) throw new Error(`기존 hook 설정을 확인하세요: ${configPath}`);
  const hooks = {};
  for (const event of ['sessionStart','agentStop','preCompact','sessionEnd']) {
    const quote = value => `'${value.replace(/'/g, `'"'"'`)}'`;
    hooks[event] = [{ type:'command', powershell:`& '${runtime.node.replace(/'/g,"''")}' '${path.join(runtime.root,'src','hook.js').replace(/'/g,"''")}' ${event}`, bash:`${quote(runtime.node)} ${quote(path.join(runtime.root,'src','hook.js'))} ${event}`, env:{ AGENT_MEMORY_DB:database }, timeoutSec:10 }];
  }
  const temp = `${configPath}.${process.pid}.tmp`;
  fs.writeFileSync(temp,JSON.stringify({version:1,hooks},null,2),'utf8');
  fs.renameSync(temp,configPath);
}
async function refresh() {
  const previous = activeProject?.id;
  try { activeProject = await invoke('find',{root:root()}); } catch { activeProject = null; }
  if (previous !== activeProject?.id) {
    configureWatcher();
    changes.fire();
    treeChanges.fire();
  }
}
function configureWatcher() {
  if (watcher) watcher.dispose();
  watcher = undefined;
  for (const timer of fileTimers.values()) clearTimeout(timer);
  fileTimers.clear();
  if (!activeProject || !vscode.workspace.getConfiguration('agentMemory').get('watchFiles')) return;
  const current = activeProject;
  const excludes = vscode.workspace.getConfiguration('agentMemory').get('watchExclude') || [];
  watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const onEvent = type => uri => {
    const relative = path.relative(current.root,uri.fsPath);
    if (relative.startsWith('..') || /(^|[\\/])(\.git|node_modules|dist|build|coverage|\.next)([\\/]|$)/i.test(relative) || excludes.some(excluded => relative === excluded || relative.startsWith(excluded + path.sep))) return;
    clearTimeout(fileTimers.get(relative));
    fileTimers.set(relative,setTimeout(() => {
      fileTimers.delete(relative);
      invoke('fileEvent',{project_id:current.id,relative_path:relative,type}).catch(error => output.appendLine(error.message));
    },500));
  };
  watcher.onDidCreate(onEvent('create'));
  watcher.onDidChange(onEvent('change'));
  watcher.onDidDelete(onEvent('delete'));
}
async function requireProject() {
  await refresh();
  if (!activeProject) throw new Error('Agent Memory MCP: Enable for Workspace를 먼저 실행하세요.');
  return activeProject;
}
async function showDocument(title,value) {
  const doc = await vscode.workspace.openTextDocument({ language:'json', content:JSON.stringify(value,null,2) });
  await vscode.window.showTextDocument(doc,{preview:true});
}
async function updateDashboard(force = false) {
  const panel = dashboardPanel;
  if (!panel) return;
  const request = ++dashboardRequest;
  try {
    const p = await requireProject();
    const data = await invoke('dashboard',{project_id:p.id});
    if (panel === dashboardPanel && request === dashboardRequest) {
      const snapshot = JSON.stringify({project:p,data});
      if (force || snapshot !== dashboardLastData) {
        dashboardLastData = snapshot;
        treeChanges.fire();
        await panel.webview.postMessage({type:'data',data:{...data,project:p,updated_at:new Date().toISOString()}});
      }
    }
  } catch (error) {
    if (panel === dashboardPanel && request === dashboardRequest) {
      dashboardLastData = undefined;
      await panel.webview.postMessage({type:'error',message:error.message});
    }
  }
}
function openDashboard(context) {
  if (dashboardPanel) { dashboardPanel.reveal(vscode.ViewColumn.One); return; }
  const panel = vscode.window.createWebviewPanel('agentMemoryDashboard','Agent Memory MCP',vscode.ViewColumn.One,{
    enableScripts:true,
    retainContextWhenHidden:true,
    localResourceRoots:[vscode.Uri.joinPath(context.extensionUri,'resources')]
  });
  dashboardPanel = panel;
  panel.webview.onDidReceiveMessage(async message => {
    if (message.command === 'ready' || message.command === 'refresh') { await updateDashboard(true); return; }
    const command = {manage:'agentMemory.manage',save:'agentMemory.saveCheckpoint'}[message.command];
    if (command) { await vscode.commands.executeCommand(command); await updateDashboard(); }
  },null,context.subscriptions);
  panel.onDidChangeViewState(event => { if (event.webviewPanel.visible) void updateDashboard(true); },null,context.subscriptions);
  panel.onDidDispose(() => { if (dashboardPanel === panel) { dashboardPanel=undefined; dashboardRequest++; dashboardLastData=undefined; clearInterval(dashboardTimer); } },null,context.subscriptions);
  panel.webview.html = dashboardHtml(panel.webview,context.extensionUri);
  dashboardTimer = setInterval(() => { if (dashboardPanel?.visible) void updateDashboard(); },5000);
}
function syncOptions() {
  const settings=vscode.workspace.getConfiguration('agentMemory');
  return {root:root(),collect_git:settings.get('collectGit'),retention_days:settings.get('retentionDays')};
}

async function activate(context) {
  output = vscode.window.createOutputChannel('Agent Memory MCP');
  context.subscriptions.push(output, changes, treeChanges);
  const dataRoot = process.env.AGENT_MEMORY_HOME || path.join(os.homedir(),'.agent-memory');
  database = path.join(dataRoot,'memory','memory.sqlite');
  const version = context.extension.packageJSON.version;
  const runtimeRoot = path.join(dataRoot,'runtime',version);
  fs.mkdirSync(runtimeRoot,{recursive:true});
  const source = context.extensionPath;
  if (!fs.existsSync(path.join(runtimeRoot,'ready'))) {
    await fs.promises.cp(path.join(source,'src'),path.join(runtimeRoot,'src'),{recursive:true});
    await fs.promises.cp(path.join(source,'runtime','node_modules'),path.join(runtimeRoot,'node_modules'),{recursive:true});
    const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
    await fs.promises.copyFile(path.join(source,'runtime',nodeName),path.join(runtimeRoot,nodeName));
    if (process.platform !== 'win32') await fs.promises.chmod(path.join(runtimeRoot,nodeName),0o755);
    await fs.promises.writeFile(path.join(runtimeRoot,'ready'),version);
  }
  runtime = { root:runtimeRoot,node:path.join(runtimeRoot,process.platform === 'win32' ? 'node.exe' : 'node') };
  let semanticModel = '';
  if (vscode.workspace.getConfiguration('agentMemory').get('enableSemantic')) {
    try {
      semanticModel = await ensureSemanticModel(path.join(runtimeRoot,'model'));
    } catch (error) {
      output.appendLine(`Semantic model unavailable: ${error.message}`);
      vscode.window.showWarningMessage('Agent Memory MCP: 의미 검색 모델을 준비하지 못했습니다. 정확/FTS 검색은 계속 사용할 수 있습니다.');
    }
  }
  const provider = vscode.lm.registerMcpServerDefinitionProvider('agentMemory',{
    onDidChangeMcpServerDefinitions:changes.event,
    provideMcpServerDefinitions:() => activeProject ? [new vscode.McpStdioServerDefinition('agentMemory',runtime.node,[path.join(runtime.root,'src','mcp-server.js')],{AGENT_MEMORY_DB:database,AGENT_MEMORY_PROJECT:activeProject.id,AGENT_MEMORY_MODEL:semanticModel},version)] : []
  });
  context.subscriptions.push(provider);
  const tree = {
    onDidChangeTreeData: treeChanges.event,
    getTreeItem(element) { return element; },
    async getChildren(element) {
      if (!activeProject) return [new vscode.TreeItem('워크스페이스를 활성화하세요.')];
      if (!element) return ['작업','세션','파일 활동','커밋'].map(label => new vscode.TreeItem(label,vscode.TreeItemCollapsibleState.Collapsed));
      const data = await invoke('dashboard',{project_id:activeProject.id});
      const rows = { '작업':data.work_items, '세션':data.sessions, '파일 활동':data.observations, '커밋':data.commits }[element.label] || [];
      return rows.map(row => {
        const item = new vscode.TreeItem(row.title || row.event_type || row.subject || row.harness_session_id);
        item.description = row.status || row.observed_at || row.started_at || row.committed_at;
        item.tooltip = JSON.stringify(row,null,2);
        return item;
      });
    }
  };
  context.subscriptions.push(vscode.window.registerTreeDataProvider('agentMemory.dashboard',tree));
  const command = (name,fn) => context.subscriptions.push(vscode.commands.registerCommand('agentMemory.'+name,async () => { try { await fn(); } catch(error) { output.appendLine(error.stack || String(error)); vscode.window.showErrorMessage(`Agent Memory MCP: ${error.message}`); } }));
  command('enable',async () => {
    const folder = root();
    const answer = await vscode.window.showInformationMessage(`Agent Memory MCP는 ${folder}의 작업 요약과 Git 상태를 ${database}에 저장합니다.`,{modal:true},'활성화');
    if (answer !== '활성화') return;
    installHooks();
    activeProject = await invoke('enable',{root:folder});
    await invoke('sync',syncOptions());
    configureWatcher();
    changes.fire();
    treeChanges.fire();
    vscode.window.showInformationMessage('Agent Memory MCP를 활성화했습니다. 새 Copilot 세션에서 사용할 수 있습니다.');
  });
  command('disable',async () => {
    const result = await invoke('disable',{root:root()});
    if (!result.remaining && fs.existsSync(hookPath()) && ownsHook(hookPath())) fs.unlinkSync(hookPath());
    await refresh();
    vscode.window.showInformationMessage('이 워크스페이스의 Agent Memory MCP를 비활성화했습니다.');
  });
  command('status',async () => { const p=await requireProject(); await showDocument('Agent Memory MCP 상태',{project:p,database,hook:hookPath(),search:'exact/fts5',semantic_model:semanticModel ? 'downloaded (loading or ready)' : vscode.workspace.getConfiguration('agentMemory').get('enableSemantic') ? 'download failed' : 'disabled',runtime:runtime.node}); });
  command('sync',async () => { await requireProject(); await showDocument('프로젝트 상태',await invoke('sync',syncOptions())); });
  command('dashboard',async () => { await requireProject(); openDashboard(context); });
  command('continue',async () => { const p=await requireProject(); const query=await vscode.window.showInputBox({prompt:'이슈 키 또는 검색어 (선택 사항)'}); if(query === undefined)return; await showDocument('Agent Memory MCP',await invoke('context',{project_id:p.id,query})); });
  command('saveCheckpoint',async () => {
    const p=await requireProject();
    const issue=await vscode.window.showInputBox({prompt:'이슈 키'}); if(!issue)return;
    const title=await vscode.window.showInputBox({prompt:'작업 제목'}); if(!title)return;
    const summary=await vscode.window.showInputBox({prompt:'작업 요약'}); if(!summary)return;
    const decision=await vscode.window.showInputBox({prompt:'주요 결정 (선택 사항)'}); if(decision === undefined)return;
    const verification=await vscode.window.showInputBox({prompt:'검증 결과 (선택 사항, 비우면 미실행으로 기록)'}); if(verification === undefined)return;
    const next=await vscode.window.showInputBox({prompt:'다음 단계'}); if(next === undefined)return;
    await invoke('checkpoint',{project_id:p.id,issue_key:issue,title,summary,decisions:decision?[decision]:[],verification:[verification?{status:'reported',detail:verification,observed_at:new Date().toISOString()}:{status:'not_run'}],next_steps:next?[next]:[],idempotency_key:crypto.randomUUID()});
    vscode.window.showInformationMessage('체크포인트를 저장했습니다.');
  });
  command('manage',async () => {
    const p=await requireProject();
    const items=await invoke('list',{project_id:p.id});
    const selected=await vscode.window.showQuickPick(items.map(m=>({label:m.text,description:`${m.scope} · ${m.kind} · ${m.status}`,detail:`${m.source_type} · ${m.updated_at} · 만료 ${m.expires_at || '없음'}`,memory:m})),{placeHolder:'관리할 기억을 선택하세요.'});
    if(!selected)return;
    const action=await vscode.window.showQuickPick(['내용 수정','만료일 변경','승인','삭제','완전 삭제']); if(!action)return;
    if(action==='내용 수정') { const text=await vscode.window.showInputBox({value:selected.memory.text,prompt:'기억 내용'}); if(text===undefined)return; await invoke('edit',{project_id:p.id,id:selected.memory.id,text}); }
    if(action==='만료일 변경') { const expires=await vscode.window.showInputBox({value:selected.memory.expires_at || '',prompt:'만료 시각 ISO 8601, 시간대 포함. 비우면 만료 없음'}); if(expires===undefined)return; await invoke('edit',{project_id:p.id,id:selected.memory.id,expires_at:expires || null}); }
    if(action==='승인') await invoke('edit',{project_id:p.id,id:selected.memory.id,status:'active'});
    if(action==='삭제') await invoke('edit',{project_id:p.id,id:selected.memory.id,status:'deleted'});
    if(action==='완전 삭제') { const answer=await vscode.window.showWarningMessage('선택한 기억을 완전 삭제합니다.',{modal:true},'삭제'); if(answer!=='삭제')return; await invoke('purge',{project_id:p.id,id:selected.memory.id}); }
    vscode.window.showInformationMessage('기억을 갱신했습니다.');
  });
  command('importHistory',async () => {
    const p=await requireProject();
    const files=await vscode.window.showOpenDialog({canSelectMany:false,filters:{'JSON':['json']}}); if(!files?.length)return;
    const raw=await fs.promises.readFile(files[0].fsPath,'utf8');
    if(Buffer.byteLength(raw)>10*1024*1024) throw new Error('가져오기 파일은 10MB 이하여야 합니다.');
    let data; try { data=JSON.parse(raw); } catch { throw new Error('올바른 JSON 파일이 아닙니다.'); }
    if (!data || typeof data!=='object' || !Array.isArray(data.requests)) throw new Error('지원하는 VS Code 채팅 내보내기 형식이 아닙니다.');
    const preview=data.requests.slice(0,5).map(request => ({
      user:typeof request.message==='string' ? request.message : request.message?.text || '',
      assistant:(Array.isArray(request.response) ? request.response : []).map(part => typeof part==='string' ? part : part.value || '').filter(value=>typeof value==='string').join('\n').slice(0,2000)
    }));
    await showDocument('가져오기 미리보기',{request_count:data.requests.length,conversations:preview});
    const title=await vscode.window.showInputBox({prompt:'가져올 작업 제목'}); if(!title)return;
    const summary=await vscode.window.showInputBox({prompt:'미리보기를 확인한 뒤 저장할 요약 입력'}); if(!summary)return;
    const content_hash=crypto.createHash('sha256').update(raw).digest('hex');
    const result=await invoke('import',{project_id:p.id,content_hash,title,summary});
    vscode.window.showInformationMessage(result.repeated ? '이미 가져온 이력입니다.' : '이력을 저장했습니다.');
  });
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(async () => { await refresh(); if (dashboardPanel) await updateDashboard(); }));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(async e => {
    if(e.affectsConfiguration('agentMemory.watchFiles') || e.affectsConfiguration('agentMemory.watchExclude')) configureWatcher();
    if(e.affectsConfiguration('agentMemory.enableSemantic')) {
      if(vscode.workspace.getConfiguration('agentMemory').get('enableSemantic') && !semanticModel) {
        try { semanticModel=await ensureSemanticModel(path.join(runtimeRoot,'model')); }
        catch(error) { output.appendLine(`Semantic model unavailable: ${error.message}`); vscode.window.showWarningMessage('Agent Memory MCP: 의미 검색 모델을 준비하지 못했습니다. 정확/FTS 검색은 계속 사용할 수 있습니다.'); }
      } else if(!vscode.workspace.getConfiguration('agentMemory').get('enableSemantic')) {
        semanticModel='';
      }
      changes.fire();
    }
  }));
  context.subscriptions.push({dispose:() => { if(watcher) watcher.dispose(); clearInterval(dashboardTimer); for(const timer of fileTimers.values()) clearTimeout(timer); }});
  await refresh();
  if (activeProject && fs.existsSync(hookPath()) && ownsHook(hookPath())) installHooks();
}
function deactivate() {}
module.exports = { activate, deactivate };

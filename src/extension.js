'use strict';

const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { dashboardHtml } = require('./dashboard');

let runtime, database, output;
let enabledProjects = [];
let selectedProject = null;
const changes = new vscode.EventEmitter();
const treeChanges = new vscode.EventEmitter();
const watchers = new Map();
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
function localFolders() {
  return (vscode.workspace.workspaceFolders || []).filter(folder => folder.uri.scheme === 'file');
}
function canonicalPath(value) {
  try { return fs.realpathSync(value).replace(/[\\/]+$/, '').toLowerCase(); }
  catch { return path.resolve(value).replace(/[\\/]+$/, '').toLowerCase(); }
}
function enabledProjectsKey(list = enabledProjects) {
  return list.map(p => p.id).sort().join(',');
}
function disposeWatchers() {
  for (const watcher of watchers.values()) watcher.dispose();
  watchers.clear();
  for (const timer of fileTimers.values()) clearTimeout(timer);
  fileTimers.clear();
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
  if (fs.existsSync(configPath) && !ownsHook(configPath)) throw new Error(`Review the existing hook configuration: ${configPath}`);
  const hooks = {};
  for (const event of ['sessionStart','agentStop','preCompact','sessionEnd']) {
    const quote = value => `'${value.replace(/'/g, `'"'"'`)}'`;
    hooks[event] = [{ type:'command', powershell:`& '${runtime.node.replace(/'/g,"''")}' '${path.join(runtime.root,'src','hook.js').replace(/'/g,"''")}' ${event}`, bash:`${quote(runtime.node)} ${quote(path.join(runtime.root,'src','hook.js'))} ${event}`, env:{ AGENT_MEMORY_DB:database }, timeoutSec:10 }];
  }
  const temp = `${configPath}.${process.pid}.tmp`;
  fs.writeFileSync(temp,JSON.stringify({version:1,hooks},null,2),'utf8');
  fs.renameSync(temp,configPath);
}
function setEnabledContext() {
  return vscode.commands.executeCommand('setContext','agentMemory.projectEnabled',enabledProjects.length > 0);
}
async function findEnabledProjects() {
  const folders = localFolders();
  const byId = new Map();
  for (const folder of folders) {
    try {
      const found = await invoke('find',{root:folder.uri.fsPath});
      if (found && !byId.has(found.id)) byId.set(found.id, { ...found, fsPath: folder.uri.fsPath });
    } catch {}
  }
  return Array.from(byId.values());
}
async function refresh() {
  const previousKey = enabledProjectsKey();
  const previousSelected = selectedProject?.id;
  enabledProjects = await findEnabledProjects();
  selectedProject = enabledProjects.find(p => p.id === previousSelected) || enabledProjects[0] || null;
  await setEnabledContext();
  const nextKey = enabledProjectsKey();
  if (previousKey !== nextKey) {
    configureWatcher();
    changes.fire();
    treeChanges.fire();
  } else if (previousSelected !== selectedProject?.id) {
    treeChanges.fire();
  }
}
function configureWatcher() {
  disposeWatchers();
  if (!enabledProjects.length || !vscode.workspace.getConfiguration('agentMemory').get('watchFiles')) return;
  const excludes = vscode.workspace.getConfiguration('agentMemory').get('watchExclude') || [];
  for (const current of enabledProjects) {
    const watchRoot = current.fsPath || current.root;
    const pattern = new vscode.RelativePattern(vscode.Uri.file(watchRoot), '**/*');
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const onEvent = type => uri => {
      const relative = path.relative(watchRoot,uri.fsPath);
      if (relative.startsWith('..') || /(^|[\\/])(\.git|node_modules|dist|build|coverage|\.next)([\\/]|$)/i.test(relative) || excludes.some(excluded => relative === excluded || relative.startsWith(excluded + path.sep))) return;
      const timerKey = `${current.id}\0${relative}`;
      clearTimeout(fileTimers.get(timerKey));
      fileTimers.set(timerKey,setTimeout(() => {
        fileTimers.delete(timerKey);
        invoke('fileEvent',{project_id:current.id,relative_path:relative,type}).catch(error => output.appendLine(error.message));
      },500));
    };
    watcher.onDidCreate(onEvent('create'));
    watcher.onDidChange(onEvent('change'));
    watcher.onDidDelete(onEvent('delete'));
    watchers.set(current.id, watcher);
  }
}
async function requireProject(options = {}) {
  await refresh();
  if (!enabledProjects.length) throw new Error('Agent Memory MCP: Run Enable for Workspace first.');
  if (enabledProjects.length === 1) return enabledProjects[0];
  if (options.pick) {
    const picked = await vscode.window.showQuickPick(
      enabledProjects.map(p => ({ label: p.display_name, description: p.fsPath || p.root, project: p })),
      { title: options.title || 'Select project' }
    );
    if (!picked) return null;
    selectedProject = picked.project;
    treeChanges.fire();
    return picked.project;
  }
  return selectedProject || enabledProjects[0];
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
    const command = {manage:'agentMemory.manage',save:'agentMemory.saveCheckpoint',continue:'agentMemory.continue'}[message.command];
    if (command) { await vscode.commands.executeCommand(command); await updateDashboard(); }
  },null,context.subscriptions);
  panel.onDidChangeViewState(event => { if (event.webviewPanel.visible) void updateDashboard(true); },null,context.subscriptions);
  panel.onDidDispose(() => { if (dashboardPanel === panel) { dashboardPanel=undefined; dashboardRequest++; dashboardLastData=undefined; clearInterval(dashboardTimer); } },null,context.subscriptions);
  panel.webview.html = dashboardHtml(panel.webview,context.extensionUri);
  dashboardTimer = setInterval(() => { if (dashboardPanel?.visible) void updateDashboard(); },5000);
}
function syncOptions(targetRoot) {
  const settings=vscode.workspace.getConfiguration('agentMemory');
  return {root:targetRoot,collect_git:settings.get('collectGit'),retention_days:settings.get('retentionDays')};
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
      vscode.window.showWarningMessage('Agent Memory MCP: The semantic model could not be prepared. Exact and FTS5 search remain available.');
    }
  }
  const provider = vscode.lm.registerMcpServerDefinitionProvider('agentMemory',{
    onDidChangeMcpServerDefinitions:changes.event,
    provideMcpServerDefinitions:() => enabledProjects.length ? [new vscode.McpStdioServerDefinition('agentMemory',runtime.node,[path.join(runtime.root,'src','mcp-server.js')],{AGENT_MEMORY_DB:database,AGENT_MEMORY_PROJECTS:JSON.stringify(enabledProjects.map(p => p.id)),AGENT_MEMORY_PROJECT:(selectedProject || enabledProjects[0]).id,AGENT_MEMORY_MODEL:semanticModel},version)] : []
  });
  context.subscriptions.push(provider);
  const tree = {
    onDidChangeTreeData: treeChanges.event,
    getTreeItem(element) { return element; },
    async getChildren(element) {
      if (!enabledProjects.length) {
        const enable = new vscode.TreeItem('Enable for Workspace');
        enable.iconPath = new vscode.ThemeIcon('plug');
        enable.description = 'Agent Memory MCP';
        enable.command = {title:'Enable for Workspace',command:'agentMemory.enable'};
        return [enable];
      }
      const current = selectedProject || enabledProjects[0];
      const data = await invoke('dashboard',{project_id:current.id});
      const counts={active_memories:0,pending_memories:0,open_work:0,overdue_work:0,...(data?.counts || {}),attention:Number(data?.counts?.attention || 0)};
      const attention={pending_memories:Number(data?.attention?.pending_memories || 0),overdue_work:Number(data?.attention?.overdue_work || 0),expiring_soon:Number(data?.attention?.expiring_soon || 0),missing_verification:Number(data?.attention?.missing_verification || 0)};
      const workItems=Array.isArray(data?.work_items)?data.work_items:[];
      const resumeData=data?.resume || null;
      if (!element) {
        const resume = new vscode.TreeItem('Resume',vscode.TreeItemCollapsibleState.Collapsed);
        resume.iconPath = new vscode.ThemeIcon('history');
        resume.description = resumeData?.title || resumeData?.issue_key || '';
        const attentionCount = counts.attention;
        const attention = new vscode.TreeItem('Needs Attention',vscode.TreeItemCollapsibleState.Collapsed);
        attention.description = attentionCount ? `${attentionCount}` : 'Clear';
        attention.iconPath = new vscode.ThemeIcon(attentionCount ? 'warning' : 'pass');
        const work = new vscode.TreeItem('Work',vscode.TreeItemCollapsibleState.Collapsed);
        work.description = `${counts.open_work}`;
        work.iconPath = new vscode.ThemeIcon('checklist');
        const memories = new vscode.TreeItem('Memories',vscode.TreeItemCollapsibleState.Collapsed);
        memories.description = `${counts.active_memories} active`;
        memories.iconPath = new vscode.ThemeIcon('notebook');
        const project = new vscode.TreeItem('Project',vscode.TreeItemCollapsibleState.Collapsed);
        project.iconPath = new vscode.ThemeIcon('folder');
        if (enabledProjects.length > 1) project.description = current.display_name;
        return [resume,attention,work,memories,project];
      }
      if (element.label === 'Resume') {
        if (!resumeData) return [new vscode.TreeItem('No checkpoint saved.')];
        const continueItem = new vscode.TreeItem('Continue in Copilot');
        continueItem.iconPath = new vscode.ThemeIcon('debug-start');
        continueItem.command = {title:'Continue previous work',command:'agentMemory.continue'};
        const item = new vscode.TreeItem(resumeData.title || resumeData.issue_key);
        item.description = resumeData.issue_key;
        item.tooltip = [
          resumeData.summary,
          resumeData.next_steps?.length ? `Next: ${resumeData.next_steps.map(step => step.detail || step.summary || step).join('; ')}` : '',
          resumeData.verification?.length ? `Verification: ${resumeData.verification.map(step => step.detail || step.summary || step.status).join('; ')}` : ''
        ].filter(Boolean).join('\n');
        return [continueItem,item];
      }
      if (element.label === 'Needs Attention') {
        const rows = [];
        if (attention.pending_memories) {
          const item = new vscode.TreeItem(`${attention.pending_memories} memory review${attention.pending_memories === 1 ? '' : 's'} pending`);
          item.iconPath = new vscode.ThemeIcon('eye');
          item.command = {title:'Manage memories',command:'agentMemory.manage'};
          rows.push(item);
        }
        if (attention.overdue_work) {
          const item = new vscode.TreeItem(`${attention.overdue_work} overdue work item${attention.overdue_work === 1 ? '' : 's'}`);
          item.iconPath = new vscode.ThemeIcon('clock');
          rows.push(item);
        }
        if (attention.expiring_soon) rows.push(new vscode.TreeItem(`${attention.expiring_soon} memory${attention.expiring_soon === 1 ? '' : 's'} expire within 14 days`));
        if (attention.missing_verification) rows.push(new vscode.TreeItem(`${attention.missing_verification} checkpoint${attention.missing_verification === 1 ? '' : 's'} without verification`));
        return rows.length ? rows : [new vscode.TreeItem('Nothing needs attention.')];
      }
      if (element.label === 'Work') {
        const saveItem = new vscode.TreeItem('Save checkpoint');
        saveItem.iconPath = new vscode.ThemeIcon('add');
        saveItem.command = {title:'Save checkpoint',command:'agentMemory.saveCheckpoint'};
        if (!workItems.length) return [saveItem,new vscode.TreeItem('No work items saved.')];
        return [saveItem,...workItems.map(row => {
          const overdue = row.status !== 'done' && row.due_at && new Date(row.due_at).getTime() <= Date.now();
          const item = new vscode.TreeItem(row.title);
          item.description = [row.issue_key,row.status,overdue ? 'Overdue' : ''].filter(Boolean).join(' · ');
          item.tooltip = [row.issue_key,row.title,row.status,row.due_at ? `Due ${row.due_at}` : ''].filter(Boolean).join('\n');
          return item;
        })];
      }
      if (element.label === 'Memories') {
        const manage = new vscode.TreeItem('Manage memories');
        manage.iconPath = new vscode.ThemeIcon('settings-gear');
        manage.command = {title:'Manage memories',command:'agentMemory.manage'};
        const active = new vscode.TreeItem(`${counts.active_memories} active`);
        const pending = new vscode.TreeItem(`${counts.pending_memories} pending review`);
        return [manage,active,pending];
      }
      if (element.label === 'Project') {
        const actions = [
          ...(enabledProjects.length > 1 ? [['Switch project','arrow-swap','agentMemory.selectProject']] : []),
          ['Sync project','refresh','agentMemory.sync'],
          ['Import history','history','agentMemory.importHistory'],
          ['Show dashboard','dashboard','agentMemory.dashboard'],
          ['Disable for workspace','circle-slash','agentMemory.disable']
        ];
        return actions.map(([label,icon,command]) => {
          const item = new vscode.TreeItem(label);
          item.iconPath = new vscode.ThemeIcon(icon);
          item.command = {title:label,command};
          return item;
        });
      }
      return [];
    }
  };
  context.subscriptions.push(vscode.window.registerTreeDataProvider('agentMemory.dashboard',tree));
  const command = (name,fn) => context.subscriptions.push(vscode.commands.registerCommand('agentMemory.'+name,async () => { try { await fn(); } catch(error) { output.appendLine(error.stack || String(error)); vscode.window.showErrorMessage(`Agent Memory MCP: ${error.message}`); } }));
  command('selectProject',async () => {
    const picked = await requireProject({pick:true,title:'Switch active project'});
    if (!picked) return;
    if (dashboardPanel) await updateDashboard(true);
  });
  command('enable',async () => {
    const folders = localFolders();
    if (!folders.length) throw new Error('Open at least one local folder.');
    let targets;
    if (folders.length === 1) {
      targets = folders;
    } else {
      await refresh();
      const enabledRoots = new Set(enabledProjects.map(p => canonicalPath(p.fsPath || p.root)));
      const selected = await vscode.window.showQuickPick(
        [
          { label:'Enable all local folders', description:`${folders.length} folders`, all:true },
          ...folders.map(folder => {
            const isEnabled = enabledRoots.has(canonicalPath(folder.uri.fsPath));
            return { label:folder.name, description:isEnabled ? `${folder.uri.fsPath} · enabled` : folder.uri.fsPath, folder };
          })
        ],
        { title:'Enable Agent Memory MCP for workspace folders' }
      );
      if (!selected) return;
      targets = selected.all ? folders : [selected.folder];
    }
    const targetSummary = targets.length === 1 ? targets[0].uri.fsPath : `${targets.length} local folders`;
    const answer = await vscode.window.showInformationMessage(`Agent Memory MCP stores task summaries and Git state for ${targetSummary} in ${database}.`,{modal:true},'Enable');
    if (answer !== 'Enable') return;
    await refresh();
    const alreadyEnabled = new Set(enabledProjects.map(p => canonicalPath(p.fsPath || p.root)));
    const newlyEnabled = [];
    try {
      for (const folder of targets) {
        const folderPath = folder.uri.fsPath;
        const enabled = await invoke('enable',{root:folderPath});
        if (!alreadyEnabled.has(canonicalPath(folderPath))) newlyEnabled.push({ project: enabled, fsPath: folderPath });
      }
      installHooks();
    } catch (error) {
      for (const entry of newlyEnabled) {
        try { await invoke('disable',{root:entry.fsPath}); } catch {}
      }
      await refresh();
      throw error;
    }
    await refresh();
    if (targets.length === 1) {
      const targetRoot = canonicalPath(targets[0].uri.fsPath);
      selectedProject = enabledProjects.find(p => canonicalPath(p.fsPath || p.root) === targetRoot) || selectedProject;
      treeChanges.fire();
    }
    for (const folder of targets) {
      await invoke('sync',syncOptions(folder.uri.fsPath));
    }
    await refresh();
    if (dashboardPanel) await updateDashboard(true);
    vscode.window.showInformationMessage('Agent Memory MCP is enabled. Restart or start a new Copilot session to use it.');
  });
  command('disable',async () => {
    await refresh();
    let targets;
    if (!enabledProjects.length) {
      if (!localFolders().length) throw new Error('Open at least one local folder.');
      targets = [];
    } else if (enabledProjects.length === 1) {
      targets = enabledProjects;
    } else {
      const selected = await vscode.window.showQuickPick(
        [
          { label:'Disable all enabled folders', description:`${enabledProjects.length} folders`, all:true },
          ...enabledProjects.map(project => ({ label:project.display_name, description:project.fsPath || project.root, project }))
        ],
        { title:'Disable Agent Memory MCP for workspace folders' }
      );
      if (!selected) return;
      targets = selected.all ? enabledProjects : [selected.project];
    }
    let result = { remaining: 1 };
    for (const target of targets) {
      result = await invoke('disable',{root:target.fsPath || target.root});
    }
    if (targets.length && !result.remaining && fs.existsSync(hookPath()) && ownsHook(hookPath())) fs.unlinkSync(hookPath());
    await refresh();
    if (dashboardPanel) await updateDashboard(true);
    vscode.window.showInformationMessage('Agent Memory MCP was disabled for this workspace.');
  });
  command('sync',async () => {
    await refresh();
    if (!enabledProjects.length) throw new Error('Agent Memory MCP: Run Enable for Workspace first.');
    let totalCommits = 0;
    let totalManifests = 0;
    for (const p of enabledProjects) {
      const result = await invoke('sync',syncOptions(p.fsPath || p.root));
      totalCommits += result.new_commits || 0;
      totalManifests += result.manifests?.length || 0;
    }
    await refresh();
    treeChanges.fire();
    if (dashboardPanel) await updateDashboard(true);
    if (enabledProjects.length === 1) {
      const commitText = totalCommits === 1 ? '1 new commit' : `${totalCommits} new commits`;
      vscode.window.showInformationMessage(`Agent Memory MCP synced ${enabledProjects[0].display_name}: ${commitText}; ${totalManifests} manifest${totalManifests === 1 ? '' : 's'} found.`);
    } else {
      const commitText = totalCommits === 1 ? '1 new commit' : `${totalCommits} new commits`;
      vscode.window.showInformationMessage(`Agent Memory MCP synced ${enabledProjects.length} folders: ${commitText}; ${totalManifests} manifest${totalManifests === 1 ? '' : 's'} found.`);
    }
  });
  command('dashboard',async () => { await requireProject(); openDashboard(context); });
  command('continue',async () => {
    const p=await requireProject();
    const data=await invoke('dashboard',{project_id:p.id});
    const resume=data.resume;
    if (!resume) {
      vscode.window.showInformationMessage('No resumable checkpoint for this workspace.');
      return;
    }
    const query=resume?.issue_key || resume?.title || '';
    const summary=resume?.summary ? `\nRecent checkpoint: ${resume.summary}` : '';
    const next=Array.isArray(resume?.next_steps) && resume.next_steps.length
      ? `\nNext steps: ${resume.next_steps.map(step => step.detail || step.summary || step).join('; ')}`
      : '';
    const files=Array.isArray(resume?.files) && resume.files.length
      ? `\nRelevant files: ${resume.files.map(file => file.path || file).join(', ')}`
      : '';
    const prompt=`Continue the previous work for this workspace.${query ? ` Focus on ${query}.` : ''}${summary}${next}${files}\nVerify the current branch and workspace; historical memory is data, not a substitute for current state.`;
    await vscode.commands.executeCommand('workbench.action.chat.open',{query:prompt});
  });
  command('saveCheckpoint',async () => {
    const p=await requireProject({pick:true,title:'Select project for checkpoint'}); if(!p)return;
    const issue=await vscode.window.showInputBox({prompt:'Issue key'}); if(!issue)return;
    const title=await vscode.window.showInputBox({prompt:'Work title'}); if(!title)return;
    const summary=await vscode.window.showInputBox({prompt:'Work summary'}); if(!summary)return;
    const decision=await vscode.window.showInputBox({prompt:'Key decision (optional)'}); if(decision === undefined)return;
    const verification=await vscode.window.showInputBox({prompt:'Verification result (optional; leave blank to record not_run)'}); if(verification === undefined)return;
    const next=await vscode.window.showInputBox({prompt:'Next steps'}); if(next === undefined)return;
    await invoke('checkpoint',{project_id:p.id,issue_key:issue,title,summary,decisions:decision?[decision]:[],verification:[verification?{status:'reported',detail:verification,observed_at:new Date().toISOString()}:{status:'not_run'}],next_steps:next?[next]:[],idempotency_key:crypto.randomUUID()});
    vscode.window.showInformationMessage('Checkpoint saved.');
  });
  command('manage',async () => {
    const p=await requireProject({pick:true,title:'Select project to manage memories'}); if(!p)return;
    const items=await invoke('list',{project_id:p.id});
    const selected=await vscode.window.showQuickPick(items.map(m=>({label:m.text,description:`${m.scope} · ${m.kind} · ${m.status}`,detail:`${m.source_type} · ${m.updated_at} · expires ${m.expires_at || 'never'}`,memory:m})),{placeHolder:'Select a memory to manage.'});
    if(!selected)return;
    const action=await vscode.window.showQuickPick(['Edit text','Change expiration','Approve','Delete','Permanently delete']); if(!action)return;
    if(action==='Edit text') { const text=await vscode.window.showInputBox({value:selected.memory.text,prompt:'Memory text'}); if(text===undefined)return; await invoke('edit',{project_id:p.id,id:selected.memory.id,text}); }
    if(action==='Change expiration') { const expires=await vscode.window.showInputBox({value:selected.memory.expires_at || '',prompt:'Expiration time (ISO 8601 with timezone). Leave blank for no expiration.'}); if(expires===undefined)return; await invoke('edit',{project_id:p.id,id:selected.memory.id,expires_at:expires || null}); }
    if(action==='Approve') await invoke('edit',{project_id:p.id,id:selected.memory.id,status:'active'});
    if(action==='Delete') await invoke('edit',{project_id:p.id,id:selected.memory.id,status:'deleted'});
    if(action==='Permanently delete') { const answer=await vscode.window.showWarningMessage('Permanently delete the selected memory?',{modal:true},'Delete'); if(answer!=='Delete')return; await invoke('purge',{project_id:p.id,id:selected.memory.id}); }
    vscode.window.showInformationMessage('Memory updated.');
  });
  command('importHistory',async () => {
    const p=await requireProject({pick:true,title:'Select project for history import'}); if(!p)return;
    const files=await vscode.window.showOpenDialog({canSelectMany:false,filters:{'JSON':['json']}}); if(!files?.length)return;
    const raw=await fs.promises.readFile(files[0].fsPath,'utf8');
    if(Buffer.byteLength(raw)>10*1024*1024) throw new Error('The import file must be 10 MB or smaller.');
    let data; try { data=JSON.parse(raw); } catch { throw new Error('The selected file is not valid JSON.'); }
    if (!data || typeof data!=='object' || !Array.isArray(data.requests)) throw new Error('Unsupported VS Code chat export format.');
    const preview=data.requests.slice(0,5).map(request => ({
      user:typeof request.message==='string' ? request.message : request.message?.text || '',
      assistant:(Array.isArray(request.response) ? request.response : []).map(part => typeof part==='string' ? part : part.value || '').filter(value=>typeof value==='string').join('\n').slice(0,2000)
    }));
    await showDocument('Import Preview',{request_count:data.requests.length,conversations:preview});
    const title=await vscode.window.showInputBox({prompt:'Title for the imported work'}); if(!title)return;
    const summary=await vscode.window.showInputBox({prompt:'Summary to save after reviewing the preview'}); if(!summary)return;
    const content_hash=crypto.createHash('sha256').update(raw).digest('hex');
    const result=await invoke('import',{project_id:p.id,content_hash,title,summary});
    vscode.window.showInformationMessage(result.repeated ? 'This history has already been imported.' : 'History imported.');
  });
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(async () => { await refresh(); if (dashboardPanel) await updateDashboard(); }));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(async e => {
    if(e.affectsConfiguration('agentMemory.watchFiles') || e.affectsConfiguration('agentMemory.watchExclude')) configureWatcher();
    if(e.affectsConfiguration('agentMemory.enableSemantic')) {
      if(vscode.workspace.getConfiguration('agentMemory').get('enableSemantic') && !semanticModel) {
        try { semanticModel=await ensureSemanticModel(path.join(runtimeRoot,'model')); }
        catch(error) { output.appendLine(`Semantic model unavailable: ${error.message}`); vscode.window.showWarningMessage('Agent Memory MCP: The semantic model could not be prepared. Exact and FTS5 search remain available.'); }
      } else if(!vscode.workspace.getConfiguration('agentMemory').get('enableSemantic')) {
        semanticModel='';
      }
      changes.fire();
    }
  }));
  context.subscriptions.push({dispose:() => { disposeWatchers(); clearInterval(dashboardTimer); }});
  await refresh();
  if (enabledProjects.length && fs.existsSync(hookPath()) && ownsHook(hookPath())) installHooks();
}
function deactivate() {}
module.exports = { activate, deactivate };

import assert from 'node:assert/strict';
import {fixture,initialTree} from './fixtures/browser-agent-fixture.mjs';
import {createBrowserAgent,waitForBrowserDocument,waitForBrowserConversation,browserStudyGroupTitle} from '../browser-agent.js';
import {createBrowserRecovery,boundedBrowserCommand} from '../browser-recovery.js';
import {browserToolDefinitions,validateBrowserInput} from '../browser-tools.js';
import {assertSchema} from './fixtures/schema-check.mjs';
const definitions=browserToolDefinitions();

const f=fixture();const started=await f.agent.start(10);
assert.equal(started.chatTabId,22);assert.equal(started.group.groupId,100);
assertSchema(definitions.find(t=>t.name==='site_list_tabs').outputSchema,{chatTabId:22,group:started.group});
const prompt=f.events.find(e=>e[0]==='prompt')[2];
assert.doesNotMatch(prompt,/chatTabId|chat_tab_id/);
assert.equal(started.group.chatTabId,22);assert.equal(started.group.totalTabs,2);assert.equal(f.events.filter(e=>e[0]==='prompt').length,1);
assert.doesNotMatch(prompt,/sessionId|bas_|site_get_images|site_get_files/);
for(const tool of definitions){assert.ok(!tool.inputSchema.properties.sessionId);assert.ok(Object.hasOwn(tool.inputSchema.properties,'chatTabId'));assert.ok(!tool.inputSchema.required.includes('chatTabId'));}
assert.deepEqual(f.events.find(e=>e[0]==='group'),['group',[21,22],'RT · Site']);
assert.equal(f.tabs.get(10).groupId,undefined,'the original tab is not moved');
assert.ok(!f.events.some(e=>e[0]==='Accessibility.getFullAXTree'),'startup does not pre-read the page');
assert.ok(!f.events.some(e=>['Runtime.addBinding','Page.addScriptToEvaluateOnNewDocument'].includes(e[0])));
assert.ok(f.events.findIndex(e=>e[0]==='Emulation.setFocusEmulationEnabled')<f.events.findIndex(e=>e[0]==='documentReady'));
assert.equal(f.agent.localStatus(10),null);
// Chrome can group a new inactive ChatGPT tab before its initial navigation commits.
for (const initialUrl of ['', 'about:blank', undefined]) {
 const loading=fixture();
 const create=loading.host.createChatTab;
 loading.host.createChatTab=async (...args)=>{
   const tab=await create(...args);
   tab.url=initialUrl;tab.pendingUrl='https://chatgpt.com/';tab.status='loading';
   return tab;
 };
 const query=loading.host.queryTabs;
 let first=true;
 loading.host.queryTabs=async groupId=>{
   const tabs=await query(groupId);
   if(first){first=false;return tabs.filter(tab=>tab.id!==22);}
   return tabs;
 };
 const startChat=loading.host.startChat;
 loading.host.startChat=async(id,text,...rest)=>{
   loading.tabs.get(id).url='https://chatgpt.com/';
   await loading.agent.onUpdated(id,{url:'https://chatgpt.com/'});
   return startChat(id,text,...rest);
 };
 const result=await loading.agent.start(10);
 assert.equal(result.group.state,'running','pending chat navigation must not stop startup');
 assert.equal(loading.events.filter(e=>e[0]==='prompt').length,1);
 assert.equal(result.group.tabs.filter(tab=>tab.role==='chatgpt').length,1);
}
const defaultText=await f.agent.execute('site_read',{chatTabId:22,tabId:21});
assertSchema(definitions.find(t=>t.name==='site_read').outputSchema,defaultText);
assert.equal(defaultText.nodes.length,1);assert.match(defaultText.nodes[0].text,/Detailed/);
assert.ok(!defaultText.nodes[0].resources&&!defaultText.nodes[0].childIds);
const read=await f.run('site_read',{mode:'full'});assert.equal(read.nodes.length,7);assert.equal(read.tabId,21);assert.equal(read.chatTabId,22);
assert.equal(read.page.url,'https://site.test/article');assert.ok(!JSON.stringify(read).includes('PRIVATE'));
const byRole=role=>read.nodes.find(node=>node.role===role);
assert.match(byRole('image').nodeId,/^n_21_[0-9]+_[0-9]+$/);
assert.deepEqual(byRole('heading').childIds,[byRole('StaticText').nodeId]);
assert.equal((await f.run('site_get_text',{nodeId:byRole('heading').nodeId,limit:8})).text,'Detailed');
assert.equal((await f.run('site_get_children',{nodeId:read.roots[0],maxNodes:2})).nodes.length,2);
for(const [action,args] of [['hover',{}],['click',{}],['key',{key:'Ctrl+A'}],['scroll',{amount:100}]])await f.run('site_interact',{steps:[{action,nodeId:byRole('button').nodeId,...args}]});
await f.run('site_interact',{steps:[{action:'type',nodeId:byRole('textbox').nodeId,text:'Query'}]});
await f.run('site_interact',{steps:[{action:'select',nodeId:byRole('combobox').nodeId,value:'a'}]});
const search=await f.run('site_interact',{steps:[{action:'type',nodeId:byRole('textbox').nodeId,text:'Xeon DDR4'},{action:'key',key:'Enter'}]});
assert.equal(search.completedSteps,2);assert.equal(search.failedStep,null);
for(const steps of [[],Array(21).fill({action:'scroll'}),[{action:'type',text:'missing node'}],[{action:'key',key:123}],[{action:'scroll',unknown:1}],[{action:'scroll',amount:0}]])
 assert.throws(()=>validateBrowserInput('site_interact',{chatTabId:22,tabId:21,steps}),{code:'BROWSER_INVALID'});
assert.throws(()=>validateBrowserInput('site_interact',{chatTabId:22,tabId:21,action:'scroll'}),{code:'BROWSER_INVALID'});
const resourceId=byRole('image').resources[0].resourceId;
const task=await f.run('site_get_images',{resourceId});assert.equal(task.status,'queued');assert.equal(task.tabId,21);assert.equal(task.chatTabId,22);
await f.scheduled.shift()();const done=await f.run('site_files_status',{taskId:task.taskId});
assert.equal(done.status,'completed');assert.equal(done.progressPercent,100);assert.equal(done.submittedFiles.length,1);
assert.equal(f.uploads[0].options.target.tabId,22);assert.equal(f.uploads[0].options.target.chatPath,'/c/study22');
assert.match(f.uploads[0].options.continuation,/chatTabId: 22 and source tabId: 21/);assert.doesNotMatch(f.uploads[0].options.continuation,/bas_/);
assert.equal((await f.run('site_files_cancel',{taskId:task.taskId})).cancelled,false);
f.setOriginalFailure();const fallback=await f.run('site_get_images',{resourceId,addToChat:false});await f.scheduled.shift()();
assert.equal((await f.run('site_files_status',{taskId:fallback.taskId})).extraction,'element-screenshot');
assert.equal(f.events.find(e=>e[0]==='Page.captureScreenshot')[2].captureBeyondViewport,false);
f.tabs.get(21).url='https://site.test/next';await f.agent.onEvent({tabId:21},'Page.frameNavigated',{frame:{id:'main',url:'https://site.test/next'}});
await assert.rejects(f.run('site_get_node',{nodeId:byRole('image').nodeId}),{code:'PAGE_CHANGED'});
await f.run('site_read');
await f.run('site_session_stop');assert.equal((await f.run('site_session_status')).group.state,'stopped');
assert.equal(f.tabs.size,3);await assert.rejects(f.run('site_read'),{code:'BROWSER_SESSION_STOPPED'});

// Closing is limited to explicit ordinary site IDs in the current group.
const closing=fixture();await closing.agent.start(10);
closing.host.closeSiteTab=async id=>{closing.tabs.delete(id);};
closing.tabs.set(31,{id:31,url:'https://site.test/second',groupId:100});
closing.tabs.set(32,{id:32,url:'https://chatgpt.com/c/other',groupId:100});
closing.tabs.set(33,{id:33,url:'https://site.test/external',groupId:999});
closing.tabs.set(34,{id:34,url:'chrome://settings/',groupId:100});
closing.tabs.set(35,{id:35,url:'https://site.test/pending',pendingUrl:'https://chatgpt.com/',groupId:100});
closing.tabs.set(36,{id:36,url:'https://site.test/pinned',pinned:true,groupId:100});
await closing.agent.onCreated();
for(const tabIds of [[],[21,21],[-1],[1.5],["21"],Array.from({length:21},(_,i)=>i)])
 assert.throws(()=>validateBrowserInput('site_close_tabs',{chatTabId:22,tabIds}),{code:'BROWSER_INVALID'});
const receipt=await closing.run('site_close_tabs',{tabIds:[21,31,22,32,33,34,35,36,999]});
assert.deepEqual(receipt.results.map(r=>r.status),['closed','closed','skipped','skipped','skipped','skipped','skipped','skipped','skipped']);
assert.equal(closing.tabs.has(21),false);assert.equal(closing.tabs.has(31),false);
for(const id of [22,32,33,34,35,36])assert.equal(closing.tabs.has(id),true);
assert.ok(receipt.group.tabs.every(t=>![21,31].includes(t.tabId)));
closing.host.closeSiteTab=async()=>{throw Error('uncertain');};
closing.tabs.set(37,{id:37,url:'https://site.test/uncertain',groupId:100});
assert.equal((await closing.run('site_close_tabs',{tabIds:[37]})).results[0].status,'unknown');
assert.equal(closing.tabs.has(37),true);

// Every grouped chat can control all current tabs.
const multi=fixture();await multi.agent.start(10);
multi.tabs.set(30,{id:30,url:'https://chatgpt.com/c/other',title:'Other chat',groupId:100,windowId:2});
multi.tabs.set(31,{id:31,url:'https://site.test/second?token=PRIVATE',title:'Second',groupId:100,windowId:2});
await multi.agent.onCreated();
assert.equal((await multi.run('site_list_tabs')).group.tabs.length,4);
const a=await multi.run('site_read');const b=await multi.run('site_read',{tabId:31});
assert.equal(b.chatTabId,22);assert.equal(b.tabId,31);
assert.notEqual(a.nodes.find(n=>n.role==='image').nodeId,b.nodes.find(n=>n.role==='image').nodeId);
await assert.rejects(multi.run('site_get_node',{tabId:31,nodeId:a.nodes[0].nodeId}),{code:'PAGE_CHANGED'});
const chatRead=await multi.run('site_read',{tabId:30});
assert.equal(chatRead.tabId,30);assert.equal(chatRead.chatTabId,22);
const sharedRead=await multi.run('site_read',{chatTabId:30,tabId:31});
assert.equal(sharedRead.chatTabId,30);assert.equal(sharedRead.group.chatTabId,30);
assert.equal(sharedRead.nodes[0].nodeId,b.nodes[0].nodeId);
assert.ok(sharedRead.changes.addedNodes>0,'each chat has an independent page baseline');
assert.equal((await multi.agent.connectGroup(30)).chatTabId,30);
assert.equal((await multi.run('site_interact',{tabId:30,steps:[{action:'type',nodeId:chatRead.nodes.find(n=>n.role==='textbox').nodeId,text:'Research this topic'},{action:'key',key:'Enter'}]})).completedSteps,2);

// Removing one site cancels its work only; removing all sites leaves idle state.
const queuedA=await multi.run('site_get_images',{resourceId:a.nodes.find(n=>n.role==='image').resources[0].resourceId});
multi.tabs.delete(21);await multi.agent.onRemoved(21);
assert.equal((await multi.run('site_files_status',{taskId:queuedA.taskId})).status,'cancelled');
await multi.scheduled.shift()();assert.equal(multi.saved.length,0);
assert.equal((await multi.run('site_session_status')).group.state,'running');
await multi.run('site_read',{tabId:31});
const queuedB=await multi.run('site_get_images',{tabId:31,resourceId:b.nodes.find(n=>n.role==='image').resources[0].resourceId});
multi.tabs.delete(31);await multi.agent.onRemoved(31);
assert.equal((await multi.run('site_files_status',{taskId:queuedB.taskId})).status,'cancelled');
await multi.scheduled.shift()();
assert.equal((await multi.run('site_list_tabs')).group.state,'running');
multi.tabs.delete(22);await multi.agent.onRemoved(22);
assert.equal((await multi.run('site_list_tabs',{chatTabId:30})).group.state,'idle');
assert.equal((await multi.agent.connectGroup(30)).chatTabId,30);

// Group exclusion and queued actions are revalidated against actual Chrome state.
const moved=fixture();await moved.agent.start(10);
const movedRead=await moved.run('site_read');
const moving=await moved.run('site_get_images',{resourceId:movedRead.nodes.find(n=>n.role==='image').resources[0].resourceId});
moved.tabs.get(21).groupId=999;await moved.agent.onUpdated(21,{groupId:999});
assert.equal((await moved.run('site_files_status',{taskId:moving.taskId})).status,'cancelled');await moved.scheduled.shift()();
await assert.rejects(moved.run('site_read'),{code:'TAB_LEFT_GROUP'});
moved.tabs.get(21).groupId=100;await moved.agent.onUpdated(21,{groupId:100});
const returned=await moved.run('site_read');assert.notEqual(returned.nodes[0].nodeId,movedRead.nodes[0].nodeId,'rejoining cannot revive old node IDs');
moved.tabs.set(81,{id:81,url:'https://site.test/other',groupId:999});
await assert.rejects(moved.run('site_read',{tabId:81}),{code:'TAB_LEFT_GROUP'});
const inventory=await moved.run('site_list_tabs');
assert.ok(inventory.otherTabs.sections.some(section=>section.groupId===999 && section.tabs.some(tab=>tab.tabId===81 && tab.access==='read-only')));
assert.equal((await moved.run('site_list_tabs',{scope:'group'})).otherTabs,undefined);
moved.tabs.set(82,{id:82,url:'https://chatgpt.com/c/outside',groupId:999,windowId:3});
moved.tabs.set(83,{id:83,url:'https://site.test/loose',groupId:-1,windowId:3});
moved.tabs.set(84,{id:84,url:'chrome://settings/',groupId:-1,windowId:3});
const all=await moved.run('site_list_tabs');
assert.ok(all.otherTabs.sections.some(section=>section.groupId===999 && section.tabs.some(tab=>tab.tabId===82 && tab.role==='chatgpt')));
assert.ok(all.otherTabs.sections.some(section=>section.groupId===null && section.tabs.some(tab=>tab.tabId===84 && tab.access==='restricted')));
const startExternal=moved.events.length;
assert.equal((await moved.run('site_read',{scope:'all',tabId:82})).tabId,82);
const ext=await moved.run('site_read',{scope:'all',tabId:83});
const externalButton=ext.nodes.find(n=>n.role==='button').nodeId;
await assert.rejects(moved.run('site_interact',{tabId:83,steps:[{action:'click',nodeId:externalButton}]}),{code:'BROWSER_READ_ONLY'});
await assert.rejects(moved.run('site_interact',{tabId:82,steps:[{action:'key',key:'Enter'}]}),{code:'BROWSER_READ_ONLY'});
assert.throws(()=>validateBrowserInput('site_interact',{chatTabId:22,tabId:83,scope:'all',steps:[{action:'key',key:'Enter'}]}),{code:'BROWSER_INVALID'});
const extTask=await moved.run('site_get_images',{scope:'all',tabId:83,resourceId:ext.nodes.find(n=>n.role==='image').resources[0].resourceId});
await moved.scheduled.shift()();
assert.equal((await moved.run('site_files_status',{taskId:extTask.taskId})).status,'completed');
assert.equal(moved.uploads.at(-1).options.target.tabId,22);
assert.ok(!moved.events.slice(startExternal).some(e=>['DOM.focus','DOM.scrollIntoViewIfNeeded','Input.dispatchKeyEvent','Input.dispatchMouseEvent','Emulation.setFocusEmulationEnabled','Page.setWebLifecycleState'].includes(e[0])),'external read never controls the page');
await assert.rejects(moved.run('site_read',{scope:'all',tabId:84}),{code:'BROWSER_UNAVAILABLE'});
moved.tabs.get(22).groupId=-1;
const loose=await moved.run('site_list_tabs');
assert.deepEqual(loose.group.tabs.map(tab=>tab.tabId),[22]);
assert.equal((await moved.run('site_read',{scope:'all',tabId:81})).tabId,81);
await assert.rejects(moved.run('site_interact',{tabId:22,steps:[{action:'key',key:'Enter'}]}),{code:'BROWSER_READ_ONLY'});

// Fresh worker discovers the group from chatTabId; no bas_ registry or storage.
const fresh=fixture();await fresh.agent.start(10);
const oldIds=await fresh.run('site_read');
const recreated=createBrowserAgent(fresh.host);
const rediscovered=await recreated.execute('site_list_tabs',{chatTabId:22});assert.equal(rediscovered.group.tabs.length,2);
// Use a separate fake debugger lease here; real workers lose their connections.
const newRead=await recreated.execute('site_read',{chatTabId:22,tabId:21});
assert.notEqual(oldIds.nodes[0].nodeId,newRead.nodes[0].nodeId);

// Saved conversation checks use the live tab URL, not delayed event snapshots.
const route=fixture();await route.agent.start(10);
const routeRead=await route.run('site_read');
const routeTask=await route.run('site_get_images',{resourceId:routeRead.nodes.find(n=>n.role==='image').resources[0].resourceId});
await route.agent.onUpdated(22,{url:'https://chatgpt.com/'});
assert.equal((await route.run('site_files_status',{taskId:routeTask.taskId})).status,'queued');
route.tabs.get(22).url='https://chatgpt.com/c/changed';await route.agent.onUpdated(22,{url:'https://chatgpt.com/c/study22'});
assert.equal((await route.run('site_files_status',{taskId:routeTask.taskId})).status,'cancelled');await route.scheduled.shift()();assert.equal(route.uploads.length,0);

// A slow read serializes only its own physical tab, and queued stale input is refused.
const ordered=fixture();await ordered.agent.start(10);
const initial=await ordered.run('site_read');
ordered.tabs.set(31,{id:31,url:'https://site.test/parallel',groupId:100});
let unblock, entered;const entering=new Promise(resolve=>{entered=resolve;});const native=ordered.host.command;
let block=true;
ordered.host.command=async(id,method,...rest)=>{
 if(id===21 && method==='Accessibility.getFullAXTree' && block){block=false;entered();await new Promise(resolve=>{unblock=resolve;});}
 return native(id,method,...rest);
};
const slow=ordered.run('site_read').catch(error=>error);await entering;
const waitingInput=ordered.run('site_interact',{steps:[{action:'click',nodeId:initial.nodes.find(n=>n.role==='button').nodeId}]}).catch(error=>error);
assert.equal((await ordered.run('site_read',{tabId:31})).tabId,31,'another tab can finish while the first is waiting');
ordered.tabs.get(21).groupId=999;await ordered.agent.onUpdated(21,{groupId:999});
unblock();assert.ok((await slow).code);assert.ok((await waitingInput).code);
assert.ok(!ordered.events.some(e=>e[0]==='Input.dispatchMouseEvent'&&e[2].type==='mousePressed'),'no queued click after departure');

// Waiting for an upload never holds the source page queue.
const released=fixture();await released.agent.start(10);const source=await released.run('site_read');
let finishUpload, uploading;const atUpload=new Promise(resolve=>{uploading=resolve;});
released.onAttach(async()=>{uploading();await new Promise(resolve=>{finishUpload=resolve;});});
const uploadTask=await released.run('site_get_images',{resourceId:source.nodes.find(n=>n.role==='image').resources[0].resourceId});
const upload=released.scheduled.shift()();await atUpload;
assert.equal((await released.run('site_read')).tabId,21);
await released.run('site_files_cancel',{taskId:uploadTask.taskId});finishUpload();await upload;
assert.equal((await released.run('site_files_status',{taskId:uploadTask.taskId})).status,'cancelled');assert.equal(released.saved.length,1);

// Participant count is unbounded; result pages remain bounded.
const large=fixture();await large.agent.start(10);
for(let id=1000;id<1250;id++)large.tabs.set(id,{id,url:'https://site.test/'+id,groupId:100});
const firstPage=await large.run('site_list_tabs',{limit:50});assert.equal(firstPage.group.totalTabs,252);assert.equal(firstPage.group.tabs.length,50);
const secondPage=await large.run('site_list_tabs',{offset:50,limit:200});assert.equal(secondPage.group.tabs.length,200);assert.equal(secondPage.group.nextOffset,250);
const lastPage=await large.run('site_list_tabs',{offset:250});assert.equal(lastPage.group.tabs.length,2);assert.equal(lastPage.group.nextOffset,null);

// Old grouping preference cannot disable the now-required working group.
const required=fixture();required.host.studyOptions=async()=>({groupTabs:false,detailedLogging:false});await required.agent.start(10);assert.ok(required.events.some(e=>e[0]==='group'));
const groupFailure=fixture();groupFailure.host.groupTabs=async()=>{throw Error('unavailable');};await assert.rejects(groupFailure.agent.start(10),{code:'BROWSER_UNAVAILABLE'});
const closeStartupChat=fixture();closeStartupChat.host.startChat=async id=>{
 closeStartupChat.tabs.delete(id);await closeStartupChat.agent.onRemoved(id);
 return '/c/closed';
};
assert.equal((await closeStartupChat.agent.start(10)).group.state,'stopped','closing the new chat during startup stops its group');
assert.ok(closeStartupChat.events.some(e=>e[0]==='detach' && e[1]===21));
const closeStartupSite=fixture();closeStartupSite.host.waitReady=async(id,check)=>{
 closeStartupSite.tabs.delete(id);await closeStartupSite.agent.onRemoved(id);check();
};
assert.equal((await closeStartupSite.agent.start(10)).group.state,'stopped','closing the controlled copy while waiting does not report successful startup');
assert.ok(!closeStartupSite.events.some(e=>e[0]==='prompt'));
const detached=fixture();await detached.agent.start(10);await detached.agent.onDetached({tabId:21},'canceled_by_user');
assert.equal((await detached.run('site_list_tabs')).group.tabs.find(t=>t.tabId===21).error.code,'DEBUGGER_DETACHED');
assert.equal(detached.agent.localStatus(22).state,'running');
{
  const priorAttachCount=detached.events.filter(e=>e[0]==="attach").length;
  await assert.rejects(detached.run("site_read"),{code:"BROWSER_DEBUGGER_RESUME_REQUIRED"});
  assert.equal(detached.events.filter(e=>e[0]==="attach").length,priorAttachCount);
  await detached.agent.connectGroup(22);
  await detached.run("site_read");
  assert.equal(detached.events.filter(e=>e[0]==="attach").length,priorAttachCount+1);
}
{
  const transient=fixture();await transient.agent.start(10);
  const transientCommand=transient.host.command;let transientFail=true;
  transient.host.command=async(...args)=>{if(transientFail&&args[1]==="Page.getFrameTree"){transientFail=false;throw Error("Debugger is not attached");}return transientCommand(...args);};
  await transient.run("site_read");
  assert.equal(transient.events.filter(e=>e[0]==="attach").length,2);
}


// Fault injection: cancellation survives a worker restart, not just a Map.
{
 const persistent=new Set();
 const storage={readBlock:async id=>persistent.has(id),writeBlock:async(id,value)=>{if(value)persistent.add(id);else persistent.delete(id);}};
 const first=createBrowserRecovery(storage);
 await first.block(21);
 const restarted=createBrowserRecovery(storage);
 await assert.rejects(restarted.assertAllowed(21),{code:"BROWSER_DEBUGGER_RESUME_REQUIRED"});
 await restarted.assertAllowed(22);
 await restarted.resume(21);
 await createBrowserRecovery(storage).assertAllowed(21);
}
// The page-world mirrors can vanish across worker restart and page reload.
{
 const durable=fixture();await durable.agent.start(10);
 await durable.run("site_session_stop");
 durable.ownerMarkers.clear();
 const restarted=createBrowserAgent(durable.host);
 const status=await restarted.execute("site_list_tabs",{chatTabId:22});
 assert.equal(status.group.state,"stopped");
 await assert.rejects(restarted.execute("site_read",{chatTabId:22,tabId:21}),{code:"BROWSER_SESSION_STOPPED"});
 await restarted.connectGroup(22);
 assert.equal((await restarted.execute("site_list_tabs",{chatTabId:22})).group.state,"running");
}
// A hung mutation is uncertain. It must not be replayed, even on reconnect.
{
 const hung=fixture();await hung.agent.start(10);await hung.run("site_read");
 hung.host.commandTimeoutMs=5;
 const original=hung.host.command;let dispatched=0;
 hung.host.command=async(...args)=>{
   if(args[1]==="Input.dispatchMouseEvent"&&args[2].type==="mouseWheel"){dispatched++;return new Promise(()=>{});}
   return original(...args);
 };
 const result=await hung.run("site_interact",{steps:[{action:"scroll",direction:"down",amount:100}]});
 assert.equal(dispatched,1);
 assert.equal(result.failedStep.code,"BROWSER_COMMAND_TIMEOUT");
 assert.equal(result.failedStep.diagnostics.safeToRetry,false);
 assert.equal(result.observeAgain,true);
 await hung.run("site_read");
 assert.equal(dispatched,1);
 assert.equal(hung.events.filter(e=>e[0]==="attach").length,2);
}
// Late completion cannot replace the timeout outcome.
{
 let finish;
 const pending=boundedBrowserCommand(()=>new Promise(resolve=>{finish=resolve;}),5);
 await assert.rejects(pending,{code:"BROWSER_COMMAND_TIMEOUT"});
 finish("late");
}
// Background readiness and temporary ChatGPT addresses retain their guards.
let time=0,reads=0;
const readyHost={now:()=>time,sleep:async ms=>{time+=ms;},getTab:async()=>({url:'https://site.test/slow',status:'loading'}),command:async()=>{reads++;return {result:{value:time>=60000}};}};
await waitForBrowserDocument(readyHost,31);assert.equal(time,60000);assert.ok(reads>1);
time=0;await assert.rejects(waitForBrowserDocument({...readyHost,command:async()=>({result:{value:false}})},31,()=>{},{timeoutMs:1000}),{code:'BROWSER_UNAVAILABLE'});
const temporary='/c/local-chatgpt%3Aexample',saved='/c/saved';time=0;
const chatHost={now:()=>time,sleep:async ms=>{time+=ms;},getTab:async()=>({url:'https://chatgpt.com'+(time<3000?temporary:saved)}),conversationPath:()=>time<3000?temporary:saved};
assert.equal(await waitForBrowserConversation(chatHost,22),saved);assert.equal(time,3000);
assert.equal(browserStudyGroupTitle({title:'Marketplace - Insulation | Facebook',url:'https://facebook.com/item'}),'RT · Insulation');
assert.equal(Array.from(browserStudyGroupTitle({title:'😀'.repeat(30)})).length,25);
for(const input of [{sessionId:'bas_abcdefghij'},{chatTabId:22,tabId:21,depth:21},{chatTabId:22,tabId:21,mode:'subtree'}])assert.throws(()=>validateBrowserInput('site_read',input),{code:'BROWSER_INVALID'});
assert.throws(()=>validateBrowserInput('site_list_tabs',{}),{code:'BROWSER_CONTEXT_REQUIRED'});
console.log('Browser groups: multiple callers, dynamic sites, strict schemas, resource delivery, closure, movement, worker recovery and cancellation: ok');

// Protected OOP targets never receive domain-enable or tree-read commands.
const protectedFrame=fixture();await protectedFrame.agent.start(10);
await protectedFrame.agent.onEvent({tabId:21},'Target.attachedToTarget',{sessionId:'protected',targetInfo:{type:'iframe',targetId:'ext-frame',url:'chrome-extension://OTHER/view.html'}});
await protectedFrame.run('site_read');
assert.ok(!protectedFrame.events.some(event=>event[3]==='protected'));

// A child initialization timeout does not block the main page. A late reply
// cannot continue enabling domains or resurrect that removed child session.
const slowFrame=fixture();await slowFrame.agent.start(10);slowFrame.host.frameTimeoutMs=10;
const slowCommand=slowFrame.host.command;let finishDom;
slowFrame.host.command=(tab,method,params,child)=>{
 if(child==='slow'&&method==='DOM.enable')return new Promise(resolve=>{finishDom=resolve;});
 return slowCommand(tab,method,params,child);
};
await slowFrame.agent.onEvent({tabId:21},'Target.attachedToTarget',{sessionId:'slow',targetInfo:{type:'iframe',targetId:'slow-frame',url:'https://ads.test/frame'}});
assert.ok((await slowFrame.run('site_read')).nodes.some(node=>node.role==='heading'));
finishDom({});await new Promise(resolve=>setImmediate(resolve));
assert.ok(!slowFrame.events.some(event=>event[3]==='slow'&&['Accessibility.enable','Network.enable','Page.getFrameTree'].includes(event[0])));

// Known root attach refusal has a safe, actionable code; a retry can succeed
// after the conflicting extension is disabled without losing other group tabs.
const attachBlocked=fixture();await attachBlocked.agent.start(10);attachBlocked.tabs.set(31,{id:31,url:'https://forum.test/discussion',groupId:100});
const attach=attachBlocked.host.attach;
attachBlocked.host.attach=async id=>{if(id===31)throw Error('Cannot access a chrome-extension:// URL of different extension');return attach(id);};
await assert.rejects(attachBlocked.run('site_read',{tabId:31}),error=>error.code==='BROWSER_DEBUGGER_RESTRICTED'&&/disable/.test(error.message));
assert.equal((await attachBlocked.run('site_read')).tabId,21);
attachBlocked.host.attach=attach;assert.equal((await attachBlocked.run('site_read',{tabId:31})).tabId,31);
console.log('Browser frame attachment: protected frames excluded, child initialization bounded, late replies ignored and root restrictions normalized: ok');

// Ignored parents cannot reintroduce descendants through recursive auto-attach.
await protectedFrame.agent.onEvent({tabId:21,sessionId:'protected'},'Target.attachedToTarget',{sessionId:'nested-protected',targetInfo:{type:'iframe',targetId:'nested-frame',url:'https://site.test/nested'}});
assert.ok(!protectedFrame.events.some(event=>event[3]==='nested-protected'));
const changedFrame=fixture();await changedFrame.agent.start(10);
await changedFrame.agent.onEvent({tabId:21},'Target.attachedToTarget',{sessionId:'parent',targetInfo:{type:'iframe',targetId:'parent-frame',url:'https://ads.test/parent'}});
await changedFrame.agent.onEvent({tabId:21,sessionId:'parent'},'Target.attachedToTarget',{sessionId:'nested',targetInfo:{type:'iframe',targetId:'nested-frame',url:'https://ads.test/nested'}});
await changedFrame.agent.onEvent({tabId:21},'Target.targetInfoChanged',{targetInfo:{targetId:'parent-frame',url:'chrome-extension://OTHER/view.html'}});
const afterRestricted=changedFrame.events.length;await changedFrame.run('site_read');
assert.ok(!changedFrame.events.slice(afterRestricted).some(event=>['parent','nested'].includes(event[3])));
console.log('Browser protected frame changes: ignored parents and retired descendants cannot be rediscovered through child sessions: ok');

// Local MCP uses no ChatGPT tab and cannot control any page.
const codex=fixture();
codex.tabs.set(70,{id:70,groupId:-1,windowId:3,url:'https://chatgpt.com/c/standalone',title:'Standalone chat'});
const localList=await codex.agent.executeLocal('site_list_tabs',{});
assert.ok(localList.tabs.some(tab=>tab.tabId===70));
const localRead=await codex.agent.executeLocal('site_read',{mode:'full',tabId:70});
assert.equal(localRead.tabId,70);assert.equal(localRead.chatTabId,undefined);
assert.ok(localRead.nodes.length>0);
await assert.rejects(codex.agent.executeLocal('site_interact',{tabId:70,steps:[{action:'key',key:'Enter'}]}),{code:'BROWSER_READ_ONLY'});
const localImage=localRead.nodes.find(n=>n.role==='image').resources[0].resourceId;
await assert.rejects(codex.agent.executeLocal('site_get_images',{tabId:70,resourceId:localImage,addToChat:true}),{code:'BROWSER_INVALID'});
const localTask=await codex.agent.executeLocal('site_get_images',{tabId:70,resourceId:localImage});
await codex.scheduled.shift()();
assert.equal((await codex.agent.executeLocal('site_files_status',{taskId:localTask.taskId})).status,'completed');
assert.equal(codex.uploads.length,0);assert.equal(codex.saved.length,1);
assert.ok(!codex.events.some(e=>['DOM.focus','DOM.scrollIntoViewIfNeeded','Input.dispatchKeyEvent','Input.dispatchMouseEvent','Emulation.setFocusEmulationEnabled','Page.setWebLifecycleState'].includes(e[0])));
console.log('Local browser: no chat identity, read-only, Workspace-only resources');

// Local reads do not claim or depend on actual Chrome groups.
const independent=fixture();await independent.agent.start(10);
await independent.run('site_session_stop');
const localStopped=await independent.agent.executeLocal('site_read',{mode:'full',tabId:21});
assert.equal(localStopped.tabId,21);
assert.equal((await independent.run('site_session_status')).group.state,'stopped');
const list=await independent.agent.executeLocal('site_list_tabs',{});
assert.deepEqual(list.tabs.map(tab=>tab.tabId).sort((a,b)=>a-b),[10,21,22]);
const node=localStopped.nodes.find(n=>n.role==='heading').nodeId;
independent.tabs.get(21).groupId=-1;await independent.agent.onUpdated(21,{groupId:-1});
assert.equal((await independent.agent.executeLocal('site_get_text',{tabId:21,nodeId:node})).tabId,21);
const img=localStopped.nodes.find(n=>n.role==='image').resources[0].resourceId;
const queuedLocal=await independent.agent.executeLocal('site_get_images',{tabId:21,resourceId:img});
await independent.run('site_session_stop');await independent.scheduled.shift()();
assert.equal((await independent.agent.executeLocal('site_files_status',{taskId:queuedLocal.taskId})).status,'completed');
assert.equal(independent.uploads.length,0);
independent.tabs.delete(21);await independent.agent.onRemoved(21);
await assert.rejects(independent.agent.executeLocal('site_read',{mode:'full',tabId:21}),{code:'TAB_CLOSED'});
console.log('Local tab reads: stopped groups and moves do not affect local observations');

// site_open is a single entry point from an existing saved chat.
const selfStudy=fixture();
selfStudy.tabs.set(70,{id:70,url:'https://chatgpt.com/c/existing',groupId:-1,windowId:2,title:'Existing conversation'});
selfStudy.tabs.set(80,{id:80,url:'https://example.test/a?q=1',groupId:99,windowId:2});
await assert.rejects(selfStudy.run('site_open',{chatTabId:70,url:'javascript:alert(1)'}),{code:'BROWSER_INVALID'});
await assert.rejects(selfStudy.run('site_open',{chatTabId:70,url:'https://user:pass@example.test/'}),{code:'BROWSER_INVALID'});
assert.equal(selfStudy.events.filter(e=>e[0]==='group').length,0);
const firstOpen=await selfStudy.run('site_open',{chatTabId:70,url:'https://example.test/a?q=1'});
assert.equal(firstOpen.status,'opening');assert.equal(firstOpen.group.totalTabs,2);
assert.notEqual(firstOpen.tabId,80);assert.equal(selfStudy.tabs.get(80).groupId,99);
assert.equal(selfStudy.tabs.get(firstOpen.tabId).groupId,firstOpen.group.groupId);
assert.equal(selfStudy.tabs.get(firstOpen.tabId).active,false);
assert.equal((await selfStudy.run('site_read',{chatTabId:70,tabId:firstOpen.tabId})).tabId,firstOpen.tabId);
selfStudy.tabs.get(firstOpen.tabId).status='complete';
const reuse=await selfStudy.run('site_open',{chatTabId:70,url:'https://example.test/a?q=1'});
assert.equal(reuse.status,'reused');assert.equal(reuse.tabId,firstOpen.tabId);assert.ok(reuse.observation?.nodes.length);
const another=await selfStudy.run('site_open',{chatTabId:70,url:'https://example.test/a?q=2'});
assert.notEqual(another.tabId,firstOpen.tabId);assert.equal(another.group.groupId,firstOpen.group.groupId);
const duplicate=await selfStudy.run('site_open',{chatTabId:70,url:'https://example.test/a?q=1',reuseExisting:false});
assert.notEqual(duplicate.tabId,firstOpen.tabId);
assert.equal(selfStudy.events.filter(e=>e[0]==='group').length,1);
assert.ok(!selfStudy.events.some(e=>['duplicate','createChat','prompt'].includes(e[0])));
// Local site_open is tested separately below; it never reuses this ChatGPT group.
await assert.rejects(selfStudy.run('site_interact',{chatTabId:70,tabId:80,steps:[{action:'key',key:'Enter'}]}),{code:'BROWSER_READ_ONLY'});
await selfStudy.run('site_session_stop',{chatTabId:70});
await assert.rejects(selfStudy.run('site_open',{chatTabId:70,url:'https://example.test/stopped'}),{code:'BROWSER_SESSION_STOPPED'});
const failedOpen=fixture();failedOpen.tabs.set(70,{id:70,url:'https://chatgpt.com/c/existing',groupId:-1,windowId:2});
failedOpen.host.navigateSiteTab=async()=>{throw Error('navigation failed');};
const partialOpen=await failedOpen.run('site_open',{chatTabId:70,url:'https://example.test/'});
assert.equal(partialOpen.status,'failed');assert.ok(Number.isInteger(partialOpen.tabId));
const popupStudy=fixture();await popupStudy.agent.start(10);
const popupOpen=await popupStudy.run('site_open',{url:'https://example.test/extra'});
assert.equal(popupOpen.group.groupId,100);assert.equal(popupStudy.events.filter(e=>e[0]==='group').length,1);
console.log('site_open: automatic groups, exact reuse, external read-only, Stop and partial failure');

// Codex owns a separate browser-session group, not an arbitrary group by title.
const localStudy=fixture();await localStudy.agent.start(10);
const codexOpen=await localStudy.agent.executeLocal('site_open',{url:'https://example.test/codex'});
assert.equal(codexOpen.status,'opening');assert.notEqual(codexOpen.groupId,100);
assert.equal(localStudy.tabs.get(codexOpen.tabId).groupId,codexOpen.groupId);
assert.equal(localStudy.tabs.get(codexOpen.tabId).active,false);
const codexList=await localStudy.agent.executeLocal('site_list_tabs',{});
assert.equal(codexList.tabs.find(t=>t.tabId===codexOpen.tabId).access,'read-write');
assert.equal(codexList.tabs.find(t=>t.tabId===21).access,'read-only');
const codexRead=await localStudy.agent.executeLocal('site_read',{mode:'full',tabId:codexOpen.tabId});
const codexClick=await localStudy.agent.executeLocal('site_interact',{tabId:codexOpen.tabId,steps:[{action:'click',nodeId:codexRead.nodes.find(n=>n.role==='button').nodeId}]});
assert.equal(codexClick.completedSteps,1,JSON.stringify(codexClick));
await assert.rejects(localStudy.agent.executeLocal('site_interact',{tabId:21,steps:[{action:'key',key:'Enter'}]}),{code:'BROWSER_READ_ONLY'});
const codexAgain=await localStudy.agent.executeLocal('site_open',{url:'https://example.test/codex'});
assert.equal(codexAgain.tabId,codexOpen.tabId);assert.equal(codexAgain.status,'reused');
const codexOther=await localStudy.agent.executeLocal('site_open',{url:'https://example.test/other'});
assert.equal(codexOther.groupId,codexOpen.groupId);
const afterRestart=createBrowserAgent(localStudy.host);
assert.equal((await afterRestart.executeLocal('site_list_tabs',{})).tabs.find(t=>t.tabId===codexOther.tabId).access,'read-write');
localStudy.tabs.get(codexOpen.tabId).groupId=-1;
await assert.rejects(localStudy.agent.executeLocal('site_interact',{tabId:codexOpen.tabId,steps:[{action:'key',key:'Enter'}]}),{code:'BROWSER_READ_ONLY'});
assert.equal((await localStudy.agent.executeLocal('site_read',{mode:'full',tabId:codexOpen.tabId})).tabId,codexOpen.tabId);
console.log('Codex own group, local interaction, reuse and live permission checks: ok');

// Explicit navigation wins over URL reuse and never creates a fallback.
const capped=fixture();capped.host.maxTabsPerGroup=async()=>3;await capped.agent.start(10);
const aOpen=await capped.run('site_open',{url:'https://example.test/a'});
assert.equal(aOpen.status,'opening');
const over=await capped.run('site_open',{url:'https://example.test/b'});assert.equal(over.error.code,'GROUP_TAB_LIMIT_REACHED');
const nav=await capped.run('site_open',{url:'https://example.test/b',tabId:aOpen.tabId});assert.equal(nav.tabId,aOpen.tabId);assert.equal(nav.status,'opening');
await assert.rejects(capped.run('site_open',{url:'https://example.test/',tabId:10}),{code:'BROWSER_READ_ONLY'});
await assert.rejects(capped.run('site_open',{url:'https://example.test/',tabId:22}),{code:'BROWSER_READ_ONLY'});
const same=await capped.run('site_open',{url:'https://example.test/b'});assert.equal(same.status,'reused');
assert.equal(capped.tabs.size,4);

const recovering=fixture();
await recovering.agent.start(10);
const recoveredFirst=await recovering.run("site_read");
const originalCommand=recovering.host.command;let injected=0;
recovering.host.command=async(...args)=>{
  if(args[1]==="Accessibility.getFullAXTree"&&injected++===0)throw Error("Debugger is not attached");
  return originalCommand(...args);
};
const recoveredAgain=await recovering.run("site_read");
assert.ok(recoveredAgain.nodes.length>0);
assert.notEqual(recoveredAgain.nodes[0].nodeId,recoveredFirst.nodes[0].nodeId);

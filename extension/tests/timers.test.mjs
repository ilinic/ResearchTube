import assert from 'node:assert/strict';
import { LEGACY_SITE_TOOL_NAMES } from '../browser-tools.js';
import { CORE_OPERATIONS } from '../core-tools.js';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { TIMER_TOOL_NAMES, timerDefinitions, validateTimerInput, normalizeTimerResult, timerTaskSchema } from '../timers.js';
import { normalizeTaskTabId, createTaskCompletionDelivery, timerChatAddress, selectRepeatingTimerTarget } from "../task-chat.js";
import { pruneCompletedTasks } from '../task-history.js';

assert.deepEqual(TIMER_TOOL_NAMES, ['timer_start', 'timer_status', 'timer_cancel']);
const definitions = timerDefinitions({ readOnlyHint: true }, { readOnlyHint: false });
assert.equal(definitions.length, 3);
assert.match(definitions[0].description, /persistent repeating timer/);
assert.match(definitions[0].description, /No one-shot mode/);
assert.equal(definitions[0].inputSchema.additionalProperties, false);
assert.deepEqual(definitions[0].inputSchema.required,["duration"]);
for(const field of ["repeat","until","clockSource"])assert.ok(!Object.hasOwn(definitions[0].inputSchema.properties,field));
assert.deepEqual(validateTimerInput('timer_start', { duration: 2 }), { duration: 2 });
assert.deepEqual(validateTimerInput('timer_start', { duration: .5, unit: 'hours', timeZone: 'Pacific/Auckland' }), { duration: .5, unit: 'hours', timeZone: 'Pacific/Auckland' });
for (const input of [{}, {duration:0}, {duration:.5}, {duration:1,repeat:false}, {duration:1,repeat:true}, {duration:1, until:'x'}, {duration:true}, {duration:-1}, {duration:Infinity}, {duration:NaN}, {duration:1, unit:'days'}, {until:'13:00'}, {until:'2026-10-06T13:00:00Z', unit:'seconds'}, {duration:1, clockSource:null}, {duration:1, clockSource:"internet"}, {duration:1, timeZone:'bogus'}, {duration:1, localTimeZone:'UTC'}, {duration:1, other:true}]) {
  assert.throws(() => validateTimerInput('timer_start', input), e => e.code === 'TIMER_INVALID');
}
assert.throws(() => validateTimerInput('timer_status', {taskId:'tsk_abcdefghij', extra:true}), e => e.code === 'TIMER_INVALID');
assert.throws(() => validateTimerInput('timer_cancel', {taskId:42}), e => e.code === 'TIMER_INVALID');

const task = {
 taskId:'tsk_abcdefghij', status:'working', phase:'waiting', mode:'duration', clockSource:'system', timeZone:'Pacific/Auckland',
 createdAtUtc:'2026-10-06T00:00:00.000Z', startedAtUtc:'2026-10-06T00:00:00.000Z', currentUtc:'2026-10-06T00:00:05.000Z', targetUtc:'2026-10-06T00:00:10.000Z',
 startedAtLocal:'2026-10-06T13:00:00.000+13:00', currentLocal:'2026-10-06T13:00:05.000+13:00', targetLocal:'2026-10-06T13:00:10.000+13:00',
 currentUtcOffsetSeconds:46800, targetUtcOffsetSeconds:46800, durationSeconds:10, elapsedSeconds:5, remainingSeconds:5, progressPercent:50,
 pollIntervalMs:250, completedAtUtc:null, latenessSeconds:null, sleepDetection:'systemCounters', warnings:[], warningCount:0, error:null, clockSync:null
};
assert.deepEqual(Object.keys(task).sort(), timerTaskSchema.required.slice().sort());
assert.deepEqual(normalizeTimerResult('timer_status', {...task, hostPath:'secret'}), task);
for (const bad of [{...task, progressPercent:101}, {...task, status:'completed'}, {...task, taskId:'other'}, {...task, error:{code:'PRIVATE_ERROR',message:'secret'}}, {...task, elapsedSeconds:NaN}, {...task, currentUtc:'invalid'}, {...task, currentUtcOffsetSeconds:.1}, {...task, warnings:new Array(21).fill({})}]) {
 assert.throws(() => normalizeTimerResult('timer_status', bad), e => e.code === 'AGENT_INVALID_RESPONSE');
}
const completed = {...task, status:'completed', phase:'completed', progressPercent:100, remainingSeconds:0, completedAtUtc:'2026-10-06T00:00:10.000Z', latenessSeconds:0};
assert.deepEqual(normalizeTimerResult('timer_cancel', {task:completed, cancelled:false, internal:'secret'}), {task:completed,cancelled:false});

const history = new Map();
for(let i=0;i<2100;i++) history.set(`done${i}`, {taskId:`done${i}`,status:'completed',updatedAt:new Date(1700000000000+i).toISOString()});
history.set('active', {taskId:'active',status:'working'}); history.set('queued',{taskId:'queued',status:'queued'});
pruneCompletedTasks(history,2000);
assert.equal(history.size,2002); assert.ok(history.has('active') && history.has('queued'));
assert.ok(!history.has('done0') && history.has('done100'));
pruneCompletedTasks(history,2); assert.equal(history.size,4);

const source = await readFile(new URL('../background.js', import.meta.url),'utf8');
const first=source.indexOf('  if (request?.method === "tools/call" && TIMER_TOOL_NAMES.includes');
const last=source.indexOf('  if (request?.method === "tools/call" && request.params?.name === "system_agent_status")', first);
assert.ok(first>=0 && last>first);
const calls=[],repeatCalls=[];
const route = vm.runInNewContext(`(async function(request){${source.slice(first,last)}})`, {
 TIMER_TOOL_NAMES,validateTimerInput,normalizeTimerResult,normalizeTaskTabId,Intl, AGENT_TASK_TIMEOUT_MS:10000,
 chrome:{tabs:{get:async id=>({id,url:"https://chatgpt.com/c/test"})}},
 timerChatAddress,
 taskCompletionDelivery:{startRepeating:async args=>{repeatCalls.push(args);return {...task,repeat:true}},repeatingStatus:async(id,cancel)=>id===task.taskId?(cancel?{task:{...task,status:"cancelled",phase:"cancelled",repeat:true},cancelled:true}:{...task,repeat:true}):null},
 localAgentError:(code,message)=>Object.assign(new Error(message),{code}),
 executeToolCall:async (id,name,input,work)=>work(),
 agentJsonRequest:async (path,options)=> {calls.push({path,options}); return path.endsWith('/cancel')?{task:completed,cancelled:false}:task;}
});
await route({method:'tools/call',params:{name:'timer_start',arguments:{duration:10,tabId:42}}});
assert.equal(repeatCalls.length,1);
assert.equal(repeatCalls[0].intervalMs,10000);
assert.equal(repeatCalls[0].chatAddress,"https://chatgpt.com/c/test");
assert.ok(!Object.hasOwn(repeatCalls[0],"tabId"));
assert.equal(calls.length,0,"public start must never call the native one-shot endpoint");
await assert.rejects(route({method:'tools/call',params:{name:'timer_start',arguments:{duration:10,repeat:false,tabId:42}}}),{code:"TIMER_INVALID"});
await assert.rejects(route({method:'tools/call',params:{name:'timer_start',arguments:{duration:10}}}),{code:"TIMER_INVALID"});
assert.equal((await route({method:'tools/call',params:{name:'timer_status',arguments:{taskId:task.taskId}}})).repeat,true);
assert.equal((await route({method:'tools/call',params:{name:'timer_cancel',arguments:{taskId:task.taskId}}})).cancelled,true);
await assert.rejects(route({method:'tools/call',params:{name:'timer_status',arguments:{taskId:"tsk_missing000"}}}),{code:"TIMER_NOT_FOUND"});
assert.equal(calls.length,0,"no legacy timer fallback");

// A developer default changes only initial choices, never a user's saved choice.
const prefFirst=source.indexOf('function normalizeMcpToolPreferences(');
const prefLast=source.indexOf('\nasync function mcpToolSettingsCatalog',prefFirst);
const storage={mcpToolPreferences:{newToolsEnabledByDefault:false,enabledByName:{existing:true}}};
let developerDefault=false;
const ctx=vm.createContext({
 LEGACY_SITE_TOOL_NAMES, CORE_OPERATIONS,
 chrome:{storage:{local:{get:async()=>storage,set:async v=>Object.assign(storage,v)}}},
 DEFAULT_MCP_TOOL_PREFERENCES:{enabledByName:{}}, developerNewToolsDefault:false,
 publicMcpTools:()=>[{name:'existing'},{name:'new_custom'},{name:'new_builtin'}], localResearchDefinitions:()=>[],
 toolSettingsMetadata:(name)=>({alwaysEnabled:false,group:name==='new_custom'?'custom':'media'}),
 refreshTaskHistorySettings:async()=>{ctx.developerNewToolsDefault=developerDefault;}
});
vm.runInContext(source.slice(prefFirst,prefLast),ctx);
let prefs=await ctx.mcpToolPreferences();
assert.equal(prefs.enabledByName.new_builtin,true);assert.equal(prefs.enabledByName.existing,true);assert.equal(prefs.enabledByName.new_custom,false);
assert.ok(!Object.hasOwn(storage.mcpToolPreferences,'newToolsEnabledByDefault'));
developerDefault=true; prefs=await ctx.mcpToolPreferences(); assert.equal(prefs.enabledByName.new_custom,false);
console.log('timers, task retention, routes and developer defaults: ok');

// Short tick prompt retains the exact completion marker for uncertain-send ACK.
{
  let clock=1795764000000, stored=[], sent=[], markers=[];
  const id="tsk_abcdefghij";
  const host={now:()=>clock,id:()=>id,historyLimit:()=>2,load:async()=>structuredClone(stored),save:async v=>{stored=structuredClone(v);},schedule(){},
    resolveTarget:async()=>({tabId:43,chatAddress:"https://chatgpt.com/c/chat-a",chatPath:"/c/chat-a"}),
    inspect:async()=>({ready:true,draft:false,generating:false,timerMarkers:markers}),
    send:async(tabId,options)=>{await options.beforeSend();sent.push(options.completionText);return {sent:false,committed:true};}};
  const delivery=createTaskCompletionDelivery(host);
  await delivery.startRepeating({chatAddress:"https://chatgpt.com/c/chat-a",intervalMs:10000,timeZone:"Pacific/Auckland"});
  clock+=10000;await delivery.tick();
  const marker="timer "+id+" tick 1";
  assert.deepEqual(sent,[marker]);
  assert.ok(!sent[0].includes("\n"));
  assert.equal(sent[0].match(/^timer tsk_[A-Za-z0-9_-]{10} tick \d+$/)?.[0],marker);
  clock+=10000;markers=[marker];await delivery.tick();
  assert.equal(sent.length,1,"acknowledgement must not resend a committed tick");
  assert.equal((await delivery.repeatingStatus(id)).fireCount,1);
}

// The address is the only durable identity, not the browser tab.
{
 const address="https://chatgpt.com/c/chat-a";
 assert.equal(timerChatAddress(address+"?model=gpt-6&foo=bar#bottom"),address);
 assert.equal(timerChatAddress("https://chatgpt.com/g/g-project/c/chat-a/?a=1"),address);
 for(const url of ["https://chatgpt.com/","https://chatgpt.com.evil.test/c/chat-a","http://chatgpt.com/c/chat-a","https://chatgpt.com/c/local-chatgpt%3Atemp","https://chatgpt.com/c/chat-a/extra","https://gemini.google.com/app/chat-a"])assert.equal(timerChatAddress(url),null,url);
 const record={chatAddress:address};
 assert.deepEqual(selectRepeatingTimerTarget(record,[{id:77,url:address+"?x=1"}]),{tabId:77,chatAddress:address,chatPath:"/c/chat-a"});
 assert.deepEqual(selectRepeatingTimerTarget(record,[{id:1,url:address},{id:2,url:address+"?x=1"}]),{state:"ambiguous"});
 assert.deepEqual(selectRepeatingTimerTarget(record,[{id:1,url:"https://chatgpt.com/",pendingUrl:address}]),{state:"pending"});
 assert.deepEqual(selectRepeatingTimerTarget(record,[{id:1,url:address,pendingUrl:"https://chatgpt.com/c/different"}]),{state:"pending"});
 assert.equal(selectRepeatingTimerTarget(record,[{id:42,url:"https://chatgpt.com/c/different"}]),null);
}
{
 let now=1795764000000,sequence=10,scans=0,failScan=false,sent=[],decisions=[];
 const address="https://chatgpt.com/c/live";
 let tabs=[{id:101,url:address+"?model=x"},{id:42,url:"https://chatgpt.com/c/unrelated"}];
 const legacy=(taskId,conversationId,status="working")=>({taskId,kind:"timer",tabId:42,conversationId,intervalMs:3600000,timeZone:"UTC",createdAt:now,nextDueAt:now+3600000,repeat:true,fireCount:0,repeatPhase:"waiting",status});
 let stored=[legacy("tsk_0000000001","live"),legacy("tsk_0000000002","closed"),legacy("tsk_0000000003","old-cancelled","cancelled"),legacy("tsk_0000000004",null)];
 const query=async()=>{scans++;if(failScan)throw Error("Chrome not available");return structuredClone(tabs);};
 const host={now:()=>now,id:()=>`tsk_${String(++sequence).padStart(10,"0")}`,historyLimit:()=>20,load:async()=>structuredClone(stored),save:async v=>{stored=structuredClone(v);},schedule(){},
 listTimerTabs:query,resolveTarget:async r=>selectRepeatingTimerTarget(r,await query()),
 decision:(r,code)=>decisions.push([r.taskId,code]),inspect:async()=>({ready:true,timerMarkers:[]}),
 send:async(id,opts)=>{await opts.beforeSend();await opts.beforeInsert();await opts.beforeDispatch();sent.push([id,opts.completionText]);return {sent:true};}};
 let delivery=createTaskCompletionDelivery(host);
 await delivery.tick(); // migration and deletion before the one-hour deadline
 assert.equal(scans,1,"one tab query for the entire idle sweep");
 assert.equal(stored.length,1);
 assert.equal(stored[0].chatAddress,address);
 for(const key of ["tabId","conversationId","chatPath"])assert.ok(!Object.hasOwn(stored[0],key),key);
 assert.equal(await delivery.repeatingStatus("tsk_0000000002"),null);
 assert.equal(await delivery.repeatingStatus("tsk_0000000003"),null);
 assert.equal(await delivery.repeatingStatus("tsk_0000000004"),null);
 assert.equal(sent.length,0);
 assert.deepEqual(decisions.filter(x=>x[1]==="TIMER_TARGET_REMOVED").map(x=>x[0]),["tsk_0000000002","tsk_0000000003"]);
 assert.equal((await delivery.startRepeating({chatAddress:address+"?model=y",intervalMs:3600000,timeZone:"UTC"})).taskId,"tsk_0000000001");
 now+=3600000;failScan=true;tabs=[];await delivery.tick();
 assert.equal(stored.length,1,"query failure is not evidence of absence");
 failScan=false;now+=10000;tabs=[{id:201,url:address},{id:202,url:address+"?x=2"}];await delivery.tick();
 assert.equal(stored.length,1);assert.equal(sent.length,0,"duplicates must not choose a tab");
 now+=10000;tabs=[{id:203,url:"https://chatgpt.com/",pendingUrl:address}];await delivery.tick();
 assert.equal(stored.length,1);assert.equal(sent.length,0);
 now+=10000;tabs=[{id:203,url:address+"?temporary-chat=false#bottom"},{id:42,url:"https://chatgpt.com/c/wrong"}];
 delivery=createTaskCompletionDelivery(host);await delivery.tick();
 assert.equal(sent.length,1);assert.equal(sent[0][0],203);assert.equal(sent[0][1],"timer tsk_0000000001 tick 1");
 assert.equal((await delivery.repeatingStatus("tsk_0000000001")).fireCount,1);
 assert.ok(!Object.hasOwn(stored[0],"tabId"));
 tabs=[{id:203,url:"https://chatgpt.com/c/wrong"}];await delivery.tick();
 assert.equal(stored.length,0,"old tab ID cannot keep a missing timer alive");
 assert.equal(await delivery.repeatingStatus("tsk_0000000001"),null);
 delivery=createTaskCompletionDelivery(host);await delivery.tick();
 assert.equal(stored.length,0);assert.equal(sent.length,1,"deleted timer cannot revive on restart");
}
console.log("Canonical timer address: query/hash ignored, old records migrated, missing chats deleted before deadline, duplicate/pending/error safe, new tab delivery: ok");

// Check the actual acknowledgement regex shipped in scheduledChatState.
{
 const parserLine=source.split("\n").find(line=>line.includes("const timerMarkers="));
 const parserStart=parserLine.indexOf("/^timer");
 const parserSource=parserLine.slice(parserStart,parserLine.indexOf(")?.[0]",parserStart));
 const parser=vm.runInNewContext(parserSource);
 for(const n of [1,66,8000,8001,999999]){
   const marker="timer tsk_abcdefghij tick "+n;
   assert.equal(marker.match(parser)?.[0],marker);
   for(const suffix of [" completed.","; extra","x"," other"])assert.equal((marker+suffix).match(parser),null);
   assert.equal(("Quoted "+marker).match(parser),null);
 }
 console.log("Timer prompt: exact task and tick marker only: ok");
}

// Exact wait reason transitions and rate-limited heartbeat, without changing sends.
{
 let now=1795764000000,stored=[],logs=[],sent=0,pendingCalls=0;
 let state={ready:false,reason:"CHAT_IDLE_UNCONFIRMED",draft:false,generating:false,timerMarkers:[]};
 let pending=null,result={sent:false,reason:"composerUnavailable"};
 const address="https://chatgpt.com/c/log-test",id="tsk_abcdefghij";
 const host={now:()=>now,id:()=>id,historyLimit:()=>10,load:async()=>structuredClone(stored),save:async v=>{stored=structuredClone(v);},schedule(){},
 resolveTarget:async()=>({tabId:42,chatAddress:address,chatPath:"/c/log-test"}),
 inspect:async()=>state,pending:async()=>{pendingCalls++;return pending;},
 send:async()=>{sent++;return result;},
 decision:(record,code,detail)=>logs.push({code,...detail})};
 const delivery=createTaskCompletionDelivery(host);
 await delivery.startRepeating({chatAddress:address,intervalMs:1000,timeZone:"UTC"});
 now+=1000;await delivery.tick();
 assert.deepEqual(logs.at(-1),{code:"TIMER_CHAT_BUSY",tabId:42,stage:"CHAT_IDLE_UNCONFIRMED",status:"not_ready",durationMs:0});
 assert.equal(pendingCalls,0);
 now+=3000;await delivery.tick();assert.equal(logs.length,1);
 now+=57000;await delivery.tick();assert.equal(logs.length,2);assert.equal(logs.at(-1).durationMs,60000);
 state={...state,reason:"CHAT_DIALOG_OPEN"};now+=3000;await delivery.tick();assert.equal(logs.at(-1).stage,"CHAT_DIALOG_OPEN");
 state={...state,ready:true,draft:true};now+=3000;await delivery.tick();assert.equal(logs.at(-1).stage,"CHAT_DRAFT_PRESENT");
 state={...state,draft:false,generating:true};now+=3000;await delivery.tick();assert.equal(logs.at(-1).stage,"CHAT_GENERATING");assert.equal(pendingCalls,0);
 state={...state,generating:false};pending="MCP_CALL_RUNNING";now+=3000;await delivery.tick();assert.equal(logs.at(-1).stage,"MCP_CALL_RUNNING");assert.equal(sent,0);
 pending="BROWSER_TASK_RUNNING";now+=3000;await delivery.tick();assert.equal(logs.at(-1).stage,"BROWSER_TASK_RUNNING");
 pending=null;now+=3000;await delivery.tick();assert.equal(sent,1);assert.equal(logs.at(-1).stage,"composerUnavailable");assert.equal(logs.at(-1).executionState,"not_inserted");
 result={sent:false,reason:"sendUnconfirmed",committed:true};now+=3000;await delivery.tick();assert.equal(sent,2);assert.equal(logs.at(-1).code,"TIMER_SEND_UNCERTAIN");assert.equal(logs.at(-1).stage,"sendUnconfirmed");assert.equal(logs.at(-1).executionState,"committed");
 now+=3000;await delivery.tick();assert.equal(sent,2);assert.equal(logs.at(-1).stage,"WAITING_FOR_HISTORY_ACK");
 state={...state,timerMarkers:["timer "+id+" tick 1"]};now+=10000;await delivery.tick();assert.equal(logs.at(-1).stage,"HISTORY_ACK");assert.equal(sent,2);
 assert.equal((await delivery.repeatingStatus(id)).fireCount,1);
 console.log("Timer diagnostic reasons, transitions, heartbeat and send safety: ok");
}

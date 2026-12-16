import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createTaskCompletionDelivery, normalizeTaskTabId, installComposerWatchdog, repeatPrompt } from "../task-chat.js";

const source = await readFile(new URL("../background.js", import.meta.url), "utf8");
const bundle = await readFile(new URL("../dist/background.js", import.meta.url), "utf8");
const pageBundle = await readFile(new URL("../dist/task-chat-page.js", import.meta.url), "utf8");
const extract = (text, name) => {
  text = text.replace(/\r\n/g, "\n");
  const match = new RegExp("(?:async )?function " + name + "\\(").exec(text);
  assert.ok(match, name);
  return text.slice(match.index, text.indexOf("\n}\n", match.index) + 3);
};
assert.equal(repeatPrompt("ResearchTube timer tsk_-SLACt_asg tick 66",458457262),"ResearchTube timer tsk_-SLACt_asg tick 66 completed. Continue saved authorized task; use verified chatTabId: 458457262; no new timer.");
assert.equal(normalizeTaskTabId(undefined), null);
assert.equal(normalizeTaskTabId(42), 42);
for (const value of [-1, 1.2, "42", true, Infinity]) assert.throws(() => normalizeTaskTabId(value), { code: "INVALID_ARGUMENT" });
assert.doesNotMatch(extract(source, "startComposerWatchdog"), /new Function|eval\(/, "MV3 injection must use packaged code");
assert.match(pageBundle, /__researchtubeInstallComposerWatchdog/);
assert.match(pageBundle, /function installComposerWatchdog\(/, "packaged watchdog entry is present");
assert.match(pageBundle, /function resolveChatComposer\(/, "packaged Composer resolver is present");
assert.match(pageBundle, /function inspectChatComposer\(/, "packaged attachment inspection is present");
new Function(pageBundle);
assert.match(source, /renderStartupPrompt\("describeThisVideoPrompt", templates/);
assert.match(source, /chat_tab_id: chatTab\.id/);

// Fast completion, duplicate status reads, busy tabs and autonomous Agent polls.
let now = 0, records = [], pollResult, pollGate = null;
const sends = [], scheduled = [];
const host = {
  now: () => now, historyLimit: () => 2, load: async () => structuredClone(records),
  save: async value => { records = structuredClone(value); },
  send: async (tabId, options) => { sends.push({ tabId, ...options }); return { sent: false, reason: "busy" }; },
  schedule: ms => scheduled.push(ms),
  status: async () => { if (pollGate) await pollGate; return pollResult; }
};
const delivery = createTaskCompletionDelivery(host);
const task = (id, status = "working") => ({ taskId: id, status, pollIntervalMs: 250 });
await delivery.register(task("tsk_0000000000", "completed"), "custom", null);
assert.equal(sends.length, 0);
await delivery.register(task("tsk_0000000001", "completed"), "custom", 42);
assert.equal(sends.length, 1);
assert.equal(sends[0].completionText, "ResearchTube task tsk_0000000001 completed.");
await delivery.observe(task("tsk_0000000001", "completed"));
await delivery.tick();
assert.equal(sends.length, 1, "a busy tab is consumed without a queued wake-up or repeated status notification");
await delivery.register(task("tsk_0000000002"), "custom", 81);
pollResult = task("tsk_0000000002", "completed");
await delivery.tick();
assert.equal(sends.length, 2);
assert.equal(sends[1].tabId, 81);
await delivery.tick(); assert.equal(sends.length, 2);
await delivery.register(task("tsk_0000000003"), "custom", 42);
let release; pollGate = new Promise(resolve => { release = resolve; });
pollResult = task("tsk_0000000003", "completed");
const ticking = delivery.tick();
await Promise.resolve(); await Promise.resolve();
await delivery.observe(task("tsk_0000000003", "cancelled"));
release(); await ticking; pollGate = null;
assert.equal(sends.length, 2, "cancellation observed during a poll must win");
assert.ok(records.filter(t => ["completed", "failed", "cancelled"].includes(t.status)).length <= 2);
const restored = createTaskCompletionDelivery(host);
await restored.tick(); assert.equal(sends.length, 2, "handled completions survive worker restoration");
await delivery.completed({ taskId: "child", status: "completed", tabId: 42, suppressCompletionNotification: true });
assert.equal(sends.length, 2, "reserved delivery children do not notify separately");

// Watchdog stability, busy generation, attachment changes and cancellation.
let time = 0, interval, messages = 0, busy = false, count = 0;
const handlers = {}, editor = { value: "", contains: target => target === editor };
const send = { disabled: false, getAttribute: () => "false" };
const root = { querySelector: () => send };
const document = {
  querySelector: () => busy ? {} : null,
  addEventListener: (name, fn) => { handlers[name] = fn; },
  removeEventListener: name => { delete handlers[name]; }
};
const pageWindow = {};
const install = new Function("window", "document", "performance", "chrome", "setInterval", "clearInterval", "resolveChatComposer",
  "return (" + installComposerWatchdog.toString() + ");")(
    pageWindow, document, { now: () => time },
    { runtime: { sendMessage: async () => { messages++; return { sent: false }; } } },
    fn => { interval = fn; return 1; }, () => {},
    () => ({ composer: editor, root })
  );
const inspect = () => ({ attachments: new Array(count).fill({}), previewCount: count });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
install(20, inspect);
editor.value = "continuation"; interval(); time = 19999; interval(); await flush();
assert.equal(messages, 0);
time = 20000; interval(); await flush(); assert.equal(messages, 1);
editor.value += "!"; handlers.input({ target: editor, isTrusted: true });
time += 19999; interval(); await flush(); assert.equal(messages, 1);
busy = true; time += 1; interval(); await flush(); assert.equal(messages, 1);
busy = false; interval(); await flush(); assert.equal(messages, 2, "stable draft waits for idle");
pageWindow.__researchtubeComposerWatchdog.hold();
time += 20000; interval(); await flush(); assert.equal(messages, 2);
pageWindow.__researchtubeComposerWatchdog.release(true);
count = 1; time += 1000; interval(); time += 20000; interval(); await flush();
assert.equal(messages, 2, "late upload changes do not auto-send a cancelled draft");
editor.value = "user edit"; handlers.input({ target: editor, isTrusted: true });
time += 20000; interval(); await flush(); assert.equal(messages, 3);
editor.value = ""; count = 0; interval();
count = 1; interval(); time += 19999; interval(); await flush(); assert.equal(messages, 3);
time += 1; interval(); await flush(); assert.equal(messages, 4, "attachment-only Composer is monitored");
install(5, inspect);
count = 2; interval(); time += 5000; interval(); await flush(); assert.equal(messages, 5, "configured timeout is used");
pageWindow.__researchtubeComposerWatchdog.dispose(); assert.equal(pageWindow.__researchtubeComposerWatchdog, undefined);

install(1, inspect, true);
const beforeReadOnly = messages; time += 5000; interval(); await flush();
assert.equal(messages, beforeReadOnly, "group readiness monitor does not auto-send user drafts");
pageWindow.__researchtubeComposerWatchdog.dispose();

// Shared sender: append without replacement, idle only, UI acknowledgement,
// exact tab selection, active upload ownership and uncertain-click suppression.
let state, submitted, committed, suppressed, inserted;
const senderSource = extract(source, "sendComposerWhenReady");
const reset = () => {
  state = { found: true, idle: true, blocked: false, text: "", attachments: 0, stableMs: 21000, revision: 1 };
  submitted = false; committed = false; suppressed = 0; inserted = "";
};
const mediaTasks = new Map();
const ui = () => ({ chatPath: "/c/test", userCount: submitted ? 1 : 0, lastUserId: submitted ? "message" : null, generating: submitted,
  sendPresent: true, sendDisabled: submitted, textEmpty: !state.text, attachments: state.attachments });
let ack = true, url = "https://chatgpt.com/c/test";
const sendComposer = new Function("deps", "with(deps) { return (" + senderSource + "); }")({
  withChatFileAutomation: work => work(),
  chrome: { tabs: { get: async id => { assert.equal(id, 42); return { id, url }; } } },
  chatConversationPath: value => new URL(value).pathname,
  startComposerWatchdog: async () => {}, readWatchedComposer: async () => ({ ...state }),
  ensureMediaToChatLoaded: async () => {},
  mediaToChatTasks: mediaTasks, composerAutoSendTimeout: async () => 20,
  cdpAttach: async () => {}, cdpPrepareBackgroundChat: async () => {}, cdpDetach: async () => {},
  cdpCommand: async (_id, method, params) => { if (method === "Input.insertText") { inserted = params.text; state.text += params.text; } },
  chatComposerPageExpression: () => "", cdpEvaluate: async () => ({ value: true }),
  cdpReadMediaSubmissionState: async () => ui(),
  cdpClickEnabledSendButton: async (_id, _timeout, check, commit) => { await check(); commit(); committed = true; if (ack) { state.text = ""; state.attachments = 0; submitted = true; } },
  cdpDispatchEnabledSend: async (_id, _timeout, check, commit) => { await check(); commit(); committed = true; if (ack) { state.text = ""; state.attachments = 0; submitted = true; } },
  sleep: async () => {},
  updateComposerWatchdog: async () => { suppressed++; },
  localAgentError: (code, message) => Object.assign(new Error(message), { code }), consoleAction: () => {}
});
reset();
assert.equal((await sendComposer(42, { completionText: "done" })).sent, true);
assert.equal(inserted, "done"); assert.equal(suppressed, 1);
reset(); state.text = "existing draft"; state.attachments = 2;
assert.equal((await sendComposer(42, { completionText: "done" })).sent, true);
assert.equal(inserted, "\n\ndone");
reset(); state.text = "user draft";
assert.equal((await sendComposer(42, { completionText: "group changed" })).sent, true);
assert.equal(inserted, "\n\ngroup changed"); assert.equal(committed, true);
reset();
assert.equal((await sendComposer(42, { completionText: "group changed", chatPath: "/c/other" })).reason, "BROWSER_CHAT_CHANGED");
assert.equal(inserted, "");
reset();
assert.equal((await sendComposer(42, { completionText: "group changed", beforeSend: async () => { throw Object.assign(Error("obsolete"), { code: "BROWSER_NOTIFICATION_OBSOLETE" }); } })).sent, false);
assert.equal(inserted, "");
reset(); state.idle = false;
assert.equal((await sendComposer(42, { completionText: "done" })).sent, false); assert.equal(inserted, "");
reset(); state.text = "editing"; state.stableMs = 19000;
assert.equal((await sendComposer(42, { completionText: "done" })).sent, true); assert.equal(inserted, "\n\ndone");
reset(); mediaTasks.set("upload", { target: { tabId: 42 }, status: "working" });
assert.equal((await sendComposer(42, { completionText: "done" })).sent, false);
mediaTasks.clear();
reset(); state.text = 'draft'; state.attachments = 1; state.stableMs = 0;
let guardCalls = 0;
assert.equal((await sendComposer(42, { completionText: 'message', beforeSend: async () => {
  if (++guardCalls === 3) { state.text += ' + live edit'; state.attachments++; state.revision++; }
} })).sent, true, 'task messages include edits and added files immediately before Send');
reset(); url = "https://example.test/";
assert.equal((await sendComposer(42, { completionText: "done" })).sent, false); assert.equal(committed, false);
url = "https://chatgpt.com/c/test";
reset(); ack = false;
assert.equal((await sendComposer(42, { completionText: "done" })).sent, false);
assert.equal(committed, true); assert.equal(suppressed, 1, "an uncertain committed click must not be replayed");
ack = true;

// Scheduled sends a ready existing text draft unchanged, including a draft
// suppressed by an earlier watchdog release. It does not send attachments.
let reservations=0, dispatches=0;
const scheduledOptions={completionText:"continue",chatPath:"/c/test",scheduled:true,
  beforeInsert:async()=>{reservations++;}, beforeDispatch:async()=>{dispatches++;}};
reset(); state.text="existing user draft"; state.stableMs=0; state.blocked=true;
assert.deepEqual(await sendComposer(42,scheduledOptions),{sent:true,source:"draft"});
assert.equal(inserted,""); assert.equal(reservations,1); assert.equal(dispatches,1);
reset();
assert.deepEqual(await sendComposer(42,scheduledOptions),{sent:true,source:"continuation"});
assert.equal(inserted,"continue");
reset(); state.text="draft with attachment"; state.attachments=1;
assert.equal((await sendComposer(42,scheduledOptions)).reason,"SCHEDULED_ATTACHMENTS_PRESENT");
assert.equal(committed,false); assert.equal(state.text,"draft with attachment");
reset(); state.text="editing";
assert.equal((await sendComposer(42,{...scheduledOptions,beforeInsert:async()=>{state.text+=" changed";state.revision++;}})).reason,"SCHEDULED_DRAFT_CHANGED");
assert.equal(committed,false);
reset(); state.text="unconfirmed"; ack=false;
const unconfirmed=await sendComposer(42,scheduledOptions);
assert.equal(unconfirmed.reason,"sendUnconfirmed"); assert.equal(unconfirmed.committed,true);
ack=true;

// Pending work diagnostics distinguish the target chat from unbound work.
const calls=new Map(), media=new Map(), library=new Map();
let browserPending=false, artifactPending=false, deliveryPending=false;
const pending=new Function("deps","with(deps){return ("+extract(source,"scheduledPending")+");}")({
  ensureMediaToChatLoaded:async()=>{},ensureLibraryStoreLoaded:async()=>{},mediaToChatTasks:media,libraryStoreTasks:library,
  activeScheduledMcpCalls:calls,browserAgent:{hasPendingChat:()=>browserPending},
  artifactTaskManager:{ensure:async()=>{},hasPendingChat:()=>artifactPending},
  taskCompletionDelivery:{ensure:async()=>{},hasPendingChat:()=>deliveryPending}
});
assert.equal(await pending(42),null);
calls.set(81,1); assert.equal(await pending(42),null); calls.clear();
calls.set(42,1); assert.equal(await pending(42),"MCP_CALL_RUNNING"); calls.clear();
calls.set(null,1); assert.equal(await pending(42),null,"unbound work does not block unrelated chats"); calls.clear();
browserPending=true; assert.equal(await pending(42),"BROWSER_TASK_RUNNING"); browserPending=false;
artifactPending=true; assert.equal(await pending(42),"ARTIFACT_TASK_RUNNING"); artifactPending=false;
deliveryPending=true; assert.equal(await pending(42),"TASK_COMPLETION_PENDING"); deliveryPending=false;
media.set("upload",{status:"working",target:{tabId:42}});
assert.equal(await pending(42),"MEDIA_DELIVERY_PENDING"); media.clear();
library.set("store",{status:"working",tabId:null}); assert.equal(await pending(42),null); library.set("bound",{status:"working",tabId:42}); assert.equal(await pending(42),"LIBRARY_DELIVERY_PENDING"); library.clear();

// Scheduled readiness relies on live idle controls, even for interrupted turns.
{
 const stateSource=extract(source,"scheduledChatState");
 const makeElement=(attrs={},text="")=>({innerText:text,tagName:"DIV",disabled:false,getClientRects:()=>[{}],
  getAttribute:k=>attrs[k]??null,querySelectorAll:()=>[],closest:()=>null,matches:()=>false});
 let stopped=false, dialog=false, busy=false, draft="", sendReady=false, voiceReady=true, lastRole="assistant", lastText="";
 const composer=makeElement({contenteditable:"true"}); composer.matches=()=>true;
 const form=makeElement(); composer.closest=()=>form;
 const user=makeElement({"data-message-author-role":"user","data-message-id":"u1"},"previous question");
 const last=makeElement(); last.getAttribute=k=>k==="data-message-author-role"?lastRole:null;
 const button=makeElement(); button.tagName="BUTTON";
 const main={querySelectorAll:selector=>selector.startsWith('[data-message-author-role="user"]')?(lastRole==="user"?[user]:[user,last]):[]};
 form.querySelectorAll=selector=>selector.includes("submit")?(sendReady?[button]:[]):selector.includes("voice-mode")?(voiceReady?[button]:[]):selector.includes("aria-busy")&&busy?[button]:[];
 let historyVisible=true;
 const doc={readyState:"complete",querySelector:()=>main,querySelectorAll:selector=>{
  if(selector.includes("data-message-author-role"))return historyVisible?main.querySelectorAll():[];
  if(selector.includes("contenteditable")){composer.innerText=draft;last.innerText=lastText;return [composer];}
  if(selector.includes("stop-button"))return stopped?[button]:[];
  if(selector.includes("dialog"))return dialog?[button]:[];
  return [];
 }};
 const readState=new Function("deps","with(deps){return ("+stateSource+");}")({
  chrome:{scripting:{executeScript:async({func})=>[{result:func()}]}},document:doc,
  getComputedStyle:()=>({visibility:"visible",display:"block"})
 });
 const checkState=async(expected)=>{const state=await readState(42);assert.equal(state.reason,expected);assert.equal(state.ready,expected===null);};
 await checkState(null);
 lastRole="user";await checkState(null);
 draft="my draft";sendReady=true;voiceReady=false;await checkState(null);
 stopped=true;await checkState("CHAT_GENERATING");stopped=false;
 dialog=true;await checkState("CHAT_DIALOG_OPEN");dialog=false;
 busy=true;await checkState("CHAT_COMPOSER_BUSY");busy=false;
 sendReady=false;await checkState("CHAT_IDLE_UNCONFIRMED");
 lastRole="assistant";lastText="finished";voiceReady=true;await checkState("CHAT_DRAFT_SEND_DISABLED");
 draft="";await checkState(null);
 historyVisible=false; voiceReady=true;
 await checkState(null); // existing conversation with virtualized history
 draft="user draft"; sendReady=true; voiceReady=false;
 await checkState(null);
 stopped=true;await checkState("CHAT_GENERATING");stopped=false;
}

// Check the shipped worker's public schemas and every asynchronous producer.
const event = { addListener() {} };
const chrome = { runtime: { getManifest: () => ({ version: "9.8.7" }), id: "fixture", getURL: p => p, onInstalled: event, onStartup: event, onMessage: event },
  tabs: { onRemoved: event, onUpdated: event, onActivated: event }, alarms: { onAlarm: event }, action: {},
  storage: { local: { get: async defaults => defaults, set: async () => {} } } };
const worker = new Function("chrome", "setTimeout", "clearTimeout", "console", bundle + "\nreturn { publicMcpTools, customToolDefinition, startArtifactTask, mediaToChatTaskSchema };")(
  chrome, () => 0, () => {}, { info() {}, warn() {}, error() {} }
);
const tools = worker.publicMcpTools();
const launchNames = ["youtube_download", "youtube_storyboard_download", "media_capture_frame", "visual_map_create", "media_clip",
 "camera_record_video", "camera_record_audio", "system_speech_speak", "media_capture_screen", "media_image_crop", "camera_capture_frame",
 "clipboard_get", "media_view", "library_store_start"];
for (const name of launchNames) {
 const tool = tools.find(t => t.name === name);
 assert.ok(tool, name); assert.equal(tool.inputSchema.properties.tabId.type, "integer", name);
 assert.equal((tool.inputSchema.required || []).includes("tabId"),false,name+" context requirement");
 assert.ok(tool.description.length <= 600, name);
}
const timerTool = tools.find(t => t.name === "timer");
assert.ok(timerTool);
assert.equal(timerTool.inputSchema.properties.tabId.type, "integer");
assert.deepEqual(timerTool.inputSchema.properties.op.enum, ["start", "status", "cancel"]);
assert.deepEqual(timerTool.inputSchema.required, ["op"], "status/cancel do not require tabId");
assert.ok(!tools.some(t => t.name === "timer_start"));
for (const name of ["site_get_images", "site_get_files"]) {
 const tool = tools.find(t => t.name === name);
 assert.ok(tool.inputSchema.properties.chatTabId);
 assert.ok(!tool.inputSchema.required.includes("chatTabId"), "missing current context must be recoverable via the widget");
 assert.ok(tool.inputSchema.required.includes("tabId"));
 assert.ok(tool.outputSchema.properties.chatTabId);
 assert.ok(!tool.inputSchema.properties.sessionId);
}
assert.ok(worker.mediaToChatTaskSchema.properties.tabId, "nested artifact chat schema permits context");
const custom = worker.customToolDefinition({ name: "custom_test", title: "Test", description: "Test",
 inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
 _meta: { "researchtube/customTool": { packageId: "test", groupTitle: "Test", execution: "task" } } });
assert.ok(custom.inputSchema.properties.tabId); assert.ok(custom.outputSchema.properties.tabId);
console.log("task chat: completion, cancellation, watchdog, shared Send and shipped schemas ok");

// Private cloud context survives Agent status updates, but never enters a
// returned public document. An invalid route consumes the notification safely.
let allowCloud=true, cloudSends=0, cloudRecords=[];
const cloudDelivery=createTaskCompletionDelivery({now:()=>0,historyLimit:()=>20,load:async()=>[],save:async value=>{cloudRecords=structuredClone(value);},schedule:()=>{},
  verifyContext:async task=>{assert.equal(task.cloudTarget.bindingId,"original");if(!allowCloud)throw Error("revoked");},
  send:async(_tab,options)=>{await options.beforeSend();cloudSends++;}});
const publicStart=await cloudDelivery.register({taskId:"cloud-test",status:"working"},"custom",42,{bindingId:"original"});
assert.ok(!Object.hasOwn(publicStart,"cloudTarget"));assert.equal(cloudRecords[0].cloudTarget.bindingId,"original");
allowCloud=false;await cloudDelivery.observe({taskId:"cloud-test",status:"completed"});assert.equal(cloudSends,0);

// Persistent unlimited recurring notifications, distinct from one-shot tasks.
{
  let now=1795764000000,stored=[],sent=[],busy=false,ack=true,markers=[],pending=false,serial=0;
  let target={tabId:42,chatAddress:"https://chatgpt.com/c/chat-a",chatPath:"/c/chat-a"};
  const repeatHost={
    now:()=>now,id:()=>`tsk_${String(++serial).padStart(10,'0')}`,historyLimit:()=>2,
    load:async()=>structuredClone(stored),save:async value=>{stored=structuredClone(value);},
    schedule(){},resolveTarget:async()=>target,
    inspect:async()=>({ready:!busy,draft:false,generating:busy,timerMarkers:markers}),
    pending:async()=>pending,
    send:async(id,options)=>{await options.beforeSend();sent.push({id,text:options.completionText});return ack?{sent:true}:{sent:false,committed:true};},
    status:async()=>{throw Error("recurring timers must not poll the Agent");}
  };
  let repeat=createTaskCompletionDelivery(repeatHost);
  const first=await repeat.startRepeating({chatAddress:"https://chatgpt.com/c/chat-a",intervalMs:180000,timeZone:"Pacific/Auckland"});
  assert.equal(first.remainingSeconds,180);
  assert.equal(first.repeat,true);
  assert.equal((await repeat.startRepeating({chatAddress:"https://chatgpt.com/c/chat-a",intervalMs:180000,timeZone:"Pacific/Auckland"})).taskId,first.taskId);
  now+=180000;busy=true;await repeat.tick();assert.equal(sent.length,0);
  now+=300000;busy=false;pending=true;await repeat.tick();assert.equal(sent.length,0);
  pending=false;now+=3000;target={tabId:43,chatAddress:"https://chatgpt.com/c/chat-a",chatPath:"/c/chat-a"};await repeat.tick();
  assert.equal(sent[0].id,43);assert.equal(sent.length,1);assert.match(sent[0].text,/chatTabId: 43/);
  assert.equal((await repeat.repeatingStatus(first.taskId)).fireCount,1);
  assert.equal((await repeat.repeatingStatus(first.taskId)).remainingSeconds,180);
  repeat=createTaskCompletionDelivery(repeatHost);
  now+=180000;await repeat.tick();assert.equal(sent.length,2);
  now+=180000;ack=false;await repeat.tick();assert.equal(sent.length,3);
  assert.equal((await repeat.repeatingStatus(first.taskId)).deliveryUncertain,true);
  await repeat.tick();assert.equal(sent.length,3);
  now+=10000;markers=["ResearchTube timer "+first.taskId+" tick 3"];await repeat.tick();
  assert.equal((await repeat.repeatingStatus(first.taskId)).fireCount,3);
  assert.equal((await repeat.repeatingStatus(first.taskId,true)).cancelled,true);
  now+=180000;await repeat.tick();assert.equal(sent.length,3);
  console.log("Repeating timers: busy and pending, coalescing, tab rebind, restoration, uncertain ACK, cancellation: ok");
}

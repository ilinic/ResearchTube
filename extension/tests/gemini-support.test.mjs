import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createBrowserOwner } from '../browser-owner.js';
import { isChatTab } from '../browser-groups.js';
import { createChatContext } from '../chat-context.js';
import { cloudConversation } from '../cloud-connection.js';

const GPT_ORIGIN = 'https://' + 'chatgpt.com';
const GEM_ORIGIN = 'https://' + 'gemini.google.com';
const EX_ORIGIN = 'https://' + 'example.test';

// 1. Manifest permissions & content_scripts include both ChatGPT and Gemini
const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
assert.ok(manifest.host_permissions.includes(GPT_ORIGIN + '/*'));
assert.ok(manifest.host_permissions.includes(GEM_ORIGIN + '/*'));
const targetBridge = manifest.content_scripts.find(cs => cs.js?.includes('chatgpt-chat-target-bridge.js'));
assert.ok(targetBridge.matches.includes(GPT_ORIGIN + '/*'));
assert.ok(targetBridge.matches.includes(GEM_ORIGIN + '/*'));

// 2. browser-owner allows both chatgpt.com and gemini.google.com simultaneously, rejects third-party
const pages = new Map([
  [1, vm.createContext({ location: { origin: GPT_ORIGIN } })],
  [2, vm.createContext({ location: { origin: GEM_ORIGIN } })],
  [3, vm.createContext({ location: { origin: EX_ORIGIN } })],
]);
const tabs = new Map([
  [1, { id: 1, url: GPT_ORIGIN + '/c/abc123', groupId: 10 }],
  [2, { id: 2, url: GEM_ORIGIN + '/app/gem456', groupId: 20 }],
  [3, { id: 3, url: EX_ORIGIN + '/', groupId: 30 }],
]);
const owner = createBrowserOwner({
  getTab: async id => tabs.get(id),
  execute: async options => {
    const page = pages.get(options.target.tabId);
    page.record = options.args?.[0];
    return [{ result: vm.runInContext('(' + options.func.toString() + ')(record)', page) }];
  }
});
await owner.write(1, { groupId: 10, state: 'running' });
await owner.write(2, { groupId: 20, state: 'running' });
assert.deepEqual(await owner.read(1), { groupId: 10, state: 'running' });
assert.deepEqual(await owner.read(2), { groupId: 20, state: 'running' });
await assert.rejects(owner.write(3, { groupId: 30, state: 'running' }), { code: 'TAB_LEFT_GROUP' });

// 3. browser-groups recognizes both platforms as chat tabs
assert.equal(isChatTab(tabs.get(1)), true);
assert.equal(isChatTab(tabs.get(2)), true);
assert.equal(isChatTab(tabs.get(3)), false);

// 4. cloudConversation parses both ChatGPT and Gemini without ID collision
assert.equal(cloudConversation(GPT_ORIGIN + '/c/same-id'), 'same-id');
assert.equal(cloudConversation(GEM_ORIGIN + '/app/same-id'), 'gemini:/app/same-id');
assert.equal(cloudConversation(GEM_ORIGIN + '/u/2/app/same-id/'), 'gemini:/app/same-id');
assert.equal(cloudConversation(GEM_ORIGIN + '/gem/my-gem/conv99'), 'gemini:/gem/my-gem/conv99');
assert.equal(cloudConversation(GEM_ORIGIN + '/app'), null);
assert.equal(cloudConversation(EX_ORIGIN + '/app/same-id'), null);

// 5. chat-context direct binding and Gemini autoBind work alongside ChatGPT without colliding
const bgSrc = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const fnMatch = bgSrc.match(/function chatConversationPath\(value\) \{[\s\S]*?\n\}/);
assert.ok(fnMatch, 'chatConversationPath found in background.js');
const chatConversationPath = vm.runInNewContext('(' + fnMatch[0] + ')', { URL });
assert.equal(chatConversationPath(GPT_ORIGIN + '/c/same-id'), '/c/same-id');
assert.equal(chatConversationPath(GEM_ORIGIN + '/app/same-id'), 'gemini:/app/same-id');
assert.equal(chatConversationPath(GEM_ORIGIN + '/u/1/app/same-id/'), 'gemini:/app/same-id');
assert.equal(chatConversationPath(GEM_ORIGIN + '/gem/my-gem/conv99'), 'gemini:/gem/my-gem/conv99');
assert.equal(chatConversationPath(GEM_ORIGIN + '/app'), null);

let allTabs = [
  { id: 1, url: GPT_ORIGIN + '/c/same-id', groupId: 10, active: true, windowId: 100 },
  { id: 2, url: GEM_ORIGIN + '/app/same-id', groupId: 20, active: false, windowId: 100 },
];
let seq = 0;
const ctx = createChatContext({
  extensionId: 'ext',
  id: () => 'tsk_test00000' + (++seq),
  token: () => '00000000-0000-0000-0000-000000000001',
  getTab: async id => allTabs.find(t => t.id === id),
  queryTabs: async () => allTabs,
  getLastFocusedWindowId: async () => 100,
  conversationPath: chatConversationPath,
  connect: async id => ({ chatTabId: id, group: { groupId: id === 1 ? 10 : 20 } }),
  inspect: async id => ({ group: { groupId: id === 1 ? 10 : 20 } }),
});
const gptCtx = await ctx.direct(1);
const gemCtx = await ctx.direct(2);
assert.equal(gptCtx.chatTabId, 1);
assert.equal(gemCtx.chatTabId, 2);
assert.equal(gptCtx.group.groupId, 10);
assert.equal(gemCtx.group.groupId, 20);

// autoBind selects the single Gemini tab even while ChatGPT tab is active
const autoSingle = await ctx.autoBind('google', false);
assert.equal(autoSingle.status, 'completed');
assert.equal(autoSingle.chatTabId, 2);
assert.equal(autoSingle.group.groupId, 20);

// autoBind picks the active Gemini tab in the last focused window when multiple Gemini tabs exist
allTabs = [
  { id: 1, url: GPT_ORIGIN + '/c/same-id', groupId: 10, active: false, windowId: 100 },
  { id: 2, url: GEM_ORIGIN + '/app/gem-a', groupId: -1, active: false, windowId: 100 },
  { id: 3, url: GEM_ORIGIN + '/app/gem-b', groupId: -1, active: true, windowId: 100 },
  { id: 4, url: GEM_ORIGIN + '/app/gem-c', groupId: -1, active: true, windowId: 200 },
];
const autoFocused = await ctx.autoBind('google', false);
assert.equal(autoFocused.status, 'completed');
assert.equal(autoFocused.chatTabId, 3);
assert.equal(autoFocused.group, null);

// autoBind rejects ambiguous multiple inactive Gemini tabs
allTabs = [
  { id: 2, url: GEM_ORIGIN + '/app/gem-a', groupId: -1, active: false, windowId: 100 },
  { id: 3, url: GEM_ORIGIN + '/app/gem-b', groupId: -1, active: false, windowId: 100 },
];
await assert.rejects(ctx.autoBind('google', false), { code: 'BROWSER_CONTEXT_AMBIGUOUS' });

console.log('Simultaneous ChatGPT + Gemini support + autoBind: ok');

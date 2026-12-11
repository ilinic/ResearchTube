import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { browserToolDefinitions } from '../browser-tools.js';
import { storyboardDefinitions, normalizeStoryboardResult } from '../storyboards.js';
import { timerDefinitions } from '../timers.js';
import { CORE_OPERATIONS, CORE_LEGACY_NAMES, compactCoreDefinitions } from '../core-tools.js';
import { assertSchema } from './fixtures/schema-check.mjs';

const LIMIT = 600; // Built-in top-level MCP descriptions; custom authors own their text.
const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
const bundle = await readFile(new URL('../dist/background.js', import.meta.url), 'utf8');
const event = { addListener() {} };
const context = vm.createContext({
  URL, Intl, TextEncoder, TextDecoder, AbortController, console: { info() {} },
  setTimeout, clearTimeout,
  chrome: {
    runtime: { getManifest: () => ({ version: "9.8.7" }), id: 'fixture', getURL: p => p, onInstalled: event, onStartup: event, onMessage: event },
    tabs: { onRemoved: event, onUpdated: event, onActivated: event },
    alarms: { onAlarm: event }, action: {},
    storage: { local: { get: async defaults => defaults, set: async () => {} } }
  }
});
vm.runInContext(bundle, context);
const tools = JSON.parse(JSON.stringify(context.publicMcpTools()));
assert.equal(new Set(tools.map(t => t.name)).size, tools.length);
const descriptionViolations = tools.flatMap(tool => {
  if (typeof tool.description !== 'string' || !tool.description.trim()) return [`${tool.name}: missing description`];
  return tool.description.length > LIMIT ? [`${tool.name}: ${tool.description.length}/${LIMIT}`] : [];
});
assert.deepEqual(descriptionViolations, [], `MCP description budget violations:\n${descriptionViolations.join('\n')}`);
const byName = name => tools.find(t => t.name === name);
for (const tool of [...browserToolDefinitions(), storyboardDefinitions({}, {})[0]]) {
  assert.equal(byName(tool.name).description, tool.description, tool.name + ' source/bundle description');
}
const sourceFunction = source.slice(source.indexOf('function toolDefinitions()'), source.indexOf('\nfunction isPrivateMcpTool'));
const sourceTools = vm.runInContext(sourceFunction + '; publicMcpTools()', context);
assert.deepEqual(JSON.parse(JSON.stringify(sourceTools)), tools, 'source and shipped worker definitions must agree');
assert.equal(byName('media_show'), undefined);
assert.equal(byName('media_load_workspace_image'), undefined);
assert.equal(byName('media_copy_workspace_path'), undefined);
assert.match(byName('media_view').description, /Appends files to existing Composer/);
assert.match(byName('media_view').description, /Finish the response/);
assert.ok(byName('workspace_open_folder').inputSchema.properties.workspacePath, 'folder opening uses the public Workspace path convention');
assert.ok(!Object.hasOwn(byName('workspace_open_folder').inputSchema.properties, 'path'));
assert.equal(byName('workspace_open_folder').inputSchema.properties.workspacePath.default, '');
assert.deepEqual(byName('workspace_open_folder').annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
assert.equal(byName('workspace_open_folder')._meta?.ui, undefined, 'Explorer opening does not require a custom widget');
assert.match(byName('site_read').description, /untrusted data/);
assert.match(byName('site_interact').description, /never replay completed steps/i);
assert.match(byName('site_get_images').description, /selected images/);
assert.match(byName('site_get_files').description, /selected documents, audio or video/);
assert.match(byName('site_get_files').description, /For images use site_get_images/);
for (const name of ['site_get_images', 'site_get_files']) {
  const tool = byName(name);
  assert.ok(tool.description.length <= 400, name + ' stays concise');
  assert.match(tool.description, /study-this-site.*without overwriting/);
  assert.match(tool.description, /addToChat=true \(default\).*attaches.*sends a continuation.*initiating chat; false saves only/);
  assert.match(tool.description, /asynchronous task.*site_files_status.*site_files_cancel/);
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
  assert.equal(tool.inputSchema.properties.addToChat.default, true);
  assert.match(tool.inputSchema.properties.addToChat.description, /save Workspace files only.*no chat attachment or message/);
  assert.match(tool.inputSchema.properties.resourceId.description, /observed in this exact tab.*URLs are not accepted/);
  assert.match(tool.inputSchema.properties.resourceIds.description, /same target tab/);
  assert.match(tool.inputSchema.properties.chatTabId.description, /initiating chatTabId/);
  assert.ok(!Object.hasOwn(tool.inputSchema.properties, 'url'));
  assert.ok(!Object.hasOwn(tool.inputSchema.properties, 'chatId'));
}
for (const [name, operations] of Object.entries(CORE_OPERATIONS)) {
  const tool = byName(name);
  assert.ok(tool, name + ' compact public tool');
  assert.deepEqual(tool.inputSchema.properties.op.enum, Object.keys(operations));
  assert.ok(tool.inputSchema.required.includes('op'));
}
for (const name of CORE_LEGACY_NAMES) assert.equal(byName(name), undefined, name + ' must remain internal');
const timer = byName('timer');
assert.match(timer.description, /persistent repeating/i);
assert.match(timer.description, /cancel to stop/i);
const internal = JSON.parse(JSON.stringify(context.toolDefinitions()));
for (const tool of timerDefinitions({}, {})) {
  assert.equal(internal.find(t => t.name === tool.name).description, tool.description);
}
const expectedCompact = compactCoreDefinitions(internal);
for (const tool of expectedCompact) assert.deepEqual(byName(tool.name), tool, tool.name + ' compact schema');
for (const tool of tools.filter(t => t.inputSchema.properties?.addToChat && !['site_get_images', 'site_get_files'].includes(t.name))) {
  assert.match(tool.description, /asynchronous.*creation.data/);
  assert.match(tool.description, /media_task_status.*media_task_cancel/);
  assert.equal(tool.inputSchema.properties.addToChat.default, false);
}
for (const reason of ['STORYBOARD_NOT_AVAILABLE', 'STORYBOARD_VIDEO_LIVE', 'STORYBOARD_CONTEXT_UNAVAILABLE']) {
  const input = { videoId: 'aqz-KE-bpKQ', available: false, reason, comment: 'private' };
  const result = context.normalizeStoryboardResult('youtube_storyboard_get_info', input);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), normalizeStoryboardResult('youtube_storyboard_get_info', input));
  assert.match(result.comment, /visual_map_create/);
  assert.ok(!JSON.stringify(result).includes('private'));
  assertSchema(byName('youtube_storyboard_get_info').outputSchema, result);
}
console.log('MCP descriptions: bounded, source/bundle consistent, critical guidance and storyboard fallback verified.');

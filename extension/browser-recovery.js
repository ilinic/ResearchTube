import { browserError } from "./browser-tools.js";

// A Chrome cancellation can be an explicit user/DevTools action. Never
// silently override it. Store the barrier for the browser session, not forever.
export function createBrowserRecovery(host = {}) {
  const blocked = new Map();
  let generation = 0;
  const message = "Chrome ended debugger access. Explicitly resume this group with system_get_chat_context (resumeGroup=true) before reconnecting.";
  async function assertAllowed(tabId) {
    if (blocked.has(tabId) || await host.readBlock?.(tabId) || blocked.has(tabId))
      throw browserError("BROWSER_DEBUGGER_RESUME_REQUIRED", message);
  }
  async function block(tabId) {
    blocked.set(tabId, ++generation);
    await host.writeBlock?.(tabId, true);
  }
  async function resume(tabId) {
    const version = blocked.get(tabId);
    await host.writeBlock?.(tabId, false);
    if (blocked.get(tabId) === version) blocked.delete(tabId);
    else await host.writeBlock?.(tabId, true);
  }
  return { assertAllowed, block, resume, forget: resume, message };
}

// Chrome promises cannot be cancelled. A late result must not revive the
// old observation or cause an uncertain mutation to be replayed.
export async function boundedBrowserCommand(work, timeoutMs = 15000) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(work), new Promise((_, reject) => {
      timer = setTimeout(() => reject(browserError("BROWSER_COMMAND_TIMEOUT", "Chrome did not confirm the command in time. Read the current document before further input.")), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

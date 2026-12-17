# ResearchTube architecture

## Purpose

ResearchTube connects ChatGPT to public YouTube research and local media operations without exposing a listener to the internet or sending large local media through MCP. The Chrome Extension is the MCP server and browser automation layer. The optional Python Local Agent owns local executables, the Workspace and media processing.

## System topology

```mermaid
flowchart TD
    C[ChatGPT] <--> T[Public ResearchTube MCP and OAuth]
    T <--> E[Chrome Extension outbound WebSocket]
    E <--> Y[YouTube page bridge]
    E <--> A[Local Agent on 127.0.0.1]
    A <--> W[Workspace and local executables]
```

Setup starts in ChatGPT with OAuth before Extension or Agent installation. The canonical MCP URL is the root origin, without a `/mcp` suffix. There are no server-side transcripts or free transcript quotas. Tools execute through the account's single active desktop extension. The Extension connects outbound; the Agent remains loopback-only. See [Public connection](features/PUBLIC_CONNECTION.md).

## Components

The public entry point lives in [`cloudflare-worker/`](../cloudflare-worker/README.md).
D1 owns accounts and installation credential hashes; Durable Objects route
requests by authenticated account to its single active extension.
`extension/cloud-connection.js` owns enrollment and the relay adapter;
The extension pins explicit chat targets locally inside execution. The
[Chrome protocol](../cloudflare-worker/PROTOCOL.md) applies to dispatch and
asynchronous delivery. Real Chrome/ChatGPT verification remains a rollout
requirement independently of automated test success.

| Component | Main sources | Responsibility |
| --- | --- | --- |
| MCP service worker | `extension/background.js` | Public relay, MCP schemas, validation, task orchestration, Settings state and browser automation |
| YouTube isolated bridge | `extension/youtube-content.js` | Typed boundary between Extension messages and the YouTube page world |
| YouTube MAIN bridge | `extension/youtube-page-bridge.src.js` | Anonymous requests in the normal `youtube.com` origin; only normalized research data leaves the page |
| Storyboard Extension module | `extension/storyboards.js` | Storyboard schemas, validation and public result projection |
| System context and diagnostics | `extension/system-tools.js`, `extension/chat-context.js`, `extension/system-diagnostics.js` | Widget-authenticated manual group discovery and bounded sanitized error journal |
| Current-chat binding | `extension/chatgpt-chat-target-bridge.js`, `extension/ui/chat-target-v1.html` | Compact task handshake using Chrome sender identity, independent of ChatGPT layout |
| Settings and popup | `extension/settings.*`, `extension/popup.*` | Connection, Agent status, tool availability and bounded diagnostics |
| Local Agent | `agent/researchtube_agent.py`, `agent/custom_tools.py` | Workspace, executable discovery, downloads, FFmpeg operations, speech callbacks, Custom Tools and loopback media serving |
| Timer Agent module | `agent/timers.py`, `agent/task_history.py` | Real durations/deadlines, clock diagnostics and bounded terminal-task history |
| Storyboard Agent module | `agent/storyboards.py` | Storyboard discovery, selection, downloads, timestamps and task lifecycle |

Generated files are `extension/dist/background.js` and `extension/youtube-page-bridge.js`. Their source files must be changed first.

Browser recovery is centralized in extension/browser-recovery.js: session-scoped cancellation barriers, bounded CDP commands, and explicit resume. Browser Agent invalidates both local and grouped observations on recoverable connection failure and retries only a fresh read; an uncertain mutation is never repeated.

## Public request lifecycle

1. ChatGPT calls the public MCP endpoint using OAuth.
2. Route directly to the authenticated account's single active Extension. New enrollment replaces the previous connection. Offline calls fail immediately. No conversation widget or preliminary status check is required. Explicit tabId/chatTabId selects a chat only when needed; the Extension pins its live document inside execution.
3. `handleMcpRequest` validates the tool input and executes browser or loopback Agent work.
4. The Extension normalizes the response before returning it through the relay.

The Extension exposes JSON text and structured content. Expected state and input failures use stable codes. Unexpected failures remain MCP tool errors.

## Browser research path

Public search, metadata, transcript, channel, playlist and comment operations retain their established anonymous transport with credentials omitted. The Extension reuses a matching open YouTube tab when needed or creates an inactive tab. It never reads YouTube cookies, requests Chrome's cookies permission or performs account mutations.

The isolated bridge checks the page origin and message source. The MAIN-world bridge receives only allowlisted actions and arguments. Sensitive page state, request headers, raw response bodies and private diagnostics are not returned through MCP.

Before a page tool runs, the worker verifies both bridge layers against the
installed Extension version. Missing or stale layers are reinjected and checked
without reloading the tab. The bundled MAIN bridge and isolated content script
use versioned message namespaces, so surviving listeners from an older Extension
cannot answer current requests or retain the previous research transport.

Transcripts retain the established anonymous transport: watch HTML, minimal
ANDROID player request and timedtext, with credentials omitted throughout.
Caption selection prefers identifiable original-language metadata, then English,
then the first available track. An explicit languageCode or trackIndex overrides
automatic selection; unavailable explicit requests fail.
All other research also omits credentials; no session authorization decoration
is used.

Search requests are serialized, briefly cached and placed into a bounded backoff after verification, HTTP 403 or HTTP 429 responses. ResearchTube reports a retry delay rather than attempting to bypass YouTube verification.

## Local Agent boundary

The Agent also exposes an independent, stateless Streamable HTTP YouTube MCP
on `/mcp`. `agent/local_mcp.py` owns this transport and local dataset tasks;
`extension/local-mcp.js` maintains the outbound private loopback WebSocket.
An exact Extension identity and per-run pairing secret protect that browser
bridge. Host/Origin validation rejects website-origin MCP requests. This path
does not use cloud enrollment or ChatGPT. Canonical browser schemas are
generated into `agent/local_mcp_catalog.py` during the Extension build; five
dataset/diagnostic tools are local-only. Productive browser calls check YouTube
sign-in as a readiness gate but use anonymous public-data requests. See
[Local YouTube MCP](features/LOCAL_YOUTUBE_MCP.md) for boundaries and budgets.

The Agent is a Python asyncio HTTP service bound to `127.0.0.1`. It has no OpenAI credential. The Extension checks `/health` and requires the Agent's positive integer `interfaceVersion` to equal the Extension's required interface version before using Agent-backed tools.

Agent health is a startup snapshot. The loopback server and startup summary become available before the background diagnostic batch completes. Component versions and Chrome silent-debugger launch flags are checked exactly once per Agent run. Windows Chrome checks use native process arguments through psutil; unreadable arguments report unknown instead of disabled. Tool/path/version checks publish their results and finish all component log lines first; the Agent then prints its waiting-for-requests line, yields to the already-serving event loop and starts the low-priority Chrome check. The two diagnostic stages do not overlap. Unfinished checks report `checking`. Discovery filesystem work runs outside the request event loop. `/health` only returns the prepared public snapshot: no subprocesses, component discovery, disk-space refresh, configuration reads or task-history pruning occur on this route. Platform and Workspace health/free space are captured at startup as well. Restart the Agent after changing components or Chrome launch flags to refresh diagnostics. Settings connection tests and `system_agent_status` read this same snapshot and do not refresh it.

The popup renders local connection/version information and actions independently of its Agent status request. Agent availability may initially show “Checking…”. While the one-time Chrome check remains pending, a bounded popup-only reread updates the display without triggering diagnostics; no periodic Chrome process inspection runs.

Executable discovery checks the bundled `agent/tools/<component>/` location before system `PATH`. Components currently include yt-dlp, Deno, FFmpeg, ffprobe, cloudflared and the local YouTube PO-token provider.

The Agent console may show physical installation paths for the local user. Normal health and MCP responses must not.

## Windows desktop host

`agent/desktop.py` provides a Windows tray icon using the same PNG as the Extension, a read-only Tk live log window, bounded in-memory history and rotated `agent/logs/agent.log` files. Tk stays on the main thread; a separate asyncio worker owns the loopback server. Hiding the log does not stop the server. Exit cancels and awaits the existing server/task cleanup. A named mutex prevents duplicate Windows instances on one port. `researchtube_agent.pyw` launches without a terminal; Windows source launches detach to pythonw, and the EXE hides its owned console early. `--console` preserves terminal operation and speech-helper dispatch bypasses all desktop setup. macOS/Linux retain console mode.

## Workspace model

`workspacePath` in external `agent/agent-config.json` selects the physical root. The shipped relative default is `workspace` beside the Agent; missing or blank legacy values use the same default without prompting or rewriting configuration. A missing directory is created; existing files are preserved. `runtime_paths.installation_root()` selects the script directory in Python mode and `sys.executable`'s directory in frozen mode, never PyInstaller's extraction directory. Config, tools and Custom Tools share this external root. Relative Workspace paths resolve there; absolute local paths select another location. The root is resolved once before startup health/server initialization and stays fixed until restart. Missing settings in older configurations retain the legacy default; invalid values stop startup. Existing files are not migrated. MCP uses only logical POSIX-style paths such as `downloads/example.mp4`, never the configured physical path.

`WorkspacePathResolver` rejects:

- absolute, drive and UNC paths;
- backslashes, NUL, empty components, `.` and `..`;
- non-portable or Windows-reserved components;
- traversal outside the canonical Workspace root;
- symbolic links and supported redirect/reparse-point traversal;
- an existing destination when an operation promises no overwrite.

The Extension independently validates paths and allowlists Agent response fields. Built-in Workspace protection does not sandbox future trusted external modules, which run with the operating-system user's permissions.

`workspace_open_folder` is an explicit Windows desktop action: the Extension validates the logical directory path, the Agent resolves the existing directory inside Workspace and requests Explorer to open it. The MCP result includes only the logical path and whether the desktop launch was requested; it cannot confirm that the window became visible. No public URL, local HTTP navigation link or custom ChatGPT widget is used.

## Asynchronous task model

All artifact producers use one public creation-and-optional-delivery supervisor in extension/artifact-tasks.js. media_task_status/media_task_cancel and specialized aliases expose the same lifecycle. Native metadata is in creation.data, created paths in files, and optional upload/delay/Send in chat. Single captures/crops/clipboard reads also return an asynchronous handle. Public file sources use workspacePath; destination roles have explicit Workspace-qualified names. See [Artifact tasks](features/ARTIFACT_TASKS.md).

```mermaid
stateDiagram-v2
    [*] --> working
    working --> completed
    working --> failed
    working --> cancelled
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

A start call returns a task ID, initial state and `pollIntervalMs`. Status responses expose a monotonic `progressPercent` and bounded public metadata. Polling must not be faster than the returned interval. Where useful, completed outputs are published one at a time and retained if a later item fails or cancellation is requested.

FFmpeg tasks use native progress or completed-unit counts rather than fabricated timers. The Agent log appends the percentage to ordinary task status requests without dumping tool inputs or internal callback routes.

All Agent task managers retain only the latest `limits.completedTaskHistoryLimit` terminal records (default 2000), after each runner actually finishes. Queued/working tasks are preserved. Eviction releases task metadata, diagnostics and result references, never Workspace files. Extension-owned Library and current-chat tasks apply the same configured per-manager cap to their Maps and persisted task records. Limits are read on demand. Storyboard publication fingerprints are also bounded; eviction only requires content verification again when reusing a file.

Timers use the same task lifecycle, ordinary short task IDs and compact percentage logs. `agent/timers.py` separates monotonic relative duration from calendar deadlines, obtains an optional HTTPS UTC sample, returns clock-change warnings and detects suspend where system counters support it. Timers remain only in memory; restart/history eviction gives a meaningful not-found result. They cannot independently wake ChatGPT. See [TIMERS.md](features/TIMERS.md).

The developer default for automatically discovered custom tools lives in `agent-config.json` as `newToolsEnabledByDefault`, not in the Settings UI. New built-in tools default to enabled independently of this parameter. Individual saved tool choices remain authoritative. The Extension reads the default when registering a previously unknown custom tool and uses its last known default (initially true) if the Agent is unavailable.

Developer-defined Custom Tool packages live under `agent/custom-tools/`. The
Agent reads each package manifest at startup and the Extension publishes the
declared MCP definitions after the Agent is restarted. A package may expose
multiple explicit tool names and implementation entry points; task execution
uses the shared Custom Tool status/cancel lifecycle.

## Media processing

- `ffprobe` supplies stream, format, chapter and program metadata.
- `ffmpeg` performs frame extraction, visual maps, image crop, screen/camera capture and media clipping.
- `yt-dlp` resolves formats and downloads complete or partial public YouTube media. Download stdout/stderr use explicit UTF-8 and one incremental decoder per pipe, preserving Unicode final paths across arbitrary read boundaries. Completion still requires the reported final file to exist inside the Workspace; filenames are not guessed from directory contents.
- YouTube storyboards download ready-made image sheets rather than video, detect the received format and preserve it during publication and timestamp annotation.
- Google Translate TTS is driven in a retained background tab. Source text is inserted by script, the listen control is clicked with CDP browser input, and file output is collected from CDP network response bodies.
- Windows TTS uses Windows speech voices and produces WAV output. Source mode starts the helper script; frozen mode starts the same EXE with `--windows-speech-helper`, dispatched before normal Agent setup. WinRT dependencies are bundled; each frozen helper resets PyInstaller's environment for its own extraction lifetime.

Media creation tools return Workspace metadata. Attach results to ChatGPT with `addToChat:true` or `media_view`.

## ChatGPT file submission

Library storage and `media_view` share serialized CDP file-chooser, attachment and Send automation. The Agent resolves logical Workspace paths through separate private endpoints and partitions eligible files from files exceeding each feature's configured size limit. Physical paths stay in the private Extension–Agent exchange; public task documents expose only logical paths.

Library uses a dedicated background service conversation. Public `media_view` calls supply the exact tabId from the startup prompt. The relay adapter pins the live document inside the call, before task creation; missing targets fail immediately. No connection widget or handshake is required. Navigation, closure, duplicates or disconnect invalidate the target without selecting another chat. The legacy local widget path remains isolated from public relay routing. Delivery always appends to the existing Composer and sends its text/attachments together with task data; no policy parameter is exposed or stored. Trusted text edits and added cards are allowed during upload and Send delays. The shared `extension/chat-composer.js` resolves one visible editor; hidden legacy textareas are ignored and ambiguous editors stop automation. At attachment time, retain the visible-card baseline and require at least that baseline plus the requested file count before Send. Filenames, extensions, native FileList identities and same-count replacement do not affect readiness. Missing cards/readiness receive configured retries. Cancellation, exact conversation identity and prepared-document guards remain active through every retry. Browser continuation text is appended at the live editor's end and confirmed before Send; cleanup removes only listeners. Help, Study this site and Describe this video instead call a separate unconditional Composer-clear helper in their exact new chat before inserting their startup prompt. Current-chat file delivery never creates or activates another tab. Tasks persist in Extension storage, use phase-based monotonic progress, and support cancellation until the Send click starts. Unbound queued tasks survive Extension worker suspension with their original private capability and absolute handshake deadline; no Composer work has started. Interrupted attachment/submitting operations and already-bound standalone queued submissions are not replayed after restart; stale tab IDs must not be reused.

The optional media progress widget displays one compact row: “ResearchTube · Adding files to chat…”. Its own HTML is 32px high and requests no border. Resource metadata declares `openai/ui.availableDisplayModes: ["inline"]` so this service component is not advertised for fullscreen or PiP; the installed ChatGPT host must honor that declaration. It reports height through the MCP Apps `ui/notifications/size-changed` notification (`{height: 32}`) and the optional ChatGPT helper `window.openai.notifyIntrinsicHeight(32)`, which accepts a number. The host controls the final iframe and initial reserved height; ResearchTube does not guarantee a particular host minimum or eliminate the host's initial layout transition. No external CSS hides the widget, and the binding content script never changes ChatGPT container styles, removes host nodes or relays sizing through nested frames. Binding uses documented tool-result metadata, private events/markers and Chrome sender identity, with no ChatGPT CSS classes or message-text matching. Late metadata/content-script injection and transient runtime failures retry within the existing 30-second task deadline. A private successful-binding receipt acknowledges late duplicate handshakes from the same authenticated tab and conversation, including after task completion or worker suspension, without replaying attachment or Send. Unbound failed/cancelled tasks remain ineligible. Binding refusal diagnostics include a validated task ID, state and rejection category, never the private capability. Binding success is not upload or Send completion; the caption describes the operation, while `media_view_status` provides the authoritative outcome. Binding errors use a short visible message and bounded console diagnostics.

A positive `sendDelaySeconds` splits file attachment and Send into separate serialized CDP sessions. The page-side edit guard stays installed while CDP is detached; only task state, filenames, logical paths and a guard token are persisted for the waiting stage, never Agent host paths. A short timer and a Chrome alarm wake the task no earlier than `sendNotBefore`; long waits use the alarm without blocking the global file-automation queue. `waitingToSend` may survive MV3 worker suspension because no Send was attempted; resume requires the same originating tab, conversation and live guard token. Reloading/navigating the page invalidates that guard and stops Send. Other tabs can submit while one task waits, but a second task using the reserved Composer is refused before mutation. Cancellation is marked synchronously before cleanup and checked at operation boundaries and while waiting for Send readiness. A synchronous commit immediately before trusted mouse input makes cancellation lose once Send starts. Cleanup disposes only the private guard, alarm and debugger session; it never removes attachments or clears text.

Current-chat attachment can wait for the initiating assistant response to finish before Send becomes enabled. Status and cancellation remain available in that same turn: a positive delay allows inspection of `waitingToSend`, countdown and pre-Send cancellation. For actual submission, finish the response after any required pre-Send checks instead of indefinitely polling completion while Send is disabled. The automatically sent attachment message can trigger a following turn to verify completion; timers do not resume ended assistant responses. Completion means a Send click, without claiming downstream upload processing or Library availability.

## Speech path

Google Translate speech uses a retained inactive tab. ResearchTube waits for full page readiness, clears earlier text, inserts and verifies new text, waits for the source listen control to become enabled, emulates focus and an active page lifecycle through CDP, then clicks `aria-label="Listen to source text"` with browser input. The tab is never closed by the task.

For file-only output, the tab is muted during playback. ResearchTube waits for playback completion and the collected audio response before saving and restoring the previous mute state. For speakers or both, playback remains audible as requested.

## Security and privacy

- Installation credentials stay in trusted Extension storage; only hashes are stored on the server.
- YouTube research omits cookies and account authorization and performs no account mutations.
- Diagnostics exclude credentials, cookies, request headers, signed URLs, transcript bodies and unbounded child-process output.
- Agent HTTP access is loopback-only.
- Public shares are explicit, temporary cloudflared operations and never expose the Agent API.
- File creation is non-overwriting by default.
- Clipboard, screen and camera access occur only through explicit tool calls.

## Compatibility and versions

Extension and Agent implementation versions are independent. Increment only the component whose behavior changes; synchronize their implementation versions only on an explicit user request. Compatibility is governed by the separate interface version. The Extension refuses Agent-backed calls when the versions do not match, while browser-only YouTube research remains available.

Current values must be read from code or `system_agent_status`; documentation does not hard-code release numbers.

## Source of truth

- Public tool schemas and routing: `extension/background.js` and feature modules.
- Agent HTTP routing and behavior: `agent/researchtube_agent.py` and `agent/storyboards.py`.
- Manifest permissions: `extension/manifest.json`.
- Build and test commands: `extension/package.json`.
- Stable architectural intent and invariants: this document and repository-root `AGENTS.md`.

## Browser Agent

`browser-groups.js` treats each Chrome group as a shared workspace and discovers all HTTP/HTTPS tabs. `browser-agent.js` creates a copied site and initial chat, manages per-tab page contexts and file tasks, and routes each result to its initiating chat. Every saved grouped ChatGPT tab can initiate Site tools and be targeted by them. Closing or moving a tab cancels only work involving that tab; closing the initial chat after startup does not stop the group.

`browser-owner.js` maintains a tiny group ID/state marker in the Extension's isolated ChatGPT page world, mirrored across grouped chats. It survives worker suspension and contains no owner ID. No roster or group record is written to Chrome Storage, and no Composer is touched. Public Site `chatTabId` remains explicit routing, not authentication of the MCP request's origin. `groupChanges` and page changes use caller-specific baselines.

`tab-automation.js` shares a queue per physical tab across page and Composer/file work, and reference-counts debugger leases. Different sites can proceed independently. Source extraction releases its queue before file delivery to the initiating chat, preserving cancellation and exact-conversation checks. See [Browser Agent](features/BROWSER_AGENT.md).

`browser-page.js` keeps tab/document-scoped AX/DOM references and frame-local navigation guards. Visible empty-alt/CSS images supplement AX. `browser-frame-policy.js` excludes protected frame schemes, bounds child-frame work and normalizes Chrome root debugger restrictions. Child failures preserve main AX text; page metadata reports partial frame/image coverage. `agent/browser_resources.py` still ingests bounded private bytes through its existing private filename-tag contract and publishes exclusive Workspace outputs. Signed resource URLs, credentials, physical paths and bytes never enter public MCP results. Observation/timing options are read once per new group; grouping is required. See [Browser Agent](features/BROWSER_AGENT.md).

## Optional task chat context

See [Task chat context and automatic Send](features/TASK_CHAT.md). Startup prompts provide ChatGPT tabId once. Asynchronous launches accept it optionally; public workflow completion notifies only idle ChatGPT. The independent Composer watchdog shares the existing Send controller and configurable stability timeout. Task IDs remain unchanged.

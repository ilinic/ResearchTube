*** Begin Patch
*** Update File: ResearchTube-recovery-20261216/docs/TOOLS.md
@@
-Timers live in Extension local storage, keyed by the canonical ChatGPT conversation address. Start uses the verified live tab to obtain that address, but does not persist its numeric tab ID. A successful browser-wide scan proving the conversation is no longer open deletes its timer, including migrated old records.
+The extension's per-operation settings and internal routing names are `timer_start`, `timer_status`, and `timer_cancel`; invoke them through the public `timer` tool as above.
+
+Timers live in Extension local storage, keyed by the canonical ChatGPT conversation address. Start uses the verified live tab to obtain that address, but does not persist its numeric tab ID. A successful browser-wide scan proving the conversation is no longer open deletes its timer, including migrated old records.
*** End Patch# MCP tool reference

This is a behavioral index, not a duplicate of the JSON Schemas. Exact schemas and defaults are authoritative in the owning Extension modules: `background.js`, `browser-tools.js`, `storyboards.js`, `timers.js` and `artifact-tools.js`. Custom tools come from their package manifests. See [Development](DEVELOPMENT.md) for ownership.

## Public connection setup

The public MCP URL is **https://rtube.win**, with OAuth and no `/mcp` suffix.
Connect it in ChatGPT before installing the Extension or optional Agent.
The server adds `system_connection_status` for optional, user-requested account and extension diagnostics. Productive calls go straight to the account's single active extension. Connecting a new installation disconnects the previous one. Account connection needs no per-chat setup; the current-chat widget identifies a tab only when a tool needs its context.

YouTube research and local reads need no chat target. Delivery uses explicit `tabId`; Site tools use `chatTabId`, returned by the current-chat widget. The extension checks the exact live document inside execution. Missing or changed targets fail immediately without selecting another tab. There is no server-side transcript service.
See [Public connection](features/PUBLIC_CONNECTION.md).

## Local YouTube MCP

For independent Codex use, the Agent also serves **http://127.0.0.1:17843/mcp**.
This local-only catalog includes the eight YouTube read tools below and these
five additional tools. It requires the updated Agent and Extension, but no
cloud enrollment or ChatGPT tab. See [Local YouTube MCP](features/LOCAL_YOUTUBE_MCP.md).

| Local-only tool | Behavior |
| --- | --- |
| `youtube_comments_export` | Starts paginated comment/reply collection into a new Workspace JSONL dataset; counts roots plus replies against the requested ceiling. |
| `youtube_research_task_status` | Returns export progress, counts, saved path and terminal error. |
| `youtube_research_task_cancel` | Stops collection and preserves already saved records. |
| `youtube_dataset_read` | Reads bounded dataset records with optional text/parent filtering. |
| `youtube_bridge_status` | Reports local Extension connectivity without opening YouTube. |

Local browser calls require YouTube sign-in and reuse or create one inactive
YouTube tab. Requests retain the original anonymous transport without account
cookies or authorization. Files persist
after Agent restart, while task IDs do not.

Transcript requests use the established anonymous ANDROID
player/timedtext path omits credentials. Local sign-in checks still apply.

## Artifact tasks and paths

Every artifact producer accepts `addToChat` (false by default) and `sendDelaySeconds` (zero by default). Captures, cropping and clipboard reads are asynchronous as well. One task covers creation plus optional upload/Send in the originating chat. Use `media_task_status` and `media_task_cancel`; specialized status/cancel commands return the same complete workflow. `files[].workspacePath` selects created outputs uniformly; native results and counters are in `creation.data`, upload and delay information in `chat`. See [Artifact tasks](features/ARTIFACT_TASKS.md) for limits, cancellation and restart behavior.

| Tool | Behavior |
| --- | --- |
| `media_task_status` | Checks any artifact task: creation, produced paths, optional chat upload/Send, delay, errors and progress. |
| `media_task_cancel` | Cancels creation or pending delivery, preserving published files and Composer contents; cannot undo committed Send. |

Public source/selection arguments use `workspacePath`. Destination files use `outputWorkspacePath`, output folders `outputWorkspaceDirectory`; move uses `destinationWorkspacePath`. Sharing distinguishes `workspacePath`, `workspaceDirectory` and `probeWorkspacePath`. Older public argument names are rejected; Agent-only names and private viewer actions are unchanged.

## Timers

ResearchTube supplies persistent recurring wake-ups for an existing ChatGPT conversation. See [timer behavior](features/TIMERS.md).

| Tool | Purpose |
| --- | --- |
| `timer` (`op=start`) | Start recurring chat wake-ups for an interval; returns immediately. |
| `timer` (`op=status`) | Read remaining time, timestamps, fire count and delivery state. |
| `timer` (`op=cancel`) | Stop future wake-ups. |

Timers live in Extension local storage, keyed by the canonical ChatGPT conversation address. Start uses the verified live tab to obtain that address, but does not persist its numeric tab ID. A successful browser-wide scan proving the conversation is no longer open deletes its timer, including migrated old records.

## Common behavior

- Public tool availability is configurable by exact name in ResearchTube Settings.
- `system_agent_status` is always enabled so compatibility can be diagnosed.
- Agent-backed tools require a running compatible Agent.
- Workspace paths are logical `/`-separated paths, never physical paths.
- Creation tools do not overwrite existing files silently.
- Long operations return a task ID. Poll the matching status tool no faster than `pollIntervalMs`.
- Attach local media using `media_view` or a creation tool's `addToChat:true` option.

## Custom Tools

Custom Tools are developer-defined packages under `agent/custom-tools/`. Each
package has a `manifest.json` with a `groupTitle` and a list of tools. Each
tool has an explicit MCP `name`, a `title`, an object `inputSchema`, and an
`entryPoint` such as `tools.py:count_words`. A package may expose multiple
tools. `execution: "sync"` returns a result directly; `execution: "task"`
returns a task immediately with a standard `tsk_` plus ten-character
URL-safe ID and uses `custom_tool_status` and `custom_tool_cancel`. Settings
places these universal commands under **Custom Asynchronous Tasks**, followed
by each custom package group with its manifest `groupTitle`. See [Custom Tools](features/CUSTOM_TOOLS.md).

| Tool | Behavior |
| --- | --- |
| `custom_tool_status` | Returns progress, result or error for an asynchronous Custom Tool task. |
| `custom_tool_cancel` | Requests cancellation of an asynchronous Custom Tool task. |

## System

| Tool | Behavior |
| --- | --- |
| `system_agent_status` | Reports Extension and Agent versions and interface compatibility, plus the saved startup OS, Workspace/free-space, component and Chrome automation diagnostics. Pending background checks report `checking`; status calls never rerun them. Restart the Agent to refresh the snapshot. |
| `system_get_chat_context` | Identifies the exact current ChatGPT tab using a compact widget; no startup ID is required. Optionally resume a stopped group with `resumeGroup: true`. |
| `system_chat_context_status` | Polls the widget identification task and returns the live `chatTabId` and optional group. |
| `system_chat_context_cancel` | Cancels pending identification without changing tabs or Composer contents. |
| `system_get_diagnostics` | Reads recent sanitized errors and warnings, newest first: default 20, maximum 100. Optional exact tool, tab or task filters. Includes tool calls, browser failures/omissions and Extension failures; no raw website console or page/chat content. |

## Text to Speech

| Tool | Behavior |
| --- | --- |
| `system_speech_list_voices` | Lists opaque Windows speech voice IDs and public names. Windows only. |
| `system_speech_speak` | Starts Google Translate or Windows speech with exactly one output mode: speakers, file or both. Google Translate is the default engine. |
| `system_speech_status` | Returns speech phase, percentage, selected engine/voice and saved file metadata when applicable. |
| `system_speech_cancel` | Stops a working speech task and releases playback/network resources. The retained Google Translate tab is not closed. |

## Workspace

| Tool | Behavior |
| --- | --- |
| `workspace_list` | Lists one Workspace directory with optional extension filtering and a bounded result count. |
| `workspace_stat` | Returns type, size and modification time for one existing logical path. |
| `workspace_open_folder` | Requests Windows Explorer to open an existing Workspace directory on the computer running the Local Agent; `workspacePath: ""` opens the Workspace root. Requires an explicit user request. Does not create, download or share files. |
| `workspace_mkdir` | Creates a logical directory and missing parents. |
| `workspace_move` | Moves or renames a Workspace object without overwriting the destination. |
| `workspace_delete` | Deletes one regular file or one empty directory; no recursive mode exists. |

## Media and images

| Tool | Behavior |
| --- | --- |
| `media_probe` | Returns selected ffprobe format, stream, chapter and program metadata without the physical filename. |
| `media_clip` | Cuts, converts or extracts audio. Uses `workspacePath`, optional ordered `segments` and conditional `outputFormat`. Copies compatible streams without quality loss; encodes incompatible streams with automatic quality profiles. Without intervals, `outputFormat` is required. |
| `media_clip_get_task` | Returns the complete workflow with native FFmpeg progress and clips in creation.data. |
| `media_clip_cancel_task` | Cancels cutting/conversion and preserves clips already published. |
| `media_capture_frame` | Starts extraction of frames from a Workspace video or selected YouTube format/ranges, up to `limits.mediaCaptureFrameMaxFrames`. |
| `media_capture_frame_get_task` | Returns the complete workflow with extraction progress/frames in creation.data and created paths in files. |
| `media_capture_frame_task_diagnostics` | Returns bounded sanitized diagnostics for failed YouTube frame extraction. |
| `media_capture_frame_cancel_task` | Cancels frame extraction and preserves completed frames. |
| `media_capture_screen` | Captures the complete virtual desktop or an explicit global `x`, `y`, `width`, `height` region. |
| `media_image_crop` | Writes a rectangular crop from an existing PNG, JPEG or WebP source. |
| `media_view` | Queues selected Workspace files of any type for upload and Send in the ChatGPT conversation that invoked the tool. Uses independent configured count and per-file size limits. |
| `media_view_status` | Reports phase, approximate percentage, submitted files and oversized skipped files. Polling is allowed in the initiating turn; actual Send may require finishing the response. |
| `media_view_cancel` | Cancels queued or working delivery before Send commits, including waitingToSend; leaves Composer contents untouched. |
| `media_image_inspect` | Verifies image format, dimensions and byte size without returning image bytes. |


## Visual Maps

| Tool | Behavior |
| --- | --- |
| `visual_map_create` | Starts PNG contact-sheet creation using uniform, scene-detect or hybrid frame selection and optional corner timestamps. Omit sceneDetectThreshold for uniform; sceneDetect/hybrid default to 10. |
| `visual_map_get_task` | Returns the complete workflow with frame/map counts and native result.maps in creation.data. |
| `visual_map_cancel_task` | Cancels a working visual-map task. |

## Camera

| Tool | Behavior |
| --- | --- |
| `camera_list` | Lists opaque camera handles and supported public capture modes without native device paths. |
| `camera_capture_frame` | Captures one image from a selected camera. |
| `camera_record_video` | Starts video recording with optional camera audio; duration is limited by `limits.cameraRecordVideoMaxMinutes`. |
| `camera_record_audio` | Starts audio-only recording from a camera microphone; duration is limited by `limits.cameraRecordAudioMaxMinutes`. |
| `camera_record_status` | Returns the complete artifact workflow; native recording/stopping state and metadata are in creation.data. |
| `camera_record_stop` | Requests graceful stop and finalization of a working recording. |

Built-in MCP descriptions are limited to 600 characters; detailed behavior is documented here and in feature guides. Schemas remain authoritative.

## YouTube Storyboards

| Tool | Behavior |
| --- | --- |
| `youtube_storyboard_get_info` | Discovers preview-sheet variants. When unavailable, `comment` recommends `visual_map_create` from a Workspace video. |
| `youtube_storyboard_download` | Starts download of all sheets, an inclusive time range or explicit indexes; preserves the received image format, with optional timestamps drawn into a selected corner. |
| `youtube_storyboard_get_task` | Returns the complete workflow with native progress/tile timestamps and publishedSheets in creation.data; created paths are in files. |
| `youtube_storyboard_cancel_task` | Stops queued/current transfers while retaining complete sheets. |

## YouTube research

| Tool | Behavior |
| --- | --- |
| `youtube_search` | Searches public YouTube with local pacing, caching and verification backoff. |
| `youtube_get_video` | Returns public video metadata, engagement counts, tags, description and caption-track choices. |
| `youtube_get_channel_videos` | Lists public channel videos with optional Shorts/stream filtering and continuation. |
| `youtube_get_channel_playlists` | Lists public playlists displayed by a channel. |
| `youtube_get_playlist_videos` | Lists the ordered public catalogue of one playlist. |
| `youtube_get_transcript` | Returns timestamped public captions; defaults to original language when identifiable, then English, then first available track. Set either languageCode (e.g. ru) or trackIndex explicitly; unavailable selections are errors. |
| `youtube_get_comments` | Returns bounded public top-level comment threads sorted by top or newest. |
| `youtube_get_comment_replies` | Returns a selected parent comment and bounded replies. |

## Downloads

| Tool | Behavior |
| --- | --- |
| `youtube_download_get_formats` | Takes a current yt-dlp format snapshot with numeric selectable IDs. |
| `youtube_download` | Starts complete or partial public YouTube download using explicit combined/video/audio selection. |
| `youtube_download_get_task` | Returns task phase, percentage, output files and public download metadata. |
| `youtube_download_task_diagnostics` | Returns bounded sanitized diagnostics for a failed download. |
| `youtube_download_cancel_task` | Cancels an active or queued download task. |

## Clipboard

| Tool | Behavior |
| --- | --- |
| `clipboard_status` | Reports Windows clipboard revision/type availability without reading content. |
| `clipboard_get` | Reads Unicode text or saves a validated clipboard image as a Workspace PNG. |
| `clipboard_set` | Places explicit text or a decoded Workspace image on the Windows clipboard. |

## Library and sharing

| Tool | Behavior |
| --- | --- |
| `library_store_start` | Queues any Workspace files, up to `limits.libraryStoreMaxFiles`, for attachment and submission in a dedicated background ChatGPT service tab. |
| `library_store_status` | Reports submitted files and size-rejected files (with actual size and configured maximum). It does not claim later Library availability. |
| `library_store_cancel` | Cancels a Library task only while it is still queued. |
| `online_share_start` | Explicitly starts one temporary cloudflared folder or exact-file share with optional independent image reachability verification. |
| `online_share_status` | Reports current share state and can repeat the configured external probe. |
| `online_share_stop` | Stops the active public share without deleting Workspace files. |

## Files in the current chat

`media_view` accepts `files: [{"workspacePath": "reports/notes.txt"}]` and the exact ChatGPT `tabId` returned by the current-chat widget. Direct relay execution pins that tab's live document immediately, without another widget when the current ID is known. Missing targets fail before creating a task; identify the current chat first. Navigation, closure, duplicate conversations or disconnect stop delivery without selecting another chat. Task status confirms upload and Send. Delivery always appends to existing Composer text and attachments, then sends everything together. There is no Composer policy parameter. Existing drafts, new text edits and extra attachments do not block Send and are not cleared. Inspection, file acceptance and Send share the same visible draft editor; hidden legacy textareas are ignored. Attachment wrappers and nested previews count once. Acceptance requires at least the previous visible attachment count plus the requested new files; names and native FileList identities do not participate.

Before Send and while waiting for it, ResearchTube verifies the exact destination, cancellation and the minimum visible attachment count. Text edits and added attachments remain in the Composer and are sent with the task data. Removing files below the required count, changing the conversation or cancellation still prevents Send. Removal from the Composer does not delete Workspace files.

`sendDelaySeconds` is optional and defaults to `0`. A positive value starts a pause after all eligible attachments are confirmed in Composer; it does not replace upload/readiness checks. `600` waits ten minutes. During `waitingToSend`, task status returns the configured delay, `sendNotBefore` in UTC, and dynamically calculated `remainingSeconds`; the countdown is null outside that phase. The Extension detaches CDP during the pause so other tabs and Library automation remain available. Another file-submission task cannot clear or replace the reserved Composer while Send is pending. At the deadline, the task rechecks the exact tab/conversation, prepared document and minimum visible attachment count before waiting for enabled Send. Text edits and extra attachments are sent together. Missing required cards, a changed conversation or a closed tab prevent Send and preserve the Composer. An alarm wakes a suspended worker; normal Chrome scheduling can make Send later than the requested deadline, never deliberately earlier.

Attachment verification accepts exact filenames and the observed host insertion of `(YYYYMMDD-HHMMSS)` immediately before a file extension. The original stem/extension and number of files must still match, and the user-edit guard remains active. This handles cards renamed after upload during `waitingToSend`, without accepting arbitrary renames or different attachments. Native file selections require exact names.

`media_view_cancel` accepts queued and working tasks before the Send click starts, including the pause and the wait for Send readiness. It stops subsequent automation without clearing text, removing attached files, deleting Workspace files or undoing an earlier explicit preparation. Cancellation takes effect before awaited cleanup. Once the trusted Send sequence begins, or the task is terminal, it returns `cancelled: false`.

Status polling and cancellation are allowed in the initiating assistant turn; respect `pollIntervalMs`. A positive delay permits inspecting `waitingToSend` and cancelling before `sendNotBefore`. ChatGPT may keep Send disabled while the assistant is responding: for actual submission, finish the response after any pre-Send checks rather than indefinitely waiting for completion. The automatically sent attachment message can trigger a following turn to check `media_view_status`; an optional `tabId` allows an idle-only completion message. Approximate percentages represent processing phases and are also logged by the Agent. `completed` confirms that Send was clicked, not that ChatGPT finished processing every upload.

`limits.mediaToChatMaxFiles` defaults to 20 and `limits.mediaToChatMaxFileSizeMiB` to 20 in `agent/agent-config.json`. Library has its own independent keys. Count limits accept 1–100 and file size 1–512 MiB. Exceeding the count rejects the whole request as an ordinary structured result (`isError: false`) with the configured maximum. Oversized files appear in `skippedFiles`, including actual and maximum byte sizes; eligible files are sent together. If all files are oversized, the task fails without opening a chooser. ChatGPT's own file-type and upload limits still apply.

The original Workspace files are unchanged. A restarted Extension worker marks queued and interrupted submissions as failed and does not automatically resend it. Check the chat before retrying to avoid duplicate attachments.

## Platform limits

- Clipboard tools are Windows-only.
- Screen capture uses gdigrab on Windows, X11 on Linux and AVFoundation on macOS; Linux Wayland is not supported.
- Camera support depends on FFmpeg device availability and OS permissions.
- Windows speech voices are Windows-only; Google Translate speech uses a browser tab and network availability.
- YouTube can remove captions/comments/storyboards, restrict a video, require verification or change public page formats.

## Browser Agent

Start **Study this site** from the popup to create a site copy and initial ChatGPT chat in a Chrome group, leaving the source in place. Drag ordinary sites or additional ChatGPT chats into the group. Every saved ChatGPT tab can use Site tools; page operations take the exact target `tabId` for any grouped HTTP/HTTPS tab. File outputs/continuations go to the initiating `chatTabId`. Closing a tab cancels only work involving it. Chrome supplies live membership, with no owner, session token or stored roster. See [Browser Agent](features/BROWSER_AGENT.md).

| Tool | Behavior |
| --- | --- |
| `site_open` | Open a website from an existing saved ChatGPT conversation; automatically create/reuse its group, reuse exact in-group URL matches unless `reuseExisting: false`, otherwise open an inactive tab. Returns `tabId` and an optional initial outline. Optional `tabId` navigates an existing in-group site (not a ChatGPT tab); takes priority over reuse. New tabs are limited by `maxTabsPerGroup` (default 20 including chats). |
| `site_list_tabs` | Discover all group tabs, including ChatGPT, titles, safe URLs, IDs and state; paginate large groups with offset/limit. |
| `site_close_tabs` | Close 1–20 explicitly selected ordinary site tabs in the current group. ChatGPT, protected, pinned, navigating, external and busy tabs are skipped. Returns individual outcomes and a refreshed roster. |
| `site_read` | Bounded full-depth AX/DOM content and resource references from the exact target; optional outline/subtree and pagination. |
| `site_get_children` | Expand current children with depth and pagination. |
| `site_get_node` | Inspect AX details, safe DOM geometry and resource references. |
| `site_get_text` | Read deferred subtree text with offset/limit. |
| `site_interact` | Run 1–20 ordered `steps` (click/type/key/select/scroll/hover) in one call; stop on failure/navigation, return `completedSteps` and `failedStep`. Ordinary actions observe once at the end; Enter/link/navigation defers AX refresh to the next `site_read` (`observeAgain: true`). No legacy single-action input. Other grouped ChatGPT tabs are ordinary targets. |
| `site_diagnostics_start` | Start a bounded timing capture for the initiating `chatTabId` and its site group. Resets that chat's earlier capture. |
| `site_diagnostics_report` | Return a copyable Markdown timeline of Site calls, per-step timings, gaps, browser stages and correlated Cloudflare/Extension UTC stamps. Stops the capture by default. |
| `site_get_images` | Download observed images from the target tab and optionally attach/send an ordered batch to the initiating chat; labelled screenshot fallbacks. |
| `site_get_files` | Download observed documents/audio/video from the target and optionally attach/send one batch to the initiating chat. |
| `site_files_status` | Read file task progress, saved files and confirmed submission. |
| `site_files_cancel` | Cancel file work before Send commits, preserving outputs and drafts. |
| `site_session_status` | Read current group participants and automation state using chatTabId, without a session token. |
| `site_session_stop` | Cancel group work, release automation and preserve tabs/files/drafts. |

Protected browser/extension frames are excluded; failed or hung child reads preserve the main text. Page metadata reports omittedFrameCount and imageDiscoveryIncomplete for partial coverage. BROWSER_DEBUGGER_RESTRICTED means Chrome refused root attachment before filtering; disable the conflicting extension for that site and reload.

Node/resource references are specific to their tab and document. Navigation invalidates affected references. File tools accept exactly one observed resource ID or an ordered batch from the selected tab; no arbitrary resource URL or destination-chat argument. Images and non-images cannot be mixed. Byte kinds are rechecked before saving. `addToChat:true` (default) delivers to the initiating chat; false saves only. Page/task responses include current group metadata. `groupChanges` passively reports site additions/removals on successful calls. Group discovery survives worker recreation; in-memory tasks/history do not resume. Refresh the MCP catalog after upgrading; old sessionId arguments are rejected.

Shared Composer file delivery uses `composerMediaRetryCount.value` (15) and `composerMediaRetryIntervalSeconds.value` (2) in Agent configuration: one immediate check plus up to 15 repeats at two-second intervals. These apply to `media_view`, artifact `addToChat`, Browser Agent resources, startup prompts and Library transfers. Active ChatGPT generation retains its separate bounded wait. After files are accepted, an enabled Send may be dispatched repeatedly while the required attachment count remains available and submission has not been acknowledged. Attempts alternate the owning form's `requestSubmit` and trusted CDP pointer input; without a usable form they use pointer input. A new user turn, started response, saved startup conversation or empty Composer confirms submission and ends attempts immediately. Disabled Send is never clicked. Files are supplied once, never reattached during Send retries. An unconfirmed timeout preserves the Composer and saved files. See [Composer delivery retries](features/BROWSER_AGENT.md#composer-delivery-retries).

The Extension continues scheduled extraction and delivery after the tool returns and the assistant response ends. Ending the response lets ChatGPT enable Send; it does not stop the background task. Browser resource tasks expose ordered `resourceIds` and `files` in status; singular `workspacePath`, `mimeType` and `extraction` remain available for one resource and are null for multiple resources. The batch count uses `limits.mediaToChatMaxFiles` (20 by default). If extraction/save fails partway, already saved paths remain in `files`; no partial batch is automatically sent.

Help, Study this site and Describe this video explicitly clear restored text and attachments in their own newly created ChatGPT tab before inserting the initial prompt. Existing user conversations are not cleared by these shortcuts. Later user edits still stop further submission.


Chat delivery verifies only the number of visible Composer attachments, with the shared configurable 15/2 retry defaults. File names and identities are not compared; same-count replacement is allowed. Text edits and added attachments do not stop task delivery. Cancellation, insufficient attachment count and target changes still prevent Send and preserve the remaining contents.

Optional `tabId` on asynchronous launches carries the destination ChatGPT tab returned by the current-chat widget. Task IDs keep their existing format. Completion and the configurable 20-second Composer watchdog use the same guarded Send path; see [Task chat](features/TASK_CHAT.md).

### Browser-wide read-only access

`site_list_tabs` includes `otherTabs` after the current group, organized by window/group. Read external tabs using `scope: "all"` on read/resource tools; `site_interact` is group-only. Ungrouped chats can read. Restricted browser tabs are metadata-only. Use `scope: "group"` to list just the current group. The two lists have independent pagination.

### Shared memory, database and reliability

- `memory_append` and `memory_read`: private cross-chat journal, independent of browser groups.
- `db_query`: bounded read-only SQLite query on `scheduled/database.sqlite`.
- `db_outbox_submit`: durably admit a write package with stable operationId.
- `db_outbox_status`, `db_outbox_list`, `db_outbox_ack`: inspect, reconcile and acknowledge committed packages.
- `workspace_read_text` and `workspace_write_text`: read and atomically replace UTF-8 Workspace files.
- `system_get_trace` and `system_export_trace`: bounded technical reliability diagnostics; export only on user request.

### Individual conversation plans and global skills

See [Conversation plans and shared skills](features/AGENT_PLANS.md).

- `plan_read`, `plan_status`: page pending tasks/history; inspect next task, current task and plan version.
- `plan_edit`: atomic queue edits (add, update, reorder, delete, clear, result, retry, skip).
- `plan_pause`: pause/resume the verified conversation.
- `agent_memory_read`, `agent_memory_write`, `agent_memory_history`: personal goal, checkpoint and skill references.
- `skill_list`, `skill_read`, `skill_create`, `skill_update`, `skill_history`: global versioned library, available to every chat and local Codex.

Read data and committed mutation results are JSON in the `data` field. Mutation state must be committed before claiming success. Use expected_version for optimistic concurrency and stable operation_id on every retry. Scheduler no longer uses Chrome group names.

Cloud MCP results use the complete structuredContent with a short text marker instead of an identical JSON text copy (except widget/error results). Browser observation nodes omit empty childIds/resources, zero childCount and false truncated; missing means the corresponding default. Nonempty relationships, references and true truncation are retained.

For selected read-only data tools, an identical large response within the same verified conversation may be replaced with an explicit unchanged reference. Use force_full=true to restore the full response. skill_read, agent_memory_read and plan_read accept known_version (for plan_read use the version of the same page/history selection). In site_read, mode=delta returns changed, new or previously unread nodes and removed IDs. Repeat with offset 0 while deltaPending=true; deltaReset=true invalidates the previous baseline. A full read always restores page data. Delta state is bounded and expires; for very large pages use full pagination. Media/resource rechecks are bounded by the normal observation budget.

## Documents execution

See [Documents execution tools](features/DOCUMENTS_EXECUTION.md) for `documents_run_command` and `documents_http_request`, including process cursors, local credentials and timeout limits.

# My Documents

The Local Agent resolves the Windows Documents known folder via the shell API, including a redirected Documents location. No directory selection or per-chat folder configuration. On Linux/macOS the first release uses ~/Documents. Normal files and folders under that root are accessible; absolute paths, parent traversal, symbolic links, junctions and special device names are refused. Resolved paths must remain inside Documents. Non-redirecting regular cloud-file reparse points are not rejected solely for their attributes. Hard-link counts are deliberately ignored: a hard link already created locally can expose data from outside Documents, so this interface assumes a trusted local filesystem. Atomic replacement edits the named file rather than modifying other hard-linked names. All authenticated ResearchTube chats and local Codex use the same root.

One public MCP tool, `documents`, supports:

- list/stat: list relative paths (empty path selects root); stat returns SHA-256 version for files.
- read: start_line (1-based), line_count, optional known_version. next_line indicates the next page. UTF-8 text only.
- write: mode=create (no overwrite); replace, append or patch require expected_version. A patch replaces line_count lines starting at start_line; line_count=0 inserts. Re-read after a version conflict.
- search: mode=name or content, query, path, offset, limit. Content search scans common UTF-8 text extensions with explicit limits.
- mkdir/move/copy/delete: destinations must not exist. Move/delete of files require expected_version. Only empty directories may be deleted; copy handles files.
- import/export: copy files between Documents path and existing ResearchTube media Workspace workspacePath. Use media_view to send exported files to chat; use existing download/capture tools then import. No model Base64 transfer.

Read/write replies and edits are bounded to 24 KiB, text files to 16 MiB, transfers and versioning to 256 MiB. File edits run under one local lock and publish via temporary file and atomic replacement. SHA-256 guards changes between ResearchTube clients. Independent external applications are not locked by this API; reread before resolving conflicts. Do not use the file tool as an executable runner.

Examples:

```json
{"op":"list","path":""}
{"op":"mkdir","path":"Dental"}
{"op":"write","path":"Dental/architecture.md","text":"# Architecture\n"}
{"op":"read","path":"Dental/architecture.md","start_line":1,"line_count":100}
```

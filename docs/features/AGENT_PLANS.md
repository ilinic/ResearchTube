# Retired scheduler

Plan Scheduler, automatic rollover and individual agent plan memory are removed. No queued prompts are executed. Existing database tables are retained as archival data; the shared skills library and research database are not deleted.

Use the independent repeating `timer` tool, `skill` for methods, `memory` for notes and versioned named checkpoints, and `database` for structured research data. Named memory uses `get` and `set` with expected_version and stable operation_id; create with version 0.

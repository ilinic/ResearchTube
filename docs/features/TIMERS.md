# Persistent repeating chat timers

ResearchTube exposes only one kind of timer: a persistent repeating chat wake-up. Use `timer` with `op=start` once with `duration`, optional `unit` (seconds, minutes or hours), optional `timeZone` for display, and the verified current `tabId`. The interval must be at least one second. There is no one-shot pause, absolute deadline, internet-clock option or repeat switch.

Example: `{"op":"start","duration":3,"unit":"minutes","tabId":42}`. The actual tab ID must be obtained from the current chat context, not copied from this example. Finish the assistant response after starting the timer; there is no need to poll until the next tick or create another timer at the end of each iteration.

The Extension persists the timer in its existing Chrome local task storage, not the Agent's SQLite database. It survives browser and Agent restart; one active timer per conversation prevents duplicate loops. Only the canonical saved ChatGPT address (https://chatgpt.com/c/<id>) is persisted, without query parameters, fragments or a numeric tab ID. Each maintenance tick scans all open tabs; the live ID is resolved again before delivery. A successful scan with no matching conversation permanently removes its timer record, including old timers that have not reached their next deadline. Ambiguous duplicates, pending navigation, a failed browser query, active generation, drafts and pending tasks postpone delivery without guessing or deleting a live timer. Missed intervals are coalesced rather than replayed in a burst. The next interval starts after confirmed Send. There is no maximum fire count. An uncertain send is reconciled by its unique message marker; if there is no positive evidence it is not blindly replayed.

Each wake-up contains only the timer ID and tick number: ResearchTube timer tsk_abcdefghij tick 1. Only this exact format is recognized for delivery acknowledgement.

Use `timer` with `op=status` with the existing taskId to check the deadline, fireCount and pending/uncertain delivery. Use `timer` with `op=cancel` to stop future notifications. Do not start another timer on each tick.

The legacy native one-shot timer endpoints and public arguments are removed. Legacy one-shot records in Chrome are ignored. Existing persistent timers migrate from their saved conversation IDs, discard old numeric tab IDs, and are swept with the same missing-chat rule. Unrecoverable legacy records without a valid conversation identity are removed.

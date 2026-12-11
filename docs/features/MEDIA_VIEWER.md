# Retired Workspace media viewer

The local playback widget and `media_show` have been removed. Older conversations may contain inactive local playback cards; they are not supported by the current Extension.

To make a Workspace file available to ChatGPT, use `media_view` with an ordered `files` array of objects containing `workspacePath`, or request `addToChat:true` on a supported creation tool. Check delivery using `media_view_status`. See [Artifact tasks](ARTIFACT_TASKS.md) for the shared lifecycle.

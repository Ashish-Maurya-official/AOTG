# [ARCHIVED] Legacy Background Android Accessibility Agents

> **Archive status:** Historical specification from an earlier prototype iteration.  
> `AgentForegroundService`, `AOTGAgentTask`, `AOTGAccessibilityService`, and `AgentPage` do **not** exist in the current repository or `AndroidManifest.xml`.  
> For the currently active background services and `AOTGLiveToolsTask` headless task, see [../background-agents.md](../background-agents.md).

## Original Historical Notes

The Agent screen originally submitted a task to `agentRuntime`. Android's `AgentForegroundService` started the `AOTGAgentTask` Headless JS task to drive an `observe -> think -> act` accessibility loop over the visible Android UI using the loaded local model.

- Default limits were 25 steps, 120 seconds per inference, and 10 minutes per task.
- Task history kept up to 50 local records while omitting screenshots, accessibility trees, and streamed output.
- Process termination marked unfinished runs as Interrupted with no boot receiver or automatic action replay.

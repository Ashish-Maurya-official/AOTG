# Background Services & Headless Tasks

This document describes the active background services and Headless JS task registered in the current application manifest (`android/app/src/main/AndroidManifest.xml`) and JavaScript entrypoint (`index.js`).

> **Historical note:** Earlier iterations included an experimental Android accessibility automation loop (`AgentForegroundService`, `AOTGAgentTask`, `AOTGAccessibilityService`, `AgentPage`). Those modules were removed and archived at [docs/archive/legacy-accessibility-agent.md](archive/legacy-accessibility-agent.md).

## Registered Headless JS Task

### `AOTGLiveToolsTask` (`index.js`)
- **JS Registration:** `AppRegistry.registerHeadlessTask('AOTGLiveToolsTask', ...)` in `index.js`, invoking `executeHeadlessToolCall(payload)` from `src/agentCore/toolRuntime.ts`.
- **Native Service:** `AOTGLiveToolsHeadlessService.kt` extends React Native `HeadlessJsTaskService` and runs under `<service android:name=".services.AOTGLiveToolsHeadlessService" />` in `AndroidManifest.xml`.
- **Role:** Executes requested tool calls (such as web search or local tools) while the Live Voice assistant session runs hands-free in standby or background without requiring the React Native chat UI screen to stay mounted.

## Active Android Services

| Service | Manifest / Class | Purpose |
| --- | --- | --- |
| Live Talk Foreground Service | `LiveTalkForegroundService.kt` (`microphone` / `mediaPlayback` foreground service type) | Owns wake-phrase listening, Silero VAD, audio capture/playback, notification controls (`LiveTalkNotificationHelper.kt`), and background Live Voice turns. |
| Live Tools Headless Service | `AOTGLiveToolsHeadlessService.kt` | Bridges native Live Voice standby tool requests into JS `AOTGLiveToolsTask`. |
| Quick Settings Tile Service | `LiveTalkTileService.kt` (`BIND_QUICK_SETTINGS_TILE`) | Exposes a Quick Settings tile (`Open assistant`) to launch/toggle Live Talk via `AssistantLaunchActivity`. |
| Voice Interaction & Recognition | `AOTGVoiceInteractionService.kt`, `AOTGVoiceInteractionSessionService.kt`, `AOTGRecognitionService.kt` | Integrates with Android assistant & on-device speech recognition APIs (`AssistantLaunchActivity`). |
| Model Download Service | `ModelDownloadService.kt` (`dataSync` foreground service type + `ModelDownloadActionReceiver`) | Downloads and extracts selected LLM and speech models with pause/resume/cancel notifications. |
| Saved Source Job | `SaveSourceJob.kt` (`JobService`) | Handles asynchronous persistence of saved web sources cleanly off the UI thread. |

## Validation

```sh
npx tsc --noEmit
npx jest --watchAll=false src/agentCore/__tests__/toolRuntime.test.ts __tests__/App.test.tsx
cd android && ./gradlew :app:compileDebugKotlin :app:testDebugUnitTest
```

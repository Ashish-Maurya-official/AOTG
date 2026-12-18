# Product Overview & Architecture Log

## Current Product Architecture
Bare React Native (0.87, New Architecture) mobile application supporting on-device AI chat, document RAG, Live Voice conversations, Live Vision, web tools, and optional OpenAI-compatible remote/local server routing:

- **JS/TS Entry & Navigation:** `index.js` (`AppRegistry` + `AOTGLiveToolsTask`), `App.tsx`, `src/screens/HomePage/HomePage.tsx`, `src/screens/SettingsPage/SettingsPage.tsx`.
- **State Management (`src/store/slices/`):** `llmSlice.ts`, `assistantProfilesSlice.ts` (with `state.pal` key), `personalizationSlice.ts`, `liveTalkSlice.ts`, `themeSlice.ts`.
- **AI, RAG & Tools:** `src/rag/`, `src/routing/`, `src/prompts/`, `src/agentCore/`, `src/plugins/web/`, `src/plugins/localTools/`.
- **Branding & Localization:** `.env` -> `scripts/syncBrand.js` -> `src/branding/generated/`, `src/i18n/index.ts` (`en`, `hi`, `es`, `ar`) + native Android `values-*` / iOS `*.lproj/InfoPlist.strings`.
- **Native Modules (`android/app/src/main/java/com/ashish/technologies/aotg/turbo_modules/`):**
  - `llm/` — `LLMModule.kt`, LiteRT-LM inference, local HTTP OpenAI-compatible server (`LocalOpenAiServer.kt`), model importer.
  - `rag/` — Hybrid BM25 + embedding retrieval & PDF ingestor.
  - `liveaudio/` — On-device wake phrase, Silero VAD, streaming TTS/STT, Live Talk coordinator.
  - `memory/` — Encrypted/SQLite chat memory & Android Keystore `SecureTokenStore.kt`.
  - `agenttools/`, `camerapicker/`, `document/` — Silent web renderer, camera picker Fabric view, document processor.
- **Native Services (`android/.../services/`):** `LiveTalkForegroundService.kt`, `AOTGLiveToolsHeadlessService.kt`, `LiveTalkTileService.kt`, `AOTGVoiceInteractionService.kt`, `ModelDownloadService.kt`.
- **Backend (`backend/`):** Optional FastAPI service (`server.py`, `privacy.html`) serving `/privacy`, `/api/health`, `/api/status` over MongoDB when configured.

---

## Historical Architecture Archive (Superseded)

> **Archive Note:** The section below is preserved verbatim for historical reference from an earlier accessibility-agent prototype. `AgentPage.tsx`, `src/agents/*`, `AOTGAccessibilityService.kt`, `AgentForegroundService`, and `AOTGAgentTask` are **no longer part of this repository**.

### Historical Fixes (Superseded Prototype)
1. **Hung promise after Stop** — `LLMModule.stopGeneration` emitted final completion event so awaiting promises resolve.
2. **Vision gating** — Added vision capability checks on model metadata before sending image payloads.
3. **Deployment contract** — Added `backend/.env`, `backend/requirements.txt`, and `backend/server.py` (FastAPI companion service on `0.0.0.0:8001` with `/api/health` and `/api/status`).

# Local AI Assistant Mobile App

On-device conversational AI application built with bare **React Native 0.87** (New Architecture), native Kotlin TurboModules powered by **LiteRT-LM**, local hybrid document RAG, Live Voice mode, Live Vision, optional web tools, and optional OpenAI-compatible remote/local server routing.

## Architecture Overview

- `App.tsx`, `index.js`: App entry point, Redux store hydration, `AOTGLiveToolsTask` Headless JS task registration.
- `src/screens/HomePage/`, `src/screens/SettingsPage/`: Primary chat interface, temporary chats, attachments, model selector, assistant profile switcher, and settings.
- `src/store/slices/`: Redux state (`llmSlice`, `assistantProfilesSlice`, `personalizationSlice`, `liveTalkSlice`, `themeSlice`).
- `src/rag/`, `src/routing/`, `src/prompts/`: Query routing, local hybrid chunk/BM25/vector document retrieval, and prompt builders.
- `src/plugins/web/`: Multi-provider web search and page extraction (`DuckDuckGo`, `Bing`, `Brave`, `Wikipedia`, optional user BYOK search providers).
- `src/services/`: Storage (`chatStorageService`, `personalizationService`), secure credentials via Android Keystore (`NativeChatMemoryStorage`), remote OpenAI-compatible client (`remoteServerService`), local HTTP server control (`localApiServerService`), permissions, and notifications.
- `src/branding/`: Centralized runtime brand identity generated from `.env` (`brandConfig.ts`, `generated/brand.ts`, `generated/brandAssets.ts`).
- `src/i18n/`: Typed translations (`en`, `hi`, `es`, `ar`) with placeholder interpolation and pluralization.
- `android/app/src/main/java/com/ashish/technologies/aotg/`: Native TurboModules (`llm`, `rag`, `liveaudio`, `agenttools`, `document`, `camerapicker`, `memory`) and Android services (`LiveTalkForegroundService`, `AOTGLiveToolsHeadlessService`, `LiveTalkTileService`, `AOTGVoiceInteractionService`, `ModelDownloadService`, `SaveSourceJob`).
- `backend/`: Optional FastAPI companion service (`server.py`, `privacy.html`) serving `/privacy`, `/api/health`, and `/api/status` when `PUBLIC_API_ORIGIN` is configured.

## Setup

### Prerequisites
- Node.js >= 22.11.0 and npm
- Android SDK + NDK + JDK 17 (for Android native builds)
- Xcode + CocoaPods + Ruby Bundler (for iOS builds)
- Python 3.11+ (optional, for `backend/`)

### Configure Environment & Install
1. Copy the brand environment contract:
   ```sh
   cp .env.example .env
   ```
2. Install JS dependencies (also runs `scripts/syncBrand.js` via `postinstall`):
   ```sh
   npm install
   ```
3. For iOS:
   ```sh
   cd ios && bundle install && bundle exec pod install && cd ..
   ```

## Centralized Brand Switching

All display names, Android launcher/adaptive icons, iOS launch/app icon assets, and public privacy metadata are generated from a single source of truth in `.env` (or CI environment variables, which override `.env`):

| Variable | Description | Example |
| --- | --- | --- |
| `BRAND_NAME` | Public display name in UI, notifications, launchers, and privacy policy | `AOTG` |
| `BRAND_LOGO` | Square RGBA PNG logo (`>= 512x512`, `1024x1024` recommended) | `assets/branding/aotg_logo_1024.png` |
| `BRAND_ICON_MASK` | Optional adaptive foreground/monochrome PNG mask (`<stem>_mask.png` auto-detected if omitted) | `assets/branding/aotg_logo_1024_mask.png` |
| `PUBLIC_API_ORIGIN` | Optional `https://` origin hosting `/privacy` | `""` |
| `PRIVACY_CONTACT_EMAIL` | Optional support/privacy contact email shown in About & policy | `""` |

Regenerate or verify brand assets:
```sh
npm run prepare:brand
npm run check:brand
```

> **Note:** Changing `BRAND_NAME` updates public display strings and artwork only. Stable technical contracts—Android `applicationId` (`com.ashish.technologies.aotg`), deep-link scheme (`aotg://`), `@aotg/*` storage keys, legacy backup import formats, notification channel IDs, and TurboModule names—remain constant so app upgrades preserve existing chats, models, settings, and tokens. Confirm the intended release iOS `PRODUCT_BUNDLE_IDENTIFIER` separately before App Store distribution (`ios/AOTG.xcodeproj/project.pbxproj`).

## Privacy Modes & Security

- **On-device chat (default):** Chats use a local LiteRT-LM model loaded on your device. No prompts or attachments leave the device.
- **Temporary chat:** Kept in memory only for the active session and excluded from chat backups and persistent SQLite history.
- **Web tools (optional):** Disabled by default per query/toggle; when enabled, search queries and visited URLs are requested from the selected public search engine or configured BYOK provider. BYOK API keys are stored in Android Keystore via `NativeChatMemoryStorage`, not plaintext AsyncStorage.
- **Model servers (optional):** Saving or testing an OpenAI-compatible server URL (`Test and save`) does not route chat there until the user explicitly chooses `Use server` and confirms data transfer to that host.
- **Local API server (optional):** Binds to loopback `127.0.0.1` by default (optional LAN `0.0.0.0` toggle) over local HTTP with a Keystore-backed bearer token (`aotg_*`).

## Background Services & Tasks

See [docs/background-agents.md](docs/background-agents.md) for current details on Android foreground/background services (`LiveTalkForegroundService`, `AOTGLiveToolsHeadlessService`, `AOTGLiveToolsTask`, `ModelDownloadService`, `SaveSourceJob`) and [docs/archive/legacy-accessibility-agent.md](docs/archive/legacy-accessibility-agent.md) for archived documentation of the retired accessibility automation design.

## Automated Validation

```sh
# Regenerate brand artifacts & run TypeScript check
npm run typecheck

# Verify generated brand assets are up-to-date
npm run check:brand

# Check display brand literals, i18n keys/placeholders, secrets, and asset freshness
npm run check:guardrails

# Release guardrail check (requires production URLs and non-example iOS bundle ID)
node scripts/checkGuardrails.js --release

# Lint TypeScript & TSX sources
npm run lint

# Run Jest unit & component test suites
npx jest --watchAll=false

# Run Android native unit tests and build arm64 debug APK
cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug -PreactNativeArchitectures=arm64-v8a
```

Companion backend validation:
```sh
cd backend
pytest
```

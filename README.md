# AOTG

<img src="assets/branding/aotg_logo_128.png" width="96" alt="AOTG logo" />

On-device conversational AI application built with bare **React Native 0.87** (New Architecture), native Kotlin TurboModules powered by **LiteRT-LM**, local hybrid document RAG, Live Voice mode, Live Vision, optional web tools, and optional OpenAI-compatible remote/local server routing.

## Features

- Download or import compatible LiteRT-LM models and chat without a cloud model server.
- Use local document extraction and retrieval, camera attachments and compatible multimodal models.
- Use Live Voice, wake-phrase listening and optional neural voice packs.
- Enable web tools or a compatible remote model server when desired.
- Manage model downloads, saved conversations, temporary chats, personalization and assistant profiles.

## Device and model requirements

Android 8.0 (API 26) is the application minimum. The current build targets API 36 and compiles against API 37. Actual inference support depends on the device's CPU architecture, available RAM, storage and accelerator drivers. Start with a small text model, such as Gemma 4 E2B, and a short context. A model's download size is not its peak memory requirement. Vision, audio and tools depend on the selected model and its exported format; image understanding does not imply image generation.

Models use the `.litertlm` format. The model picker includes the built-in catalog and custom import; compatible files and their licenses are maintained by their respective publishers. No model is guaranteed to work on every supported Android device. The Android app is the primary inference target; iOS native feature parity is not claimed.

For prebuilt packages, check the [GitHub releases page](https://github.com/Ashish-Maurya-official/AOTG/releases) when a release is available. Verify its checksum and distinguish development APKs from production-signed builds.

## Architecture Overview

- `App.tsx`, `index.js`: App entry point, Redux store hydration, `AOTGLiveToolsTask` Headless JS task registration.
- `src/screens/HomePage/`, `src/screens/SettingsPage/`: Primary chat interface, temporary chats, attachments, model selector, assistant profile switcher, and settings.
- `src/store/slices/`: Redux state (`llmSlice`, `assistantProfilesSlice`, `personalizationSlice`, `liveTalkSlice`, `themeSlice`).
- `src/rag/`, `src/routing/`, `src/prompts/`: Query routing, local hybrid chunk/BM25/vector document retrieval, and prompt builders.
- `src/plugins/web/`: Multi-provider web search and page extraction (`DuckDuckGo`, `Bing`, `Brave`, `Wikipedia`, optional user BYOK search providers).
- `src/services/`: Storage (`chatStorageService`, `personalizationService`), secure credentials via Android Keystore (`NativeChatMemoryStorage`), remote OpenAI-compatible client (`remoteServerService`), local HTTP server control (`localApiServerService`), permissions, and notifications.
- `src/branding/`: Centralized runtime brand identity generated from `.env` (`brandConfig.ts`, `generated/brand.ts`).
- `src/i18n/`: Typed translations (`en`, `hi`, `es`, `ar`) with placeholder interpolation and pluralization.
- `android/app/src/main/java/com/ashish/technologies/aotg/`: Native TurboModules (`llm`, `rag`, `liveaudio`, `agenttools`, `document`, `camerapicker`, `memory`) and Android services (`LiveTalkForegroundService`, `AOTGLiveToolsHeadlessService`, `LiveTalkTileService`, `AOTGVoiceInteractionService`, `ModelDownloadService`, `SaveSourceJob`).
- `backend/`: Optional FastAPI companion service (`server.py`, `privacy.html`) serving `/api/privacy`, `/api/health`, `/api/status` and `/api/reports` when `PUBLIC_API_ORIGIN` is configured.

## Setup

### Prerequisites
- Node.js >= 22.11.0 and npm
- Android SDK platform 37, Build Tools 37.0.0, NDK 27.1.12297006, CMake and JDK 17 (Android native builds)
- Xcode + CocoaPods + Ruby Bundler (for iOS builds)
- Python 3.11+ (optional, for `backend/`)

### Quick start (Android)

The default environment works for local development without a backend or personal API credentials.

1. Copy the brand environment contract:
   ```sh
   cp .env.example .env
   ```
2. Install JS dependencies (also runs `scripts/syncBrand.js` via `postinstall`):
   ```sh
   npm ci
   ```
3. Set up Android Studio SDK packages and connect an Android device or start an emulator. Create a local `android/local.properties` if needed to point to your SDK.
4. Start Metro in one terminal and install the debug app in another:
   ```sh
   npm start
   npm run android
   ```
5. Open Models, download a compatible model or import your own `.litertlm` file, then start a chat. Model downloads need internet access and sufficient storage. On-device chat can run offline after the model is available.

### iOS development

Run the dependency and brand setup first, then:
   ```sh
   cd ios && bundle install && bundle exec pod install && cd ..
   ```

### Optional companion backend

The backend is not needed for local inference. For a local development deployment, start a local MongoDB instance, then:

```sh
cd backend
cp .env.example .env
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

Check `http://localhost:8001/api/health` and `http://localhost:8001/api/privacy`. For public distribution, deploy a real HTTPS origin and privacy contact and configure the app's root `.env`; do not use local defaults for production.

## Centralized Brand Switching

All display names, Android launcher/adaptive icons, iOS launch/app icon assets, and public privacy metadata are generated from a single source of truth in `.env` (or CI environment variables, which override `.env`):

| Variable | Description | Example |
| --- | --- | --- |
| `BRAND_NAME` | Public display name in UI, notifications, launchers, and privacy policy | `AOTG` |
| `BRAND_LOGO` | Square RGBA PNG logo (`>= 512x512`, `1024x1024` recommended) | `assets/branding/aotg_logo_1024.png` |
| `BRAND_ICON_MASK` | Optional adaptive foreground/monochrome PNG mask (`<stem>_mask.png` auto-detected if omitted) | `assets/branding/aotg_logo_1024_mask.png` |
| `PUBLIC_API_ORIGIN` | Optional `https://` origin hosting `/api/privacy` | `""` |
| `PRIVACY_CONTACT_EMAIL` | Optional support/privacy contact email shown in About & policy | `""` |

Regenerate or verify brand assets:
```sh
npm run prepare:brand
npm run check:brand
```

> **Note:** Changing `BRAND_NAME` updates public display strings and artwork only. Stable technical contracts—Android `applicationId` (`com.ashish.technologies.aotg`), deep-link scheme (`aotg://`), `@aotg/*` storage keys, legacy backup import formats, notification channel IDs, and TurboModule names—remain constant so app upgrades preserve existing chats, models, settings, and tokens. Confirm the intended release iOS `PRODUCT_BUNDLE_IDENTIFIER` separately before App Store distribution (`ios/AOTG.xcodeproj/project.pbxproj`).

## Privacy Modes & Security

- **On-device chat (default):** Local inference processes prompts and attachments on the device. Optional online features, remote providers and exports have separate data handling.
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
npm test -- --watchAll=false --runInBand

# Run Android native unit tests and build arm64 debug APK
cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug -PreactNativeArchitectures=arm64-v8a
```

Companion backend integration validation (with the local server and an isolated test database running):
```sh
cd backend
pip install -r requirements.txt pytest requests
pytest
```

## Releases, contributing and license

- [Release process](docs/releasing.md): validation, signing, versioning and checksum guidance.
- [Contributing](CONTRIBUTING.md): code conventions and PR checks.
- [Security policy](SECURITY.md): responsible vulnerability reporting.
- [Changelog](CHANGELOG.md): release history.
- [License](LICENSE): Apache License 2.0 for original project code; [third-party components and models](THIRD_PARTY_NOTICES.md) retain their respective terms.

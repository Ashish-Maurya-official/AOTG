# Contributing to AOTG

Contributions improving local inference, accessibility, reliability, translations, documentation and privacy are welcome.

## Development

1. Fork the repository and create a focused branch from main.
2. Follow the [setup guide](README.md#quick-start-android). Use a development build and synthetic test data, never production secrets.
3. Read [AGENTS.md](AGENTS.md) for the project's engineering conventions.
4. Add or update tests for behavior changes, including error paths and supported devices.
5. Run these checks before opening a pull request:

```sh
npm ci
npm run typecheck
npm run lint -- --quiet
npm run check:guardrails
npm test -- --watchAll=false --runInBand
cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug -PreactNativeArchitectures=arm64-v8a
```

Keep changes focused. Describe the problem, implementation, test results and device or backend limitations in the PR. For UI changes, provide screenshots or recordings using synthetic content. Never include private conversations, API keys, signing files or models with uncertain redistribution rights.

## Architecture and compatibility

- Keep routing, storage, UI and native inference responsibilities separate.
- Preserve storage keys, deep links, application IDs and native bridge contracts unless a migration is included.
- Respect offline defaults, user consent and platform permission boundaries.
- Don't remove ABI support just to make a build pass. Document device-specific limitations.
- Keep translation keys and placeholders in sync.
- Edit source branding configuration, not generated artwork.
- Record new dependencies and models, upstream sources, licenses and redistribution requirements in [third-party notices](THIRD_PARTY_NOTICES.md).

Only submit material you have the right to contribute under the project license. Preserve upstream notices. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

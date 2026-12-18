# Release process

Do not tag, publish or submit a release until the maintainer has approved the exact commit and the checks below pass. A CI build is not Play Store approval.

## Prepare

1. Verify the source and license scope, review third-party and model notices and enable private vulnerability reporting.
2. Run `npm ci`, `npm run typecheck`, `npm run lint -- --quiet`, `npm run check:guardrails` and the Jest suite.
3. Configure a real HTTPS `PUBLIC_API_ORIGIN` and `PRIVACY_CONTACT_EMAIL`. Regenerate branding and run `node scripts/checkGuardrails.js --release`. The guardrail also checks iOS bundle identifiers; resolve or explicitly track the iOS item before distributing iOS.
4. Check the Play Store content, permissions, privacy policy, AI reporting, data safety and testing requirements. Review dependency and secret scans; triage findings before shipping.
5. Set the release version in Android's `versionCode` and `versionName`, update the changelog and align the release tag. Increment versionCode for every Play upload.

## Build

```sh
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug -PreactNativeArchitectures=arm64-v8a
```

CI publishes a development-signed arm64 debug APK artifact with a checksum for review only. It is not suitable for Google Play and does not represent all supported ABIs.

For a distribution build, supply the following upload/signing settings through private environment variables or user-level Gradle properties:

- `AOTG_UPLOAD_STORE_FILE`
- `AOTG_UPLOAD_KEY_ALIAS`
- `AOTG_UPLOAD_STORE_PASSWORD`
- `AOTG_UPLOAD_KEY_PASSWORD`

Never commit the signing file or its passwords. Use the release key appropriate for the intended distribution channel. Run:

```sh
./gradlew :app:bundleRelease :app:assembleRelease
```

Verify the final AAB and APK signatures, merged manifest, all shipped ABIs and ELF/ZIP 16 KB alignment. Test installation, inference, model imports, voice, attachment handling, remote consent, report submission and updates on representative physical devices. Record download size and performance from the actual release artifact.

Google Play App Signing can use a different signing certificate from a directly distributed APK. Document this before asking users to switch channels; do not recommend uninstalling without explaining local data loss.

## Publish

After explicit approval, publish a GitHub release using the reviewed version tag, changelog, production APK and complete third-party notices. Generate a SHA-256 file alongside the APK:

```sh
shasum -a 256 app-release.apk > app-release.apk.sha256
shasum -a 256 -c app-release.apk.sha256
```

On Linux use `sha256sum` in place of `shasum -a 256`. Check the published download and checksum before announcing it. Review the Play Console pre-launch report and closed testing requirements separately. Never auto-publish a debug APK as a production release.

# Security policy

Security fixes are prioritized for the latest maintained release and main development branch. Older development APKs are not supported.

## Report privately

Use GitHub's [private vulnerability reporting form](https://github.com/Ashish-Maurya-official/AOTG/security/advisories/new) if available. If private reporting is not enabled, request a private contact through a public issue without disclosing vulnerability details. Enable private vulnerability reporting before public release.

Include the affected version or commit, device and OS, a minimal reproduction using synthetic data, expected versus observed behavior, potential impact and suggested mitigation. Do not include real chat history, tokens, user data or production credentials.

The maintainer will investigate reports, coordinate remediation and publish appropriate release notes or advisories. Please allow time for remediation before public disclosure.

## Security boundaries

The default model runs locally. Optional web, remote model server and external speech features transfer data to selected providers. Use HTTPS for remote endpoints; local HTTP hosting is not encrypted. Do not expose the development HTTP server to the internet. Treat imported models, documents, webpages and generated responses as untrusted inputs.

See [privacy and security](README.md#privacy-modes--security) and [third-party notices](THIRD_PARTY_NOTICES.md).

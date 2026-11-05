# Security policy

Talos Labs is in development. Security fixes target the current `main` branch and the latest release, when one is available. Older releases have no separate maintenance commitment.

## Report a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/C00kieMonsta/talos-labs/security/advisories/new). Do not open a public issue or pull request with exploit details, credentials, or private user data.

If the private reporting form is unavailable, contact [the maintainer](https://github.com/C00kieMonsta) through the contact details on their profile. You can open a public issue asking for a private contact channel, without describing the vulnerability.

Include:

- The affected version or commit, macOS version, and relevant configuration.
- Expected and observed behavior, impact, and the security boundary involved.
- Reproduction steps using synthetic data and a minimal proof of concept.
- Whether the issue requires user interaction, local access, or a connected AI provider.

Maintainers will coordinate investigation, a fix, and disclosure with the reporter. There is no guaranteed response time or paid bounty program. If you publish later, allow time for a fix and coordinate the date in the private report.

## Scope and safe testing

Relevant boundaries include native command permissions, fix confirmation, path validation, credential handling, password review, local storage, browser companion pairing, and data sent to AI providers. [The security model](docs/design/SECURITY-DETAILS.md) documents these boundaries and known limitations.

Use your own machine or a disposable test environment and synthetic accounts. Do not access another person's data, disrupt hosted services, upload live malware, or test against third-party providers without their permission. Redact secrets from logs and screenshots before sharing them.

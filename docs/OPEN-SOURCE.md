# Open-source launch

This repository is prepared for Apache-2.0 contributions. Publication is a separate owner action. Do not change visibility until the intended files and Git history have been reviewed.

## Prepared in the repository

- Apache-2.0 in `LICENSE.md`, attribution in `NOTICE`, and licence metadata in the Node and Rust packages.
- The licence and notice are included in packaged apps. Third-party notices retain their original terms.
- A short README, contributor setup, code of conduct, security policy, issue forms, pull request template, and default code owner.
- Pull-request and main-branch CI for TypeScript, web builds, Rust tests, Clippy, provider kill switches, and secret scanning.
- Monthly dependency update proposals for pnpm, Cargo, and GitHub Actions.
- Ignore rules for local keys, certificates, build outputs, and model weights.

The retirement of the former commercial draft is recorded in [the archive](archive/COMMERCIAL-TERMS-DRAFT.md). They do not govern the open-source repository. The official app's feature-key system remains documented in [LICENSING.md](LICENSING.md).

## Review before publication

1. Review the full Git diff and run `pnpm check`, the native checks in [CONTRIBUTING.md](../CONTRIBUTING.md), and the secret scan below. Only the maintainer commits and pushes changes.
2. Review all branches, tags, historical commits, attachments, and release assets that will become public. A current-tree scan does not inspect every historical binary or document. Review historical business and deployment notes as well as code. Current documentation was cleaned for publication, but earlier versions remain in Git history.
3. Confirm rights to publish contributed or imported code, branding, screenshots, and other assets. Keep the licences for vendored `tray-icon` and downloaded `llama.cpp`. Review the benchmark attribution and naming questions in [DISTRIBUTION.md](DISTRIBUTION.md#benchmark-attribution-and-naming) before making certification or commercial benchmark claims. An Apache licence does not relicense third-party material.
4. If a real credential is found, revoke or rotate it before publication. Deleting it from the latest files does not remove it from Git history. Any history rewrite needs a separate owner decision.

Secret scan with Gitleaks 8.30.1, from the repository root:

```sh
gitleaks git --redact --no-banner --log-opts=--all .
```

The configuration extends Gitleaks' default rules. It exempts the exact Chrome extension public key. `.gitleaksignore` records reviewed historical SSH parser and synthetic-fixture findings by commit, file, rule, and line. Source annotations identify current header-only fixtures. Do not add broad directory exemptions or suppress an unexplained finding.

## GitHub settings

The repository was private and both existing workflows were disabled when preparation began on 2026-11-05. Files cannot enable disabled workflows or configure server-side protections.

After the maintainer has reviewed, committed, and pushed the changes:

1. Enable the `ci` workflow under Actions and run it manually. It needs no repository secrets. Keep the signed-release workflow manual. Do not expose Apple signing or production credentials to pull-request workflows.
2. Enable Issues and add the repository description and relevant topics. Create small, scoped issues for first contributions. Add `good first issue` only when the task has enough context for a newcomer.
3. Protect `main` with a branch ruleset. Require pull requests, resolved review conversations, and successful checks: `TypeScript and web`, `Rust tests and Clippy`, both `Provider switch` jobs, and `Secret scan`. Require code-owner review when another maintainer can provide independent review. Block force pushes and branch deletion.
4. Review Actions settings. Use read-only default token permissions, require approval for outside contributors as appropriate, and do not allow pull-request jobs access to release secrets.
5. Change visibility to public only after the publication review. Enable [private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository) immediately and verify the [report form](https://github.com/C00kieMonsta/talos-labs/security/advisories/new) from a non-maintainer account. Until then, `SECURITY.md` provides a fallback contact path.
6. Enable Dependabot alerts and security updates, secret scanning, and push protection where available. The checked-in Dependabot file configures version-update proposals; repository settings control the other features.
7. Verify a fresh fork can install with the frozen lockfile, run the demo, and open a pull request that receives CI results. Check the README, licence detection, issue forms, code-owner review request, and links as an outside contributor.

GitHub's [secure workflow guidance](https://docs.github.com/en/actions/reference/security/secure-use) explains least-privilege tokens and the risks of running untrusted pull-request code with secrets.

## Verified repository settings

On 2026-11-05, the repository was public with Issues enabled. Contributor CI and private vulnerability reporting were enabled. Dependabot alerts and security updates were enabled. GitHub secret scanning and push protection were already enabled. The signed-release workflow remains separate and manually controlled.

A [hosted CI run](https://github.com/C00kieMonsta/talos-labs/actions/runs/42048989177) was started against commit `53317e1`. See that run for the hosted result; local validation is recorded in [QA-REPORT.md](QA-REPORT.md).

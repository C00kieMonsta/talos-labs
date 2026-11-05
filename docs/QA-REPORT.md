# Validation status

Recorded on 2026-11-05 during open-source preparation. Results describe the local working tree and are not a signed-release certification.

## Automated checks

| Check | Result |
| --- | --- |
| Frozen pnpm install | Passed |
| TypeScript checks | Core, desktop, and browser QA passed |
| Core tests | 1,276 passed across 103 files |
| Desktop tests | 2,510 passed across 196 files |
| Web build | Passed; Vite reports a large-chunk advisory |
| Version consistency | Passed for version 0.1.0 |
| Rust default tests | 908 passed; 19 opt-in tests ignored |
| Rust Clippy | Passed |
| Native helpers | Swift and local inference helper builds passed |
| GitHub workflow syntax | Passed with actionlint |
| Documentation | File links and heading anchors passed across 73 Markdown files |
| Dependency notices | Regenerated; the existing SHA-1 dependency is now included |
| Secret scanning | Working tree and Git history passed after review of known false positives |

Gitleaks exceptions are limited to the exact public Chrome extension key, historical parser/fixture findings, and annotated header-only fixtures. The scan is a safeguard, not proof that every historical document or binary is suitable for publication.

## Scope

These checks use synthetic data and temporary files where supported. Ignored tests were not run. No live account, real password rotation, user setting change, signed release, notarisation, or public deployment was part of this validation.

Contributor CI is enabled on GitHub. A [hosted run](https://github.com/C00kieMonsta/talos-labs/actions/runs/42048989177) was started against commit `53317e1`. Remaining uncommitted documentation edits are not part of that run. See [OPEN-SOURCE.md](OPEN-SOURCE.md).

## Reproduce

Use [TESTING.md](TESTING.md) for commands and the boundary between fixture, native, and live checks. Use [the browser QA reference](../apps/desktop/qa/README.md) for feature-specific UI checks.

Earlier feature checks and their limitations are retained in [the validation archive](archive/QA-HISTORY.md). Historical counts and machine-specific observations do not describe the current build.

The documentation checker was also verified against a missing file and a missing heading. A synthetic token confirmed that secret scanning still rejects credentials in the browser-companion directory.

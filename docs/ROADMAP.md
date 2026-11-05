# Roadmap

This page describes direction, not a release schedule. Use [GitHub issues](https://github.com/C00kieMonsta/talos-labs/issues) for scoped work, implementation discussion, and current ownership.

## Contribution priorities

- Improve setup documentation and fresh-clone verification.
- Fix reproducible accessibility, keyboard, and layout defects.
- Expand synthetic regression coverage for unavailable, cancelled, stale, and partial results.
- Improve collector and parser coverage without widening permissions.
- Keep dependency notices, provider contracts, and CI checks current.

Small, well-scoped fixes can be submitted directly. Discuss new services, dependencies, permissions, platforms, or security boundaries before implementation.

## Release readiness

Public macOS releases need signed-package verification on real hardware. Priority checks include permission changes, confirmed actions, menu-bar behavior, both native helpers, and provider recovery. Browser fixtures and local ad hoc builds do not replace these checks.

See [the release process](RELEASE.md) and [validation status](QA-REPORT.md).

## Longer-term work

| Area | Direction and constraints |
| --- | --- |
| Local AI | Improve model evaluation, resource use, and failure handling; keep detection independent of a model |
| Native protection | Evaluate stronger containment with explicit consent and verified outcomes; host isolation and execution blocking are not implemented |
| Evidence and history | Keep provenance, age, unavailable states, and retention clear |
| Integrations | Expand only through bounded task contracts and explicit data-sharing controls |
| Other platforms | Windows and Linux native support require separate collectors, rules, and verification; neither is currently supported |

Detailed proposals are in the [design index](design/README.md). Historical implementation plans are retained in the [archive](archive/README.md). Their dates and task references are not current commitments.

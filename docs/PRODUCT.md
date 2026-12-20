# Product reference

Talos Labs is a desktop security assistant for macOS 26 and later. It combines deterministic checks, local evidence, optional AI explanations, and actions the user reviews before execution.

## Capabilities

| Area | Behavior |
| --- | --- |
| Security settings | Checks supported macOS settings, explains findings, and guides remediation |
| Native fixes | Uses fixed implementations with preview, confirmation, and recheck |
| Watch | Runs scheduled native probes and records changes while the app is running |
| File checks | Uses a separate ClamAV installation for selected files and opt-in Downloads monitoring |
| File response | Offers reviewed move, restore, and supported same-account process actions |
| Software advisories | Matches supported local software against bounded advisory sources |
| Threat research | Uses an optional provider task to research selected product names |
| History | Shows retained local checks, changes, and response outcomes |
| Storage | Reviews cleanup candidates and protects excluded data |
| Passwords | Compares selected CSV exports and supports reviewed account-change workflows |

## Explanations and privacy

Detection and scoring do not require AI. Explanations can use Apple Intelligence, an experimental downloaded local model, your own OpenAI-compatible model server on this Mac or the local network, or a connected remote provider. Availability depends on the selected provider and local configuration. [Your own model](LOCAL-MODELS.md) describes the server connection.

Remote tasks receive only their permitted projection. Email review has a separate choice before an excerpt is sent. Password values, local recall, and scanner file contents are excluded from general model context. See [the security model](SECURITY-MODEL.md) for details and transport exceptions.

There is no Talos account required for local checks. Optional integrations and the official app's purchase flow use their own services and terms.

## Actions and limits

The app does not accept arbitrary model-generated system commands or request an administrator password. Where a setting needs administrator access, it opens System Settings or gives instructions.

An unavailable check remains unavailable. Historical evidence remains dated. A software version match or AI research result does not prove compromise. File scanning is not verified host isolation or execution blocking.

Local model options are experimental. Model downloads require confirmation and are stored outside the app bundle. They do not replace deterministic detection.

Native support is macOS-only. The TypeScript core, browser demo, and their tests can run on other platforms. Signing affects macOS permissions and some system sources; see [SIGNING.md](SIGNING.md).

## Source and official distribution

The source is licensed under [Apache-2.0](../LICENSE.md). The official app retains commercial feature keys. Those keys are an application feature, not a restriction on source use, modification, or redistribution.

Contributors can exercise both tiers through synthetic fixtures without purchasing a key. [LICENSING.md](LICENSING.md) documents the official key format. Commercial prices and purchase terms belong to the distribution's current checkout and terms.

## Further reading

- [Rule reference](RULES.md)
- [Storage](STORAGE.md)
- [Password design](design/DESIGN-PASSWORDS.md)
- [Local protection design](design/DESIGN-LOCAL-PROTECTION.md)
- [Validation status](QA-REPORT.md)
- [Roadmap](ROADMAP.md)

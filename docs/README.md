# Documentation

Start with the [project overview](../readme.md) and [contribution guide](../CONTRIBUTING.md).

## Current guides

| Guide | Use it for |
| --- | --- |
| [Development](DEVELOPMENT.md) | Install dependencies, run the app, and use the browser demo |
| [Architecture](ARCHITECTURE.md) | Understand the core, UI, native services, and data flow |
| [Extending the app](EXTENDING.md) | Add a rule, fix, collector, or shared contract |
| [Security model](SECURITY-MODEL.md) | Review trust boundaries, permissions, and data handling |
| [Your own model](LOCAL-MODELS.md) | Connect Ollama, LM Studio, llama.cpp, vLLM, Jan or another local server |
| [Testing](TESTING.md) | Choose checks and distinguish fixture tests from live tests |
| [Validation status](QA-REPORT.md) | See the latest recorded checks and their limits |
| [Product reference](PRODUCT.md) | Read detailed feature behavior and platform limits |
| [User interface](UI.md) | Find navigation, accessibility, and interaction conventions |
| [Storage](STORAGE.md) | Understand cleanup, protected data, and native storage actions |
| [Rules](RULES.md) | Look up check identifiers, conditions, and remediation |
| [Benchmark references](CIS-MAP.md) | Trace rule references to the upstream benchmark map |
| [Roadmap](ROADMAP.md) | Find development priorities and deferred capabilities |

The [Malwarebytes comparison and Rune assessment](notes/malwarebytes-and-rune.md) records the local artifact investigation, applied scan-report changes and UI framework decision.

## Maintainer guides

| Guide | Use it for |
| --- | --- |
| [Open-source launch](OPEN-SOURCE.md) | Review publication and configure GitHub protections |
| [Release](RELEASE.md) | Prepare and verify a release |
| [Signing](SIGNING.md) | Build, sign, and notarise macOS packages |
| [Distribution](DISTRIBUTION.md) | Review source, binary, branding, and provider terms |
| [Feature keys](LICENSING.md) | Understand the official app's commercial key format |
| [Signing-key backup](KEY-BACKUP.md) | Back up and verify the feature-key signing key |

The [design references](design/README.md) contain detailed feature contracts and proposals. Superseded designs and dated validation records remain in Git history. They do not replace the current guides. When a reference conflicts with current behavior, check the implementation and its tests before making a change.

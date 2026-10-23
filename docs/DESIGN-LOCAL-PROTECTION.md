# Malware detection containment and local AI

Status: proposed architecture, 2026-10-23. The owner wants malware detection, fast isolation and a compact model inside Talos. The current app provides posture checks and change monitoring. A file scanner, an embedded model and verified host isolation remain to be built.

Keep the Home V2 panel beside the chat and the Mineral controls. Detection and containment run in native code. The model explains evidence and suggests actions from the fixed catalogue. Protection must work with no model, no internet and no open main window.

## Current gaps

| Area | Current implementation | Required change |
|---|---|---|
| Installed app | The running `/Applications/Talos Labs.app` differs from the latest existing release bundle. Its deep, strict signature check fails because its resource seal is missing. | Use a fresh bundled build. Recheck Full Disk Access and live behaviour against that exact binary. |
| Design verification | `V1-VERIFICATION.md` separates browser fixtures from open native checks. Several ledger rows still say built without a live provider or Mac pass. | Reproduce each reported discrepancy against the current bundled app. Track expected behaviour, observed behaviour and native evidence. A screenshot count alone cannot close a functional issue. |
| Malware checks | `collect/macos/malware_protection.rs` checks XProtect presence and version. The watch adds protection settings and change signals. | Scan file bytes with maintained detection rules. Separate a posture finding, a suspicious change and a malware match. |
| Detection latency | `watch/settings.rs` offers 15, 60 and 240 minute sweeps. | Add event collection and a bounded scan queue. Keep periodic reconciliation for missed events. |
| First scan | Change monitoring learns a baseline. | Scan existing files in the supported locations too. A pre-existing infection must not become trusted because it predates the baseline. |
| Containment | User-agent stop and move-aside actions affect a launch plist. The executable remains in place. Network steps open Settings. | Verify process, persistence, file and network outcomes separately. Moving a plist does not establish malware removal. |
| Local AI | Apple Intelligence uses the Swift helper. Ollama is a Developer-mode HTTP adapter. | Add a model runtime managed by Rust and a consumer setup flow. Ollama is not embedded in the app. |
| Background AI | Rust's `ModelProvider` accepts Apple, ChatGPT and Claude plan. | Add the embedded local provider to the native watch. The webview adapter cannot serve a closed-window background loop. |

## Corrections in the current build

The disconnect guide opens Network on both wired and Wi-Fi Macs. It names other network links too. Declining incoming filtering no longer hides the disconnection step. Recovery does not ask the person to switch off incoming filtering and says the cause must be addressed first.

The playbook now attributes incoming filtering to Apple's firewall guide. It states that this does not stop outgoing traffic. The evidence-preservation advice includes the shutdown exception for an active attack that cannot be disconnected. These distinctions follow [Apple's firewall guide](https://support.apple.com/guide/mac-help/block-connections-to-your-mac-with-a-firewall-mh34041/mac) and [CISA's response checklist](https://www.cisa.gov/stopransomware/ransomware-guide).

Ollama readiness now checks the server's installed-model list with a three-second timeout. A missing server or model reports unavailable. Developer mode does not bypass that result. Requests refuse HTTP redirects. This check does not load weights or prove that inference will succeed. The endpoint follows [Ollama's model-list API](https://docs.ollama.com/api/tags).

## Detection design

Start with an on-demand scan and event-triggered scans of Downloads, installed applications and persistence targets that Talos can read. Ask for additional scope through the normal macOS permission flow. File contents stay in the scanner process. The existing rule engine continues to evaluate posture.

Use local hashes and curated macOS signatures. [YARA-X](https://virustotal.github.io/yara-x/docs/intro/getting-started/) provides a pattern engine and a Rust API. Its effectiveness depends on the rules Talos maintains. Evaluate a maintained antivirus engine such as [ClamAV](https://docs.clamav.net/manual/Usage/Scanning.html) for broader file and archive coverage. Measure its memory alongside the model. Neither a YARA engine nor a ClamAV integration supplies a complete endpoint protection product by itself.

Run the scanner in a restricted process with file, archive, time and memory limits. Pass open files from validated native inventory. Recheck file identity and content before an action. Handle symlinks, hardlinks, path replacement and files modified during a scan. A skipped, encrypted, unreadable or oversized file remains unscanned. It cannot contribute to a clean result.

Ship signed, versioned rule bundles with expiry and rollback protection. Continue using the last trusted bundle offline and show its age. A revoked signature is evidence about trust. An unsigned program alone is a review finding, not a malware verdict.

Directory events can trigger scans after a change. They do not prevent execution. Real-time observation and supported execution authorization need [Endpoint Security](https://developer.apple.com/documentation/endpointsecurity/monitoring-system-events-with-endpoint-security), including Apple's entitlement, signing, installation and Full Disk Access requirements. Keep authorization handlers within Apple's event deadlines. Do not run inference or an unbounded scan in them. Detect dropped events and reconcile the inventory.

## Containment design

Each incident persists its evidence, detector and rule version, object identity, confidence, requested actions and verified outcomes. Use the states detected, review needed, containment pending, containment partial, containment verified, recovery pending and closed. A completed wizard or successful command exit does not verify containment.

| Evidence | Default response |
|---|---|
| New or unsigned item without a malware match | Explain the observation and offer investigation. No automatic file move or host isolation. |
| Validated high-confidence malware match | Offer a fixed containment plan immediately. Automatic containment requires a policy the user explicitly enabled in advance. |
| Ongoing destructive behaviour with corroborating evidence | Raise the urgent incident without waiting for AI. Offer immediate network isolation and process containment through supported native controls. |

The containment plan has separate outcomes:

1. Restrict inbound and outbound traffic. A signed [Network Extension content filter](https://developer.apple.com/documentation/networkextension/content-filter-providers) is the candidate for app-managed isolation. Validate deployment for a consumer Mac. Check existing connections, IPv4, IPv6, TCP, UDP, VPNs and alternate interfaces. Until that exists, show manual disconnection as unverified.
2. Bind process actions to stable native identity, including start identity or audit token. Reused PIDs must not target an unrelated process. Confirm the process stopped and did not respawn.
3. Disable only persistence linked to the detected object. A launch plist and the executable are different evidence objects.
4. Quarantine the executable in a protected store that prevents the same account from restoring or executing it. A user-owned 0700 folder cannot establish that boundary against malware running as that user. Use a signed helper and a root-owned location outside user-writable parents for the stronger boundary. Keep hashes, original location and restore metadata. Never delete automatically.
5. Rescan the supported scope and verify all requested outcomes. Keep partial failures visible. Restore and release isolation require explicit user actions. Do not reconnect on a timer or because a chat answer says the incident is resolved.

All native actions remain catalogue entries. Rust resolves incident and object IDs against current evidence. The webview and model cannot supply executable paths or command arguments. The helper adds a new privilege boundary after V1. The current no-admin build keeps its existing scope until that boundary is implemented and verified.

Aim for a native policy decision within one second of an available detection verdict. Measure event-to-verdict and verdict-to-verified-action separately. These are engineering targets, not measured Talos performance. The existing sweeps cannot provide this response time. Detection, containment and recovery follow the lifecycle in [NIST SP 800-61 Rev. 3](https://csrc.nist.gov/pubs/sp/800/61/r3/final).

## Compact model choices

Four-bit weights take about one quarter of the raw space of sixteen-bit weights. This does not reduce the whole app's memory by four. Context, runtime buffers, tokenizer data and the scanner also consume memory.

| Candidate | Weight or loading footprint | Proposed role |
|---|---|---|
| Qwen3.5 2B, four bit | About 1 GB of raw weights before format overhead | Smaller model for short explanations. |
| Qwen3.5 4B, four bit | About 2 GB of raw weights before format overhead | First candidate for the default local assistant on Macs with at least 16 GB RAM. |
| Gemma 4 E2B, Q4_0 | Google estimates 2.9 GB to load | Compare with Qwen on explanation quality and structured output. |
| Gemma 4 E4B, Q4_0 | Google estimates 4.5 GB to load | Optional larger model if quality gains justify its footprint. |
| GLM-4.7-Flash, four bit | About 15 GB of raw weights before format overhead | Optional for larger Macs. Its 30B total parameters make it a poor default for a small background app. |

The Qwen and GLM figures are parameter-count calculations, not measured GGUF downloads or peak RAM. Their published sizes are in the [Qwen 2B](https://huggingface.co/Qwen/Qwen3.5-2B), [Qwen 4B](https://huggingface.co/Qwen/Qwen3.5-4B) and [GLM-4.7-Flash](https://huggingface.co/zai-org/GLM-4.7-Flash) model cards. GLM activates about 3B parameters per token, but all its experts still need storage and practical memory planning.

[Google's memory table](https://ai.google.dev/gemma/docs/core) also lists a 0.84 GB text-only mobile Gemma 4 E2B variant using LiteRT-LM. That is a different format and runtime path. It is not the ordinary desktop GGUF footprint or total app RAM. Validate that exact package and backend on macOS before selecting it. E2B's effective size also excludes large embedding tables.

Start the comparison with Qwen3.5 4B and Gemma 4 E2B. Offer a 2B fallback for tighter memory budgets. Smaller models can classify narrow intents, but do not assume they can sustain the full security conversation. Evaluate aggressive two-bit compression against four-bit output before offering it.

## Embedded runtime

Use a pinned [llama.cpp](https://github.com/ggml-org/llama.cpp) runtime with Metal on Apple Silicon as the first integration candidate. Google also documents [MLX and LiteRT-LM](https://ai.google.dev/gemma/docs/run) as local options. Confirm the selected model, quantization and chat template together. Runtime support alone does not establish Talos quality.

Bundle the runtime as a restricted native sidecar. Fetch the chosen weights through a user-visible setup action with a signed manifest, verified hash, version pin and disk check. Keep downloaded data outside the application bundle. No separate Ollama installation or Python environment should be required for this route. After setup, inference works offline without a cloud fallback.

Start with a bounded 4K to 8K text context, short answers and one request at a time. Confirm the existing catalogue prompt fits before setting that limit. Unload on idle and memory pressure. Pause background explanations during urgent scanning. Stream validated fields to the existing chat. Preserve schema validation and authored fallbacks.

The model sees typed incident summaries and catalogue IDs. It has no scanner file access, network access or system-action tools. It cannot declare a detection benign, lower native severity or close an incident. Extending the existing Ollama route must also distinguish locally stored models from Ollama cloud models. A loopback server address alone does not establish offline inference.

## Delivery and acceptance

1. Close native Home V2, chat, watch and pane-route discrepancies using the current bundled app. Keep the existing panel and chat. Show scanner coverage and verified incident state separately from the posture grade.
2. Build the on-demand scanner and persistent incident store. Test pre-existing files, cancellation, permission gaps, limits and stale rules. Use EICAR and inert fixtures for plumbing tests. They do not measure malware detection efficacy.
3. Build verified user-level containment. Test stop, respawn, move, restore and restart recovery. Label the limits where the current account cannot contain an object.
4. Add and verify the signed helper and system extensions. Test two-way isolation on multiple interfaces, extension failure, existing sockets and local release controls. Keep the no-admin guide usable where the extension is unavailable.
5. Add the embedded model in both chat and the native watch. Measure cold load, first visible text, valid output rate, explanation accuracy, peak memory and battery use. Compare 8 GB and 16 GB Apple Silicon Macs before choosing a default.

Acceptance requires detection and response to work with AI off, the main window closed and the network disconnected. Restart must preserve unresolved incidents. A rejected model answer, stale rules, dropped event or scanner crash must leave coverage and incident state accurate. No malware-free or fully isolated claim may come from an unreadable scan or an unverified action.

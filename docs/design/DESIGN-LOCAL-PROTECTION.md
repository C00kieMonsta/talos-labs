# Malware detection containment and local AI

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

Status: native integration extended on 2026-10-23 and reviewed on 2026-10-28. File checks, persistent detections, confirmed file move and restore, same-account program response, opt-in Downloads folder monitoring and two experimental embedded models are implemented. Verified host isolation and execution blocking remain future work.

Keep the Home V2 panel beside the chat and the Mineral controls. Detection and file actions run in native code and work independently of AI. The six Settings sections remain. Local model setup sits inside Your AI. File checks sit inside Watch. Unresolved file detections have a separate Home alert and do not alter the posture grade.

## Current implementation and limits

The latest unretained-match summary is also kept as `lastUnretainedScan`. Loading an older positive `lastScan` migrates it before a later scan can replace that result. A clean scan in another location cannot erase the earlier warning. A newer unretained match replaces the summary. The UI labels the earlier check and links to History. It does not count repeated observations as distinct files.

The 1,000-incident storage limit does not stop later file checks. Existing matches can refresh at capacity. New matches that cannot be retained count toward the scan result and its `unretainedDetections` field. That result stays partial and limited. Review, Files, Watch and Protection status show the missing-record warning. File actions still require a retained incident. Monitoring can notify about an unretained match. A bounded in-memory cache suppresses repeats across full and focused scans. Its opaque path/content/signature fingerprints are neither saved nor sent through status responses. Cache eviction or a monitor restart can allow another notification.

| Area | Implemented | Limit or next step |
|---|---|---|
| File detection | External local ClamAV at fixed installation paths. Official databases, unsigned bytecode disabled, age checks and a persisted timestamp floor. User-selected Downloads, home Applications or home LaunchAgents. | ClamAV must be installed separately. This Mac has 1.5.4. Rule updates require the explicit Settings action. A failed or stale database blocks scanning. Malware efficacy has not been benchmarked. |
| File handling | Private snapshots, bounded archive expansion, no symlink traversal, stable identity and SHA-256 checks. | At most 32 MiB per file, 256 MiB per batch, 500 files, 1,000 retained incidents and bounded time/depth. Encrypted, unreadable, changed and clipped files stay unscanned. The child is resource limited, without an OS sandbox or a hard memory cap. |
| Background collection | Explicit opt-in Downloads FSEvents watch while the licensed menu bar watch runs. An optional native picker restricts monitoring to a folder inside Downloads. No linked folders. One pending wake, at most 32 changed paths, two-second throttling, initial and ten-minute reconciliation. Incident actions cancel only the monitor's scan and hold new checks for ten seconds. No model call on the file path. | Events observe changes after they happen. They cannot prevent execution. Queue overflow and partial scans keep coverage gaps visible. Cold database loading still dominates latency. There is no guaranteed response deadline. |
| Detection records | Native records with original path, hash, file identity, engine/rule dates and verified action state. Home alert and local notification for a new match. | Metadata stays local. Notifications follow the watch notification switch and macOS permission. Store corruption fails visibly. |
| File move and recovery | Incident-ID-only actions. Confirmed, exclusive rename and content/identity recheck. Private same-account holding folder. Interrupted moves are reconciled from bytes and locations. Removal preserves held files and restore metadata. | This does not stop a process, remove other copies or prevent the current account from accessing a held file. A path-race failure attempts an exclusive rollback and remains unverified if it cannot recover. |
| Process response | Incident-ID-only preview of same-account native executables. The executable's mapped vnode must match the recorded file identity. A separate confirmation stops only that preview's audit tokens, first with TERM and then KILL if needed. Tokens are rechecked before each signal. Plans expire after sixty seconds and cannot be replayed. Counts and incomplete results persist. | Scripts, protected processes, other accounts and unsupported executable layouts may not match. New matches are reported for review. The short follow-up observation cannot establish that persistence was removed or that a program will not restart later. |
| Network containment | Existing fixed playbook and manual Network guidance remain available beside a detection. | No verified host isolation, execution authorization, root-owned quarantine or automatic containment. These need the signed helper and extension work below. |
| Embedded model | Pinned llama.cpp completion sidecar with Metal. Explicit 1.28 GB Qwen3.5 2B or 2.74 GB Qwen3.5 4B Q4_K_M setup, disk check and compiled SHA-256 pins. Downloading and selecting are separate actions. The native selection is used by both chat and the watch. | Both models remain experimental. They can repeat or misstate details. Neither has action tools or can change a detection. No default provider change, automatic download or cloud fallback. |
| Model resources | 8K context, 600 generated tokens, one request at a time, four CPU threads, cancellable child and exit after every answer. Download/request scratch is private and swept at startup. | Full answer is delivered after generation. No token streaming. 8/16 GB hardware, battery use and memory-pressure behaviour remain unmeasured. |
| Installation | Previous pass replaced the broken installed app and verified its resource seal. The current work builds a new universal runtime and bundle. | Ad-hoc local signing is not Developer ID signing or notarisation. See SIGNING.md. |

The model pin is revision `f6d5376be1edb4d416d56da11e5397a961aca8ae` of [Unsloth's Qwen GGUF](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF). The file is 1,280,835,840 bytes. Its SHA-256 is `aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223`. The runtime pin is `b6c83aad55a4ce17ec96fced7770cd1be8758193`, tag b8390. Its notices are included in the app's third-party notices. Runtime architecture flags are portable rather than derived from the build Mac.

The final portable runtime returned six synthetic samples in 3.1 to 5.8 seconds on this 48 GiB Apple Silicon Mac with the Metal cache warmed. Core and the local repetition/format checks accepted three and rejected three. One accepted answer still had an incorrect scope flag. An earlier direct completion sample peaked at 1.53 GB resident memory. These are runtime measurements, not total Talos-plus-scanner memory or an 8 GB hardware claim. A broader quality suite is still required before making this model a default.

The optional 4B pin is revision `e87f176479d0855a907a41277aca2f8ee7a09523` of [Unsloth's Qwen3.5 4B GGUF](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF). It is 2,740,937,888 bytes. Its SHA-256 is `00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4`. A direct runtime comparison using the same six prompts accepted all six outputs in 4.1 to 9.8 seconds. One sample reached 3.26 GB maximum resident memory, excluding Talos and ClamAV. The production Rust runner accepted six of six outputs in 4.1 to 6.2 seconds. The greeting still produced an unsolicited security summary. Accepted JSON and a correct scope flag do not prove explanation accuracy. Neither model becomes the default from these results.

The process response uses the macOS SDK's public `task_name_for_pid`, `TASK_AUDIT_TOKEN`, `proc_pidpath_audittoken`, `PROC_PIDREGIONPATHINFO` and `proc_signal_with_audittoken` APIs. A local probe confirmed that the audit-token version changes on exec and that a stale version cannot signal the current process. There is no fallback to a PID-only signal. Native tests use copied `/bin/sleep` executables and leave an unrelated child running. Same-account process response does not require the privileged helper. Stronger cross-account containment still does.

The architecture below describes the stronger target. Its signed extensions, root-owned storage and isolation acceptance criteria are not satisfied by this first integration.

## Corrections in the current build

The 2026-10-25 security review found a gap between directory validation and enumeration. The scan opened a directory without following links, then enumerated it again by path. A symlink swap between those operations could expose names outside the selected scope. Later snapshot opens already refused linked ancestors, so this finding concerns enumeration rather than a demonstrated file-content read. Enumeration and entry-type checks now use the validated directory descriptor. The iterator remains lazy so cancellation and scan limits apply between entries. A deterministic scratch-directory regression swaps the path after opening and verifies that only the original directory is enumerated.

The same review keeps checker readiness separate from scan results in Settings. Home names its result as a settings check-up and keeps unknown or set-aside checks visible when no fixes are pending. The authored chat opening names unresolved checks and says it checked what it could. It no longer says there is nothing to fix when unknown or review results remain. Neither surface uses a settings result or an installed scanner as proof that the Mac is free of malware.

The broader capability assessment and proposed delivery order are in [AI-SECURITY-ROADMAP](AI-SECURITY-ROADMAP.md). Automatic local/cloud routing is proposed. The current build selects a provider explicitly. It does not upload local questions after a model or network failure. Scanner isolation, representative efficacy tests, supported execution prevention and verified host containment remain separate engineering gates.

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

The model sees typed incident summaries and catalogue IDs. It receives no scanner bytes or raw file paths and has no system-action tools. The runtime still runs as the current account. An OS sandbox remains future work. It cannot declare a detection benign, lower native severity or close an incident. Extending the existing Ollama route must also distinguish locally stored models from Ollama cloud models. A loopback server address alone does not establish offline inference.

## Delivery and acceptance

1. Close native Home V2, chat, watch and pane-route discrepancies using the current bundled app. Keep the existing panel and chat. Show scanner coverage and verified incident state separately from the posture grade.
2. Build the on-demand scanner and persistent incident store. Test pre-existing files, cancellation, permission gaps, limits and stale rules. Use EICAR and inert fixtures for plumbing tests. They do not measure malware detection efficacy.
3. Build verified user-level containment. Test stop, respawn, move, restore and restart recovery. Label the limits where the current account cannot contain an object.
4. Add and verify the signed helper and system extensions. Test two-way isolation on multiple interfaces, extension failure, existing sockets and local release controls. Keep the no-admin guide usable where the extension is unavailable.
5. Add the embedded model in both chat and the native watch. Measure cold load, first visible text, valid output rate, explanation accuracy, peak memory and battery use. Compare 8 GB and 16 GB Apple Silicon Macs before choosing a default.

Acceptance requires detection and response to work with AI off, the main window closed and the network disconnected. Restart must preserve unresolved incidents. A rejected model answer, stale rules, dropped event or scanner crash must leave coverage and incident state accurate. No malware-free or fully isolated claim may come from an unreadable scan or an unverified action.

## Coverage and response review, 2026-10-25

The monitor forces full reconciliation after a coverage gap. A focused scan cannot clear an earlier gap. Queue changes, revision capture and gap clearing share a lock. New events during a scan and partial, cancelled or failed results keep the gap visible. File and software inventory enumeration use the validated directory descriptor after pathname replacement.

A process response records the observed partial result even when a later identity check fails. The action still returns its failure and never marks that report complete. This preserves evidence of a stop that occurred before the failure. It does not add persistence removal, network isolation or a containment verdict.

Failed file actions keep their confirmation open for review or retry. Successful move and restore actions focus the observed outcome. Process previews are single-use after success or failure. An unsuccessful stop focuses its saved partial result, or Check running programs when no result exists. Another stop requires a new preview.

The long-tail review preserves restore intent during restart reconciliation. A completed restore becomes Restored only when original identity/content and the absence of the held copy verify it. A restore that never renamed stays MovedAside; mismatched evidence stays Partial. A saved incomplete stop report receives focus after a failed stop, with remaining and unverified results visible.

File protection views share a limit of two unresolved status reads per adapter, including across reopening. Refresh events coalesce per view, and each read or pool wait has a five-second deadline. Waiting views recover when a slot opens. Native scan, rule update, folder, monitoring, move and process results remain visible if the following read fails. Accepting a native result invalidates older reads. Action controls wait for fresh status, and Reload file status does not replay the action.

The next review aligns incident-store reads and serialized writes at a 64 MiB resource limit. Serialization stops before replacement if it exceeds the limit. The previous readable store remains intact. This fixes a writer/reader size mismatch. It does not add scan checkpoints, unlimited retention or a power-loss journal.

A rescan of the same path, hash and file identity retains its timestamped process-check result. A replacement file identity clears the attached result. The UI labels both complete and incomplete reports as saved results and shows the full date and time. It directs the user to Check running programs for current evidence. Programs can restart after a successful stop. Neither a rescan nor a historical stop result establishes containment.

When current status is unavailable, rule updates, folder changes, scanning and enabling monitoring wait for a successful read. Stop, Reload file status and disabling monitoring last known to be enabled remain usable. These controls support recovery without relying on stale permission to start new work.

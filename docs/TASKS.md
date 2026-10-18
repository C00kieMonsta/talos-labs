# Task ledger

Every request from the owner, in the order it was made, with its state. Updated at every milestone. States: done, in progress, designed (spec written, nothing built), waiting on owner, declined by owner, deferred by owner.

| # | Asked | Request | State | Where |
|---|---|---|---|---|
| 1 | 2026-10-16 | Describe Talos for a designer, Apple-style | done, superseded by the Mineral kit | docs/DESIGN-BRIEF.md |
| 2 | 2026-10-16 | Research using a Claude or ChatGPT subscription from inside Talos, no back and forth with their chat apps | done | this ledger's section "Provider routes"; docs/DESIGN-AI.md section 9 |
| 3 | 2026-10-16 | Use the terminal CLIs (claude, codex) as the AI layer | done for Claude (the user's own Claude Code, locked down); Codex not chosen, ChatGPT uses Sign in with ChatGPT | docs/DESIGN-AI.md |
| 4 | 2026-10-16 | AI for every user, not Developer mode; one licence at EUR 24 a year; connect the AI you already pay for | done, merged | docs/DESIGN-AI.md, branch ai-layer merged into main |
| 5 | 2026-10-16 | Finish the design first, then the AI layer | done | docs/DESIGN-WARMTH.md pass, then the AI layer |
| 6 | 2026-10-16 | Menu bar window that keeps checking for threats, an agent that catches what rules miss, suggestions grounded in published incident-response playbooks (cut the internet, isolate) | built and merged; clicks fixed on macOS 26 and later on 2026-10-17; window shown working by the owner | docs/DESIGN-WATCH.md, apps/desktop/src-tauri/src/watch, tray.rs |
| 7 | 2026-10-16 | Proceed until fully done (AI layer) | done | review rounds, QA, final report |
| 8 | 2026-10-17 | Proceed with recommended actions | done: commit and merge, site copy, favicon. Declined by owner: OpenAI and Anthropic approvals. Deferred by owner: day-366 rule. The site pages (the kit's `website/` folder) left the repo in the owner's commit 6d9e39d on 2026-10-17, so the live site now has to be updated outside the repo: it still needs the menu bar watch, the chat and the daily reading | commits d15db7b and after |
| 9 | 2026-10-17 | OpenAI and Claude connections failing | done, owner confirmed both connect | commit 17f5312 |
| 10 | 2026-10-17 | More AI magic once an AI is connected | in progress: moments 1 to 4 built 2026-10-18 (the `checkup` task in core, the Rust schema, the six adapters, `BriefState` in the scan machine, the plan reading on the plan screen and under the chat's opening, the step lines, the end reading, `last-brief.json` through `FileBriefStore`), final check passed 2026-10-18 (docs/QA-REPORT.md "Checkup task and the daily paragraph": typecheck, tests, cargo, the whole harness walk, axe, motion, WebKit, contrast), not yet verified by the owner; the Rust command trio `brief_load`, `brief_save`, `brief_clear` landed 2026-10-18 (5b19a61, `src/brief_store.rs`) and the engine's first-partial exemption for `Task::Checkup` is in the tree, so the Tauri build keeps the file from the next editor commit on; moments 5 to 8 not built | docs/DESIGN-AI-PRESENCE.md; apps/desktop/sidecar/talos-ai/Sources |
| 11 | 2026-10-17 | The top bar must run in the background with regular checks against defence strategies | done (hourly cycle, playbook-grounded fishy flow); the window's content is being redesigned under #15 | docs/DESIGN-WATCH.md |
| 12 | 2026-10-17 | Chat-first home when an AI is connected; no chat without one | built, uncommitted (talos-labs-95); not yet verified by the owner | docs/DESIGN-CHAT.md |
| 13 | 2026-10-17 | "I know, leave it alone" per finding, e.g. disk encryption | done: built 2026-10-17, not yet verified by the owner | docs/DESIGN-ACCEPT.md |
| 14 | 2026-10-17 | Ask locked while Claude is connected | explained; owner decided AI is free once connected and the licence buys fixes, rechecks and the watch; real signing key shipped and a licence issued to the owner | done: AI free once connected, the licence buys fixes beyond the free three, Check again and the watch; key in 37c55c7 |
| 15 | 2026-10-17 | The menu bar window is not nice or useful; it needs AI | done: built 2026-10-17, not yet verified by the owner | docs/DESIGN-WATCH-WINDOW.md |
| 16 | 2026-10-17 | In general the AI magic is missing | built: #10 moments 1 to 4 (the plan reading, the step lines, the end reading, the daily paragraph), #12 and #20 the chat home with its seamless and first-paint passes, #13, #15 and #23; moments 5 to 8 of docs/DESIGN-AI-PRESENCE.md remain designed; none of it verified by the owner on the real app yet | this ledger |
| 17 | 2026-10-17 | Keep track of every task; nothing left undone | done, this file | docs/TASKS.md |
| 18 | 2026-10-17 | Import any UI element worth reusing from the Mineral kit | done: the prototype was already ported class for class (docs/DESIGN-MINERAL.md section 1); added the site hero's rings as `Hero kind="rings"` (available, not mounted) and the editable DMG and app-icon sources | apps/desktop/src/components/Hero.tsx, apps/desktop/brand/mineral/README.md |
| 19 | 2026-10-17 | The top bar app is not showing any more | explained: the watch is licence-only since #14 and this Mac had no key pasted; a key was issued for the owner (session talos-labs-95, /tmp/talos-owner-licence.txt), and the one from #14 works too | watch-settings.json `licensed`, tray.rs `set_state` |
| 20 | 2026-10-17 | A better chat interface, like a modern agent-driven app | built, uncommitted (talos-labs-95); seamless chat pass checked 2026-10-18 (docs/QA-REPORT.md "Seamless chat"): no empty block, no duplicate row, no card on a greeting, paragraphs, UI streaming proved, comma refused, column centred at 1512; first-paint pass checked 2026-10-18 (docs/QA-REPORT.md "First paint"): the bubble, the caret, a visible "Writing" line and Stop in the first frame in Chrome and WebKit, the transcript kept across Details and Step by step, the opening first after Check again and on a relaunch, the still-waiting line at 8 s at the real pace; final check re-run 2026-10-18 on the whole walk (1083 shots, axe, motion, WebKit, cargo, 1371 desktop tests): clean; not yet verified by the owner on the live Claude build, who is asked to send one turn on Claude and report the first second | docs/DESIGN-CHAT-UI.md with docs/DESIGN-CHAT.md |
| 21 | 2026-10-17 | More playful interactions | built (talos-labs-95, uncommitted): motion tokens, CountUp, ring count-up and tap, done disc, cue bar, press, horizon, welcome drift, qa/motion.ts; deferred until #13 commits: END.allDoneLine, EndScreen CountUp, the watch status crossfade span | docs/DESIGN-PLAYFUL.md |
| 22 | 2026-10-17 | More threat-detection strategies | done: built 2026-10-17, not yet verified by the owner | docs/DESIGN-THREATS-V2.md |
| 23 | 2026-10-17 | More agentic capabilities | built end to end, uncommitted; not yet verified by the owner (final check 2026-10-18: docs/QA-REPORT.md "Agent part B, chat side") | docs/DESIGN-AGENT.md |
| 24 | 2026-10-17 | Interpretation of daily checks | done: sections 2, 3, 4 and 5 built 2026-10-18, final check passed 2026-10-18 (docs/QA-REPORT.md "Checkup task and the daily paragraph"), not yet verified by the owner; the paragraph (section 4) is queued behind the plan brief, once per local day, shown on the week screen and the Overview card; it is kept in `last-brief.json`, whose Rust commands are deferred, so until they land the Tauri build skips the daily call rather than ask every launch | docs/DESIGN-DAILY.md |
| 25 | 2026-10-17 | The chat experience is terrible; make it super seamless | in progress: this session done (one long-lived Claude process per chat, cebf836; reply streamed word by word, 9410797); the chat UI pass by talos-labs-95 is in the tree (empty block, duplicate rows, punctuation-only send, centring, partial rendering) with a first-paint pass running (bubble on send, Writing line, opening always present, transcript kept on detours); owner to re-test a Claude turn | docs/DESIGN-CHAT.md section 6; src-tauri/src/ai/claude_code.rs |
| 26 | 2026-10-18 | (from "work until all is finalized") Bring the readme and the developer docs in line with what was built | done 2026-10-18: readme.md (36 rules and the category table, the five new rows of "What it reads", the watch's probes, the menu bar watch and daily reading sections, "Leave it alone", the chat chips, the network list with the judge calls and the playbook links, 14 of 16 batchable fixes, the kit folder's removal, repo layout, status), docs/DEVELOPMENT.md (motion.ts, the static demo build). Not touched: docs/SECURITY-MODEL.md and docs/LICENSING.md, both already current | readme.md, docs/DEVELOPMENT.md |
| 27 | 2026-10-18 | Commands as code blocks on the finding detail and the steps | in progress: designed in docs/DESIGN-ITERATION-5.md, build follows | docs/DESIGN-ITERATION-5.md |
| 28 | 2026-10-18 | Let an agent do the manual fixes ("mandate an agent to do these things for you") | in progress: one design with #34 (recipes), docs/DESIGN-ITERATION-5.md | docs/DESIGN-ITERATION-5.md |
| 29 | 2026-10-18 | Full Disk Access does not list Talos; "is it orbit?" | explained 2026-10-18: `pnpm desktop` runs the bare binary `target/debug/talos-desktop` from Terminal, so macOS attributes Full Disk Access to Terminal (the responsible app) and never adds a Talos row; "orbit" is not Talos (not in the repo, not registered with Launch Services on this Mac); a bundled build (`pnpm desktop:build`, the .app) gets its own "Talos Labs" row; the in-app wording and the dev-build note are in docs/DESIGN-ITERATION-5.md | docs/DESIGN-ITERATION-5.md; docs/DEVELOPMENT.md "TCC permissions in development" |
| 30 | 2026-10-18 | Explanations are too verbose; keep things super simple | in progress: docs/DESIGN-ITERATION-5.md (copy budget per screen, catalogue steps cut) | docs/DESIGN-ITERATION-5.md |
| 31 | 2026-10-18 | The UI is not responsive at full window width | in progress: docs/DESIGN-ITERATION-5.md (the wide layout rule) | docs/DESIGN-ITERATION-5.md |
| 32 | 2026-10-18 | Drop "Written by X, Not verified"; one disclaimer at connect time: without an API key the agentic work runs on the person's own model | in progress: docs/DESIGN-ITERATION-5.md | docs/DESIGN-ITERATION-5.md |
| 33 | 2026-10-18 | Navigation: a sidebar and back buttons; the top-right strip is not intuitive | in progress: docs/DESIGN-ITERATION-5.md | docs/DESIGN-ITERATION-5.md |
| 34 | 2026-10-18 | Automated recipes: the agent builds a JSON automation policy the person applies, or does it all | in progress: docs/DESIGN-ITERATION-5.md; the decision taken: a recipe is composed from catalogue steps only (the model names step ids, never commands), validated in core and Rust, shown as a checklist, applied with one tap and one macOS dialog; manual fixes gain catalogue entries where macOS allows (FileVault, a separate admin account, launch items, AirDrop, Internet Sharing, password policy) | docs/DESIGN-ITERATION-5.md |

## Standing items the owner must do or decide

- Back up `~/.talos/signing.key`. It is the only copy of the licence signing key.
- Sign and notarise with a Developer ID (docs/SIGNING.md). Until then the network signals of the watch read "couldn't check" and notifications arrive under Terminal's name.
- Choose a payment provider and wire the shop (docs/LICENSING.md).
- Decide the day-366 behaviour of a licence (deferred).
- Answer the open questions in docs/DESIGN-AI-PRESENCE.md section 9, docs/DESIGN-CHAT.md and docs/DESIGN-ACCEPT.md, or accept their defaults, which the build will take.

## Verified by the owner on a real Mac

- ChatGPT and Claude sign-in and connection (2026-10-17).
- The menu bar icon, its window and "Check now" (2026-10-17).

## Not yet verified by anyone on a real Mac

- A full fishy flow on a real change (only the demo).
- Notifications in a signed build.
- The watch's first real model call through Claude or ChatGPT.
- The AI-presence, chat and accept features (not built).

# Talos Labs iteration 5: the owner's brief of 18 October

Eight owner items, one numbered section each, in the order of the owner's message. Each section gives what the person sees (screens and exact words), what the code does, the contracts (types, ports, commands), the files by owner session, the tests and harness shots, and the security-model consequence with the docs/SECURITY-MODEL.md and README lines that change. Sections 9 to 13 hold the shared contracts, the build order, the file ownership, the open questions and what only a real Mac can verify. The structure mirrors docs/DESIGN-ITERATION-4.md. Two sessions build from this document without talking: Session A is the watch side (talos-labs-77), Session B is the chat side (talos-labs-95). The split for this iteration is the one recorded in the sessions' shared memory on 2026-10-18 and restated in section 11.

The owner's words, verbatim (2026-10-18): "make code blocks / check if you can let an agent do it for you, is there a way to mandate an agent to do this things for you? / full disk access is still not showing talos unless it is given another name ... is it orbit? / explanations are too versbose in general. Keep things super simple, attention span of ppl is very low and this requires easy interfaces / The UI is not responsive when expanding the window to full width / Do not add written by claude, not verified => just add a disclaimer whenever adding the model that without an API Key, you delegate all the agentic stuff to their own models / The navigation in general is not good. We need some side bar and back buttons. The topbar buttons on the right are not easy and intuitive / Rather than fixing manually, can we have automated recipes to fix it automaitcally (basically an agent from claude building a json file to run an automation policy on the fly that can be applied by the user, or letting an agent doing it all) / Apply all fixes until it is fully done. Run it in a loop until it is done and run a lot of QA because we are still not there in terms of strong app".

The standing rule applied throughout: code collects and judges; the model explains, rates and picks ids from closed lists; nothing runs that is not a row of `FIX_CATALOG` or `WATCH_CATALOG` in apps/desktop/src-tauri/src/fix/catalog.rs; every Mac-changing action is behind the person's tap and, for admin changes, macOS's own dialog (docs/SECURITY-MODEL.md Boundary 4, from "Allow-list" :189 to "What can never happen" :226-234). Every SECURITY-MODEL line number in this document is read against the working tree of 2026-10-18, which carries the owner-decision paragraph at :183; a heading plus a quoted phrase is given beside each number so the citation survives the next insert.

## State of the tree this document starts from

The checkout at d61ffad carries 53 uncommitted files from Session B's first pass on this brief, and every package below starts from them, never from HEAD:

- Badge removal on the model blocks is done in the tree: `GuidedModelBlock.tsx`, `ChatModel.tsx`, `ExplainPanel.tsx`, `AiCard.tsx` and `ActivityList.tsx` no longer draw a badge (B's first pass touched `AiCard.tsx` and `FindingCard.tsx` before the split in section 11 was written down; both are A's files from here, and A builds on the uncommitted edits); the block carries `data-provider` for the harness; `aiBadge()` and `EXPLAIN.badge` are gone; `FindingCard.tsx`'s hidden span reads ", suggested by your AI"; the write-up prefix is the bare quote marker "ChatGPT wrote this:" (guided/copy.ts `ACTIVITY.writeUp.quote`). `AI_BADGES` in labels.ts survives with one reader, `fishy/DetailsDisclosure.tsx`; `AI_BADGES_SHORT` survives with one reader, `watch/WatchWindow.tsx`. Section 6 finishes the job.
- Model caps are in: `CHAT_LIMITS.maxReplyChars` 500 (packages/core/src/explainer/limits.ts), `EXPLAINER_LIMITS.maxExplainFieldChars` 240 and `CHECKUP_LIMITS.maxSummaryChars` 300 (ports/explainer-port.ts), `readReply` and `validateExplanation` enforce them, the prompts say 240. Section 4 adopts these numbers; nobody changes them again.
- The wide-window rule for the expert shell is in: `.expert-grid` and `.findings-layout` `max-width: none`, `.detail { --expert-measure: 820px }` (styles/screens.css wide region), `.expert-head` without its 870 px cap (components.css), five wide shots at 1512x900 with `assertWide` (qa/harness.ts, qa/README.md "Wide windows"). Section 5 builds on this rule and does not replace it with a centred cap.

Doc drift fixed first, before any row is added: docs/SECURITY-MODEL.md:191 ("Allow-list", "Fifteen rules have an entry") says fifteen catalogue rules and :216 ("Batch fixes (v0.3)", "That is 13 rules") says 13 batchable; docs/DESIGN-V03.md:369 and :371 say 13; apps/desktop/src/adapters/tauri-fix.ts:39 says 13 in a comment. The tree has 16 rows and 14 batchable since 033 (catalog.rs:446, the test at :756-779). Package P0.

## Decisions taken where the brief left room

**The agent composes; the app applies; the person taps.** "Let an agent do it all" is met as far as docs/SECURITY-MODEL.md allows and refused where it does not: the connected AI may name a set of catalogue rule ids in one `fix_recipe` intent and say why; the app validates the set against the allow-lists it put in the same request and again in Rust; one tap and one macOS dialog run the batchable part; the rest come one card at a time, each with its own tap. Refused, with the line it rests on: Claude Code with tools (claude_code.rs:880-909 keeps `--tools "" --allowedTools StructuredOutput`; SECURITY-MODEL.md:143 "Claude.", :179 "The model has no tools"; DESIGN-AGENT.md decision "the model never gains a tool"), running without a tap (:234 "Nothing runs without the in-app confirmation", :315 "Change the Mac from the menu bar watch without the same confirmation"), model-written commands, paths or an order (:230 "A model cannot write, choose or trigger a fix", :310 "run anything a model wrote"; DESIGN-AGENT.md "plan.steps order never moves on the model's word"), a kept authorization or chained dialogs (:231 "cannot keep an authorization between plans").

**A model recipe is a selection, never a hiding place.** A `fix_recipe` that names fewer ids than `allowed.batch` cannot silently drop a fix: the recipe card lists every id in `allowed.batch` as a checkbox row, the model's ids pre-ticked, the rest unticked, and the primary count follows the ticks. The "Do it for me" chip ticks everything with zero model calls. Rests on SECURITY-MODEL.md:230 ("What can never happen", "A model cannot write, choose or trigger a fix") read together with the owner's request that the agent compose.

**Two catalogue rows this iteration, 032 and 034; the rest wait for a real Mac.** AirDrop (user level) and Internet Sharing (admin) have fixed-argument commands, need nothing from the person and no secret, so they join the batchable set (16). 017 stays manual: `pwpolicy -setaccountpolicies` replaces the whole policy set (the collector's own fixture at password_policy.rs:89-110 shows a lockout category it would wipe), the rule is `review` and in `LEFT_ALONE` (plan.ts:14), and a policy file under /private/tmp read by root up to five minutes later is a swap window SECURITY-MODEL.md:200 ("What the user confirms", "What was shown is what runs") and :302 ("never written to disk") do not allow. 023, 024 and 025 (listing-bound plist and login-item rows) are phase 2, after the 032 and 034 lines have run on a real Mac: `rm` as root of a vendor plist is irreversible, `~/.Trash` is TCC-protected, and `/Library/LaunchAgents` loads in the gui domain, not system. 027 stays a deep link: the backup outlives every timeout and a failed recheck would convert the step to a 3 s poller (plan.ts:11, :226). 001, 012, 014 stay deep links (a login password or a password on argv, :206-208); 018 stays (blocking incoming does not close the listener); 026 stays (root plus Full Disk Access plus a volume listing that does not exist). None of the 032 and 034 lines was run on this Mac. The TS rules flip to `in_app` in the same commit as the Rust rows (P6), because tests/fix_catalog_contract.rs asserts `FIX_CATALOG` equals the in_app set of fix-catalog.json exactly and catalog.rs pins the batchable set; the real-Mac pass in section 13 gates shipping the rows, not the tests.

**No new engine path.** The recipe runs on `fix_preview_batch` and `fix_apply_batch` as they stand; the batch still carries rule ids only (SECURITY-MODEL.md:232, "A batch cannot carry a path, a share name, a passphrase or a choice"). 022 and 029 stay single cards. No recipe file is written by the app; the JSON is shown read-only in Developer mode. A save path is iteration 6 at the earliest.

**The badge goes; one mark stays; one disclaimer at connect time.** Every "Written by X. Not verified." text goes, as the owner asked. What stays is a mark that is not that sentence: the 2 px left rule on `div.guided-model`, a visually hidden provider name on every model block for screen readers, and the provider's name alone ("ChatGPT") as the trailing meta word on the two surfaces that have no rule (the watch window's reason line, the fishy experts' Details line). Rests on SECURITY-MODEL.md:178 (model text must not read as the app's own claim) and the fact that `claimsAction` and `claimsAppIdentity` catch claims, not a wrong sentence. The disclaimer is one sentence on the Connect screen and one in Settings "Your AI", never under a block and never on launch (DESIGN-AI.md:221).

**One sidebar in both shells, one Back, no right-hand strip links.** Rows are places; tapping a row resets the stack. Back is for detours. The strip keeps the brand, Back and the title; "Details", "Settings" and "‹ Check-up" leave the strips. The chat and the walk-through are two sidebar rows, so the strip's mode link ("Step by step" / "Chat") goes too. Rests on DESIGN-WATCH-WINDOW.md:26 (no icon-only control) and the owner's words. The expert list is renamed "All checks" in the sidebar, the page head and the Back label, because "findings" is the first word on the guided banned list (packages/core/src/guided/words.ts:2) and the sidebar now sits beside guided screens.

**The licence pill shows only when licensed.** A standing "Free" button beside every guided screen is a paywall surface (DESIGN-AI-PRESENCE.md:35, DESIGN-WATCH-WINDOW.md:21). Settings keeps `FREE_LINE` and `PAID_LINE`.

**Code blocks are an expert-shell element.** The Finding detail shows `fix.commands` by default in a `CodeBlock`; the Developer-mode gate on display text was a product choice (DESIGN-V02.md:227), not a boundary. No block on any guided screen: "command", "Terminal", "sudo" and "SSH" are banned there (words.ts:2), and `WhatWillRun.tsx` and `PassphraseSheet.tsx` keep their plain `<code>` lines (they show Rust plan lines the app runs, not lines to type).

**The copy budget becomes tests.** Caps per field in core and desktop tests, with the cut list landing in the same commits, because a cut without a test grows back. The model caps are the in-flight numbers (reply 500, explain fields 240, summary 300 validated and 240 prompted).

**The wide layout keeps the in-flight rule.** The expert boxes fill the content column; a finding's cards keep one 820 px measure; the guided column stays 560 px and centres in the area right of the sidebar. The owner's screenshot (the column left of centre) is docs/QA-REPORT.md:509 item 5, fixed in a963e86 at 00:49 on 18 October; on the current tree the column is centred to the pixel at 1100, 1512, 2000 and 3024 (qa/scratch/wide-measure.ts). No centred cap, no column growth, no `maxWidth` in tauri.conf.json.

**Full Disk Access needs copy, not code.** "orbit" is another app. The dev build is a bare binary and macOS credits Terminal; the bundle gets its own row. The permission probe already runs before the pane opens (capabilities.rs `probe()` on every Settings visit and during the permission step), so no probe-then-open change.

---

## 1. Code blocks (TASKS row 27)

### What the person sees

Finding detail, inside the fix card, after the Steps list and before the verify line, for every fix with `commands.length > 0`. For TL-MAC-029:

```
Steps
1. Run the line under Step 1 for each key. It asks for the old passphrase (Return if none), then a new one twice.
   ┌──────────────────────────────────────────────────────────┐
   │ ssh-keygen -p -f '/Users/you/.ssh/id_ed25519'     [Copy] │
   │ Asks you to type                                          │
   └──────────────────────────────────────────────────────────┘
2. Pick a passphrase you can remember; a few unrelated words works well.
3. To stop typing it every time, run the line under Step 3 once per key.
   ┌──────────────────────────────────────────────────────────┐
   │ ssh-add --apple-use-keychain '/Users/you/.ssh/id_ed25519' │
   │                                                   [Copy]  │
   └──────────────────────────────────────────────────────────┘
```

- A block is `figure.code-block` holding one `pre > code` per rendered line on `--bg-inset` in `--fg` (11.96:1 light, 10.24:1 dark, styles/CONTRAST.md:13, :138), hairline border, `--radius-sm`, `white-space: pre-wrap; overflow-wrap: anywhere`, the existing `CopyButton` at the right of each line, and a caption line under a line when its flags say so: "Needs your password" (`needsAdmin`; the rendered text keeps the `sudo ` prefix from app/placeholders.ts:18-21) and "Asks you to type" (`interactive`). Both captions are a word plus an icon (lock, keyboard).
- A command that names a step (`FixCommand.step`) renders directly under that `<li>`; one line per matching path-evidence entry (placeholders.ts:27-50 unchanged), so two keys give two lines under Step 1. A command with no step renders after the list under the label "In Terminal" (the expert shell may say Terminal).
- For in_app fixes the steps, the path and the blocks keep folding under `<details class="fix-manual">` "Do it in ... instead" (FixCard.tsx:128-140). The block is open on the page for manual and deep_link fixes only, which are the ones a person must do by hand.
- The hints `TERMINAL_HINT` and `TERMINAL_ONLY_HINT` (FixCard.tsx:15-18, :239), `needsTerminalHint` and `MENTIONS_COMMAND` (:12-30) go. The Settings switch "Show Terminal commands next to fixes" (screens/Settings.tsx:457) goes; `developer.showCommands` is deleted from `DeveloperSettings` (settings/index.ts:27, :81, :168); `parseSettings` reads named keys with `pickBoolean`, so an old stored key is dropped. `developer.showPlanExpanded` stays for the fix sheet.
- The fix sheet's "What will run" disclosure (components/FixSheet.tsx:192-200) draws Rust's plan lines in the same `CodeBlock` with `copy: false` and the privilege word as the caption. `WhatWillRun.tsx` and `PassphraseSheet.tsx` are unchanged.

Type token: `--text-code: 400 13px/1.6 var(--mono)` in styles/tokens.css beside `--text-mono` (:18, 12 px, kept for evidence cells). Recorded in docs/DESIGN-MINERAL.md section 2, which has no monospace entry.

### Catalogue edits (Session A, packages/core/src/rules/macos)

Commands leave the prose; steps point at the block by step number. Every edit is also a section 4 cut.

- `FixCommand` gains `readonly step?: number` (1-based, the step the line belongs to; absent means after the list), packages/core/src/domain/finding.ts:93-101. Optional, so the rules without a step need no edit.
- tl-mac-029.ts:66-69: three steps as drawn above; `commands` is `ssh-keygen -p -f {path}` with `step: 1` (one entry per key kind as today, appliesTo unchanged) and a new `ssh-add --apple-use-keychain {path}` with `step: 3`, `needsAdmin: false`, `interactive: false`. The PEM note becomes the one sentence under the block: "Older .pem keys need -m PEM on the Step 1 line." as the step-1 line's `caption` (see the type below), authored, shown when a `pemKeyPath` evidence entry exists. `fix-copy.ts:82-83` `SSH_ADD_NOTE` is deleted.
- tl-mac-030.ts:49-50: "the first command" and "the second command" become "the line under Step 1" and "the line under Step 2", with `step: 1` and `step: 2` on the two entries.
- tl-mac-005.ts:30-34: three steps: "Shut the Mac down, then hold the power button until Options appears and choose Continue." / "In Recovery, open Utilities, then Terminal, and run the line below." / "Restart from the Apple menu." `commands` gains `{ program: "csrutil", args: ["enable"], needsAdmin: false, interactive: false, appliesTo: null, step: 2 }`. `appliesTo` is never used as a flag.
- tl-mac-031.ts:46 step 3 (498 characters) becomes "For a tool's own config file, keep the line and swap the secret for a short-lived one." (85). The per-tool recipe (aws, npm, docker, gh) is dropped; it is not a program plus literal arguments. Step 5 becomes "Run the line under Step 5 so only you can read the file." with `commands: [{ program: "chmod", args: ["600", "{path}"], needsAdmin: false, interactive: false, appliesTo: "hitPath", step: 5 }]`.
- tl-mac-017.ts:34: "from Terminal with the pwpolicy tool" is deleted with its step; the remaining steps say an administrator can set the minimum in System Settings and the rule stays `review` and manual (see the decisions).
- tl-mac-018.ts step 3 is unchanged ("listen on 127.0.0.1 only" is not a command).

`MACOS_CATALOG_VERSION` (packages/core/src/rules/macos/index.ts:43) bumps once for the whole iteration, with section 4; packages/core/fixtures/fix-catalog.json regenerates.

### Contracts

```ts
// apps/desktop/src/components/CodeBlock.tsx (Session A)
export interface CodeLine {
  readonly text: string;
  readonly privilege: "admin" | "user";
  readonly interactive?: boolean;
  /** One authored sentence under the line, e.g. the PEM note. Never model text. */
  readonly caption?: string;
}
export function CodeBlock(props: { lines: readonly CodeLine[]; copy: boolean; subject?: string }): JSX.Element;
// DOM: figure.code-block > (pre > code.code-line)+ , button (CopyButton, aria-label "Copy command N") when copy, p.code-block-caption
```

FixCard maps `needsAdmin` to `privilege`; FixSheet passes `FixPlanLine.text` and `.privilege` with `copy: false`. `renderCommands` (app/placeholders.ts:25-56) keeps filling `{path}` from path-kind evidence of the same finding only; it returns the step number with each rendered line.

### Files

Session A: new components/CodeBlock.tsx and CodeBlock.test.tsx; components/FixCard.tsx and FixCard.test.ts (:72-100 rewritten); components/FixSheet.tsx:192-200; components/fix-copy.ts:82-83; screens/Settings.tsx:457 and screens.test.ts:1202; settings/index.ts:24-30, :81, :168 and settings/index.test.ts:30, :56, :103, :130 (the `showCommands` cases go); app/placeholders.ts (step passthrough); packages/core/src/domain/finding.ts (`step`); rules 005, 017, 029, 030, 031; packages/core/test/engine/catalog.test.ts (every `step` is within `steps.length`; no step text matches `/\b(ssh-keygen|ssh-add|csrutil|chmod|pwpolicy)\b/`); docs/DESIGN-V02.md:227 and :767; qa/harness.ts watch region. docs/DESIGN-MINERAL.md section 2 (the monospace entry) is B's, with the token in P1.
Session B: styles/tokens.css (`--text-code`), styles/components.css (new `.code-block`, `.code-line`, `.code-block-caption` rules added beside the old ones). B lands these first from this spec in one commit (P1); A builds on them. The old `.command-list` and `.command` rules (components.css:1109-1141) stay until P4, because FixCard.tsx and FixSheet.tsx render those classes until then; A deletes the two rules in the P4 commit with the component change, as a region-local edit of components.css agreed here (section 11).

### Tests and shots

- CodeBlock.test.tsx: one `pre > code` per line, text nodes only, a Copy button per line only when `copy`, the caption per flag, no button when `copy: false`.
- FixCard.test.ts: the block renders without Developer mode; a command with `step: 2` sits inside the second `<li>`; a command without a step sits after the list under "In Terminal"; the hint strings are gone.
- Harness, Session A watch region: `finding-ssh-keys` (TL-MAC-029 on the dev-machine fixture, the fold opened, two blocks) and `finding-sip` (TL-MAC-005, block open), 1100x760 and 900x600, light and dark; `fix-sheet-what-will-run` with Developer mode on. No shot covers the block today (harness.ts:279-310).
- docs/QA-REPORT.md: one appended entry.

### Security model

No boundary moves. SECURITY-MODEL.md:233 ("What can never happen", "The displayed `fix.commands` text (the Developer-mode copy buttons) is never executed") gains one sentence: "The command block is shown without Developer mode; the Copy button copies the display text, which never reaches the engine." :86 ("Fix commands are text"; a copy button is allowed; `{path}` only from path evidence) and :178 ("Rendering: model text becomes React text nodes"; model text is never a code block; `ModelText` renders `<p>` only) are unchanged. README: no sentence gates the command block on Developer mode (the "In-app fixes" paragraph at :89, "the commands it will run", describes the sheet), so nothing is deleted there.

---

## 2. Let an agent do the manual fixes (TASKS row 28)

### What the person sees

One chip on the chat opening, "Do it for me" (12 characters), replacing both "Do them all" and "Fix what you can" (chips.ts:132-134). It draws the recipe card of section 8 with every row ticked and no model call; on settle the walk through the remaining cards continues as "Do them all" does today (controller.ts:691-702, :601-619). A typed "fix everything" goes to the model, which answers with a `fix_recipe`; the card is the same.

The recipe card's foot says what the agent cannot do, in one line: "The rest come one at a time." (28 characters, 1.00) when a share, a passphrase or a System Settings pane remains. Nothing is added to the end screen: "For a technical person" holds 029 and 030, which the app can fix, so a line saying "I can't do these for you" there would be false.

### What the code does

Section 8's desktop list: the chip seeds the recipe card with every row ticked and no model call; the rest is section 8 "What the code does", Desktop (Session B).

### What the agent can and cannot cover, per rule (the honest list, after section 8's rows)

- One tap, one dialog (the recipe): 002, 003, 007, 008, 009, 011, 013, 015, 016, 019, 020, 021, 030, 033, and the new 032 and 034. Sixteen.
- One tap each, after the recipe: 022 (a share from the evidence), 029 (a passphrase the person types).
- One tap each, from the finding's own page only (expert, phase 2 below): 024 (an orphan start-up item, moved aside), 025 (a login item, removed when its name binds; otherwise the Login Items pane) and 017 (a 15-character minimum, undone on the same page; docs/DESIGN-FIX-017.md section 12).
- Show me where (a pane opens, the app watches): 001, 004, 006, 010, 012, 014, 018, 023, 026, 027.
- Nobody can do from an app: 005 (Recovery), 028, 031, 035, 036. These stay "Things I left alone" and "For a technical person" on the end screen, each row opening the detail with its code block.

### Contracts

Section 8's contracts 1 to 3; nothing of its own.

### Files, copy, tests

Shared with section 8. This section adds: `CHIPS.doItForMe` "Do it for me" in guided/copy.ts (B's region); `ChipId` loses `do_them_all` and `fix_what_you_can` and gains `do_it_for_me` (chips.ts, controller.ts; the walk code stays as the recipe's continuation); `ACTIVITY.recipe.rest` "The rest come one at a time."; harness.ts:2750 (four chips become three) and the useChat tests that name the two old chips (:665, :856, :991, :1019, :1550, :1651). docs/DESIGN-AGENT.md section 1 gains a paragraph "What an agent can do here" with the four groups above. docs/DESIGN-AI.md:256 ("using the AI to decide what to fix" under Not chosen) is amended: the plan stays a pure function; a recipe is a model-proposed selection of the plan's own ids, validated by the app, run only on the person's tap.

### Security model

No change to SECURITY-MODEL.md beyond section 8's sentences. The refusals above are recorded in DESIGN-AGENT.md, not as new allowances.

---

## 3. Full Disk Access and "orbit" (TASKS row 29)

### What the person sees

- `DEV_BUILD_FDA_COPY` (Settings.tsx:83, 160 characters) becomes the one sentence "This is a test build, so it is not listed." (42, 1.10). The guided permission step imports the same constant (PermissionStep.tsx:2, :21), so the guided screen carries that sentence and nothing else; no pnpm script name on a guided screen.
- Settings > Permissions, under the Full Disk Access row when `capabilities.bundled === false` (Settings.tsx:243): the constant, then a second `<small>` from a module-local literal in Settings.tsx (not exported): "Build the app (pnpm desktop:app) and switch Talos Labs on, or add the app that launched it with +." The Settings pane is the expert shell, so the script name may sit there; the responsible-app rule is explained in docs/DEVELOPMENT.md, not in the app.
- Under the Full Disk Access row when bundled: a small line "Listed as Talos Labs." (21 characters, 1.50). This is the owner's confusion: looking for a row by another name.
- `PERMISSION.where` already reads "Find Talos Labs in the list and switch it on." (guided/copy.ts:109); no change.
- `PERMISSION_COPY.full_disk_access` (labels.ts:144) is cut in section 4.

### What the code does

Nothing new. `pnpm desktop` runs the bare binary apps/desktop/src-tauri/target/debug/talos-desktop from Terminal, so TCC credits Terminal and never lists a Talos row; the bundle (productName "Talos Labs", identifier si.taloslabs.desktop) gets its own row once it asks; the probe already runs before the pane opens (capabilities.rs:48-66 through `check_capabilities` on every Settings visit and from useCapabilityPoll.ts:62 during the permission step). The pane deep link `x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles` (settings_pane.rs) is right.

A one-command bundled dev run: `pnpm desktop:app` = `tauri build --debug --bundles app` then `open src-tauri/target/debug/bundle/macos/Talos\ Labs.app` (the sidecar builds first through `beforeBuildCommand`, tauri.conf.json:9). docs/DEVELOPMENT.md "TCC permissions in development" (:254-275) gets one paragraph: the orbit question, the responsible-app rule, that granting Terminal extends the grant to everything Terminal runs, that an unsigned bundle may lose its grant after a rebuild.

### Contracts

None. `DEV_BUILD_FDA_COPY` stays the one export of Settings.tsx that the guided step reads; the pnpm line is a module-local literal.

### Files

Session A: screens/Settings.tsx:83 and :243 (the constant, the local literal and the "Listed as Talos Labs." line), apps/desktop/package.json (`desktop:app`), docs/DEVELOPMENT.md, app/demo-boot.ts (no change: `bundled=0` is already parsed at :296), qa/harness.ts watch region.

### Tests and shots

- screens.test.ts:33 and PermissionStep.test.ts:46-62 pin the imported constant, not a literal; they pass unchanged. screens.test.ts gains one assertion that the pnpm line renders in Settings and PermissionStep.test.ts one that it does not render on the guided step.
- Harness: new `settings-permissions-dev` with `bundled=0` (the two lines); the existing settings shots re-baseline for the "Listed as Talos Labs." line.
- Real Mac only: the "Talos Labs" row appearing for the bundle.

### Security model

One sentence under "Known limits" (SECURITY-MODEL.md:321): "On a development build Full Disk Access belongs to Terminal, the responsible app; only the bundled app gets its own row." README "Known limitations in unsigned builds" (:181) gains the same sentence.

---

## 4. Shorter copy: the budget and the cut list (TASKS row 30)

### What the person sees

The 014 and 029 details, as drawn at the end of the cut list: three steps each, two code blocks on 029, a two-sentence explanation on 014.

### What the code does

The caps as tests: every row of the table below is an assertion in the named test file, and each cut lands in the same commit as its pin.

### The budget, held by tests

The verbosity is catalogue text, not guided copy: the ten longest person-facing strings are rule explanations and steps (540 down to 330 characters, packages/core/src/rules/macos); guided fixed strings average 44 characters. The budget:

| field | cap | test |
|---|---|---|
| guided.headline | 60, no trailing stop (unchanged), target 45 | packages/core/test/engine/guided-strings.test.ts:56 |
| guided.why | 90, one sentence, 1.6 | guided-strings.test.ts:57 (was 110) |
| guided.done | 50, one sentence, starts "Done." | guided-strings (new) |
| guided.where | 90, at most two sentences; counter exempt (DESIGN-WATCH.md:268) | guided-strings (new) |
| rule.explanation | 240, at most two sentences, no sentence over 120; one named exception (031, three sentences for the privacy claim) | packages/core/test/engine/catalog.test.ts:71-74 (new assertions) |
| fix.summary | 70, one sentence, 1.6 with the label exemption | catalog.test.ts (new) |
| fix.steps | at most 3, each 110, at most two sentences, no command text; outside `GUIDED_BANNED_WORDS` and outside the 1.6 counter (see below) | catalog.test.ts (new; :126-131 already pins "no step spells out a program") |
| fix.verify | 80, one sentence | catalog.test.ts (new) |
| fix.reversible, confirmTitle | 80, 40 | catalog.test.ts (new) |
| a guided screen | one headline, at most two authored sentences, 160 characters of body, no sentence over 80; the meta line under the primary is exempt | apps/desktop/src/guided/copy.test.ts (a walk over every `body`, `lead`, `sub` key) and the step component tests |
| fixed app bodies in labels.ts and screens/*.tsx | 120, two sentences, no sentence over 80 | new apps/desktop/src/app/labels.test.ts over the exported string tables and a named list of screen constants |
| model checkup summary | 300 validated, 240 prompted (in the tree) | packages/core/test/explainer |
| model whyItMattersForYou, whatCouldHappen | 240 each (in the tree) | same |
| model chat reply | 500 (in the tree); `readReply` rejects the answer as today | same |

`fix.steps` and the expert block label "In Terminal" are expert-shell text, outside `GUIDED_BANNED_WORDS` (packages/core/src/guided/words.ts:1 scopes the list to guided screens; packages/core/test/engine/catalog.test.ts:102-112 checks steps for "command" and "Terminal" only on rules with a `settingsPath` and commands) and outside the 1.6 counter: the 005 step 2 of section 1 scores 1.91 and stays. The guided shell never draws a step.

Primaries 28, chips 25 and the 1.6 counter are unchanged. The label exemption for the counter is one export in packages/core/src/guided/words.ts, `PRODUCT_LABELS`, the union of docs/DESIGN-V03.md:530's list and: System Integrity Protection, Apple Intelligence, FileVault, Gatekeeper, Remote Management, Remote Login, Screen Sharing, Internet Sharing, AirDrop, Time Machine. Both counters (copy.test.ts and catalog.test.ts) strip these before counting; the catalog test imports the export so the lists cannot drift.

### The cut list

Every replacement was scored on 2026-10-18 with `syllablesPerWord` from apps/desktop/src/guided/copy.test.ts:22 and the banned list; the counts below were re-run against that function on the same day, and each session re-scores its strings with it before the commit. Session B (guided/copy.ts, its blocks):

- :14 NOT_ANTIVIRUS (197, four sentences) → "I'm not antivirus. I watch your settings and what starts on its own, never your files." (86, 1.38)
- :22 WELCOME.reads (97, 2.08) → "Your disk lock, firewall, updates, screen lock, what you share and your browser add-ons." (88, 1.43)
- :23 WELCOME.neverReads (111, 2.00) → "Your files, photos, messages, passwords, or what you type." (58, 1.56)
- :105 PERMISSION.body (101) → "Flip one switch in macOS so I can read your browser add-ons. I read nothing else." (81, 1.25)
- :127 CONNECT.body (147) → "It explains what I find from a short summary, never your files, passwords or your Mac's name." (93, 1.35); the disclaimer of section 6 is a meta line, not part of the body
- :170-171 EXPLAIN.notConnected and notConnectedApple → one string "Your own AI can explain each of these. Nothing to install, no extra cost." (73, 1.29)
- :278 FISHY.disconnect.body (156) → "I'll turn Wi-Fi off, and you can turn it back on from here. Experts say do this first." (86, 1.11); :279 bodyWired (132) → "Unplug the network cable, then I'll block all incoming connections. Some things may stop for now." (97, 1.44)
- :423 WATCH_SETTINGS.startAtLoginDescription (98) → "Adds Talos Labs to Allow in the Background. You can switch it off there too." (76, 1.20)
- :436 COVERAGE.intro → "I look at these every {interval} from the menu bar and compare with last time." (78, 1.40)
- :511 ACCEPT.offer (81, three sentences) → "I can stop asking about this. It still counts against the score." (64, 1.25)
- :578 ACTIVITY.plan.lead (108) → "I'll go one at a time. Each fix is one tap, and macOS may ask for your password." (80, 1.11)
- :705 CHAT.accepted (91, three sentences) → "OK, I'll leave this one alone. You can change that in Settings." (63)
- The fix step body (guided/screens/FixStep.tsx:33-35): `guided.why` only; `FIX.canFix` goes (the primary verb already says the app will do it); the meta line keeps its branch, `FIX.password` → "macOS will ask for your password." and `FIX.noPassword` as today. The show step body (ShowStep.tsx:71) stays why + SHOW.lead.

Session A (labels.ts bodies, screens):

- labels.ts:132 SOCKET_TABLE_COPY (164) → "This build is not signed, so macOS hides the network list from it. Signed releases do not have this limit." (106, 1.40)
- labels.ts:144 PERMISSION_COPY.full_disk_access (171) → "Talos Labs needs Full Disk Access to read browser add-ons. Switch it on in the list, then check again." (102, 1.26)
- labels.ts:148 PERMISSION_COPY.automation (190, 1.77) → "Talos Labs needs to ask System Events for your login items. Allow it, then check again." (87, 1.44)
- labels.ts:339 AI_UNAVAILABLE_COPY.model_not_ready (114) → "Apple Intelligence is still loading. Keep the Mac plugged in and on Wi-Fi." (74, 1.54 raw, 1.27 once `PRODUCT_LABELS` strips the name)
- labels.ts:390 YOUR_AI.sentence (174) → "Your AI gets a short summary of the results and how you use your Mac. Never file names, passwords or your Mac's name." (as built; the profile answers are named because the payload carries them)
- labels.ts:413 PRIVACY_SENTENCE_REMOTE (155) → "Your files never leave this Mac. A connected AI gets a short summary and nothing else." (as built)
- Settings.tsx:77 PAID_LINE (98) → "A licence adds every fix, Check again and the menu bar watch." (61); :83 as section 3
- Welcome.tsx:7 (180) → "Talos Labs reads your Mac's security settings and shows you what to fix. It changes a setting only when you ask." (112, 1.38)
- FindingDetail.tsx:43 (115) → "This check could not run. The text below says what it looks for." (64); :192 (106) → "Three fixes are free. A licence unlocks every fix, Check again and the menu bar watch." (86); :320 (100) → "Checking one item again is in the full version. You can rescan from the Overview." (81)
- Overview.tsx:201 (121) → "Nothing could be checked, so there is no score yet. Grant the permissions below, then check again." (98); :47 (98) → "Some areas could not be checked, so the real score may be lower." (64)

Session A (catalogue; the DESIGN-V03.md section 6 table moves with every guided string):

- guided.where: tl-mac-014.ts:22 (132) → "Add a second admin account, log in as it, then untick the admin box on your own account." (88, 1.33); tl-mac-018.ts:43 (101) → "Turn on \"Block all incoming connections\" under Options, or quit the program in Details." (as built; the pointer to Details stays because the guided screen never names the program); tl-mac-001.ts:22 (98, three sentences) → "Click \"Turn On\" next to FileVault and write down the recovery key. Your Mac may restart." (88)
- guided.why: tl-mac-007.ts:19 (89) → "Updates close holes that bad software uses, and they are easy to forget." (72, 1.54); tl-mac-021.ts:20 (81) → "Remote Management hands your whole Mac to whoever has the key." (62, 1.55)
- explanation: tl-mac-035.ts:18 (540) → "macOS checks a downloaded app the first time it opens. An app in your Applications folder with no signature and no download mark was never checked. That is how bad software gets in by another route." (three short sentences, longest 95; recorded as the second named exception with 031, or the first two merged under 120 by A at build time); tl-mac-036.ts:16 (534) → "macOS keeps a few old switches that load extra code into every app or run a script at each login. None is set on a normal Mac; bad software uses them to hide and to come back after a restart." (191, 1.30); tl-mac-031.ts:30 (450) → "A start-up or tool config file holds what looks like a password or key. These files are plain text, so any program running as you can read them. Only the kind and line number were kept, never the value." (202, named exception). The other 17 over 240 (032, 033, 034, 028, 023, 014, 029, 004, 024, 017, 027, 018, 005, 030, 001, 016, 009): drop the third sentence, which in each case is the justification, not the fact. A writes each replacement into the PR description as a table (id, field, before, after, characters, counter) so the copy review happens on text, not on counts.
- steps: tl-mac-031.ts:46 and tl-mac-029.ts:66-69 as section 1; tl-mac-028.ts:36 step 3 (249) → "If a browser shows as not checked, give Talos Labs Full Disk Access and run the check-up again." (95); tl-mac-018.ts:59 step 1 (210) → "Find the program named in the evidence, or by its port number. If you do not use it, quit or uninstall it." (106); tl-mac-022.ts:33 step 3 (209) deleted, it describes a switch the check does not read; tl-mac-014.ts:30-33 four steps → "In Users & Groups, click Add Account, choose Administrator and set a strong password." (85) / "Log in as the new account, open the (i) next to your daily account and untick the admin box." (93, 1.32) / "Log back in to your daily account. macOS now asks for the admin password when something needs it." (97); tl-mac-001 and tl-mac-005 to three steps (005 as section 1).
- verify: tl-mac-027.ts:45 (121) → "Time Machine shows a backup within the last week." (49); 001, 033, 022, 036 to one sentence under 80.
- summaries over the counter: tl-mac-009.ts:25 (2.30) → "Let Apple's urgent fixes install on their own." (1.50); tl-mac-008.ts:25 (2.29) → "Let macOS updates install on their own." (1.57); tl-mac-007.ts:25 (2.00) → "Let your Mac fetch updates on its own." (1.25); the other 18 over 1.6 on the same pattern, in the same PR table; 005 keeps "System Integrity Protection" by the label exemption.
- 032 and 034 take their new in_app strings in section 8.

The two screens in the owner's screenshots: the 014 detail goes from four steps (73 words) and a 56-word explanation to three steps (52 words) and a two-sentence explanation; the 029 detail goes from four steps with commands inline to three steps and two code blocks.

### Files

Session A: the rule files above, packages/core/src/guided/words.ts (`PRODUCT_LABELS`), packages/core/test/engine/{guided-strings,catalog}.test.ts, app/labels.ts (A's bodies), new app/labels.test.ts, screens/{Settings,Welcome,FindingDetail,Overview}.tsx, docs/DESIGN-V03.md section 6, docs/DEVELOPMENT.md:175-177.
Session B: guided/copy.ts (B's blocks), copy.test.ts (every verbatim `toBe` pin moves with its string, and the new screen walk), guided/screens/FixStep.tsx, docs/DESIGN-WATCH.md:268 (the guided-screen budget applies to every guided screen), docs/DESIGN-AI-PRESENCE.md:68 and :114 (the caps as in the tree).

### Contracts

packages/core/fixtures/watch-cases.json headlines, notifyTail and status words are frozen across TypeScript and Rust (copy.test.ts:145-150) and are not in the cut list. DESIGN-WARMTH.md section 6d's urgency sentence "<headline>. That is the biggest risk left." means every cut headline still reads as a sentence. The chat opening (chat/reduce.ts:155-183) is composed from PLAN, END and the first card, so A's catalogue cuts change it without B touching src/chat.

### Tests and shots

The caps as listed; each fails today on the named strings and passes after the cuts. No new shot; every finding and guided shot re-baselines. docs/QA-REPORT.md gains the before and after counts (steps mean 16.8 words, explanations mean 296 characters).

### Security model

Boundary 3 "The checkup task" (:171, "The readings add a sixth task"): "over 600 characters" → "over 300 characters", in A's P9 catalogue commit (region-local). Nothing else; a rejected model answer falls back to authored copy as designed. Steps that name paths or tools stay authored (SECURITY-MODEL.md: the model never writes steps).

---

## 5. The wide layout (TASKS row 31)

### What the person sees

Two rules, both already partly in the tree:

1. Guided shell: the 560 px column centres in the area right of the sidebar (section 7). At 1512x900 the column spans x = 220 + 366 = 586 to 1146; at the 900 px minimum window 220 + 42 + 560 + 42 = 864 leaves 36 px. The spiral band stays clipped inside `.content` at its top right (base.css:278-290); the horizon stays full-bleed. The strip's right-hand links go (section 7), so nothing is pinned to the window's right edge beside the column.
2. Expert shell: the boxes fill the content column (the in-flight `screens.css` wide region: `.expert-grid`, `.findings-layout` `max-width: none`; `.expert-head` uncapped), and a finding's cards keep one readable measure (`.detail { --expert-measure: 820px }`). Settings keeps its 740 px measure: its rows already stretch to the right edge, so a wider column would only lengthen the lines (agreed 2026-10-18).

Not done, and why: a centred 920 or 960 px cap (two proposals) would overwrite the in-flight rule and re-baseline the 1100x760 finding shots a second time; a growing guided column raises the line to about 85 characters; a second column on the end screen adds a reading order; a `maxWidth` on the window fights full screen.

### What the code does

- base.css:257-260: the `.guided-shell` override `left: 0` on the canvas gradient and grain is deleted; both layers start at `var(--sidebar-width)` in both shells (base.css:233-241).
- guided.css:28-31: `.guided-shell` takes the expert grid `grid-template-columns: var(--sidebar-width) minmax(0, 1fr)` (one shared `.shell-body` rule in base.css).
- `assertWide(page, width, "guided")` (harness.ts, in the tree) recomputes the want as `220 + (width - 220 - 560) / 2`; `chat-wide` (harness.ts:3625-3647) the same. The five wide shots in qa/README.md "Wide windows" (`expert-wide`, `guided-wide`, `coverage-wide`, `chat-wide`, `daily-wide`) keep their `Shot.size` overrides; `SIZES` is unchanged.
- docs/DESIGN-V03.md:275 and :502 (the column centres in the content area right of the sidebar), docs/DESIGN-MINERAL.md:112 ("left-aligned" → "left-aligned, filling the content column; a finding's cards at the 820 px measure").

### Contracts

The `assertWide` want: `220 + (width - 220 - 560) / 2` for the guided and chat shots, the content column for the expert shots (section 9).

### Files

Session B: styles/base.css, styles/guided.css, qa/harness.ts (`assertWide` want, chat and guided regions), qa/README.md, docs/DESIGN-V03.md, docs/DESIGN-MINERAL.md. Session A: nothing.

### Tests and shots

The five wide shots re-baseline after section 7 (the sidebar). `assertWide` keeps its three checks: the column's left edge within 2 px of the want, `.content.scrollWidth <= clientWidth + 1`, `document.scrollWidth <= width`. A real-Mac check at 1512 and 3024 on the current tree is in section 13.

### Security model

None.

---

## 6. The disclaimer replaces the badge (TASKS row 32)

### What the person sees

No model block carries "Written by X. Not verified." anywhere. What marks a model block: the 2 px left rule on `div.guided-model` (DESIGN-AI-PRESENCE.md:56) and, for screen readers, a visually hidden span with the provider's name ("ChatGPT", "Claude", "Apple Intelligence") inside each block. On the two surfaces without the rule the provider's name alone is the trailing meta word: the watch window's reason line reads "{reason} ChatGPT" (short name from a new `MODEL_MARK_NAMES` table, no verdict word, no badge), the fishy experts' Details line reads the name or `DECIDED_BY_APP` as today. `PROVIDER_NAMES` already exists in labels.ts:303 (apple "On this Mac", chatgpt "ChatGPT", claude_plan "Claude", claude "Claude API key", ollama "Local Ollama") and is read by screens/Settings.tsx:464 and screens.test.ts:1015 for the Your AI name row; it keeps those values. The mark needs the model's name, not the route's ("Apple Intelligence", never "On this Mac" or "Claude API key"), so the hidden span and the watch line read a second table. The saved write-up keeps the bare quote marker already in the tree ("ChatGPT wrote this:").

Connect screen, choose stage (guided/ConnectScreen.tsx:54-130):

```
Which AI do you use?
It explains what I find from a short summary, never your files, passwords or your Mac's name.

[ ChatGPT        Plus or Pro ]
[ Claude         Pro or Max ]
[ On this Mac    Apple Intelligence, no account ]

No key to paste: it runs on the AI you pick, and I don't check what it writes.

            [ Connect ChatGPT ]
                 Not now
```

The disclaimer is `p.guided-meta.guided-connect-note` under the rows, outside the body budget of section 4, text only, no link, no button (the screen keeps one primary and one link, copy.test.ts:186-198). "No key to paste" is true for the three offered providers: the key field exists only under Developer mode (Settings.tsx:362 behind :455, DESIGN-AI.md:216) and the `claude` and `ollama` providers never reach the Connect screen (ConnectScreen.tsx:13). "I don't check what it writes" is the honest replacement for "Not verified": the validator checks shape and claims, never truth.

Settings "Your AI" (screens/YourAiSection.tsx:131): the cut `YOUR_AI.sentence` (section 4), then `YOUR_AI.disclaimer` as a second `p.muted`, rendered only when the provider is `chatgpt`, `claude_plan` or `apple`: "It runs on your own account, with no API key, and I don't check what it writes." (remote) / "It runs on this Mac, and I don't check what it writes." (apple). Nothing for `claude` (the key route) or `ollama`.

### What the code does

- Session B finishes the render sweep already in the tree: `GuidedModelBlock.tsx` and `ChatModel.tsx` add `<span className="visually-hidden">{MODEL_MARK_NAMES[provider]}</span>` as the first child; `ConnectScreen.tsx` draws `CONNECT.disclaimer`; chat.css:147-152 (`.chat-badge`) and :531-536, ai-guided.css:121-124 and components.css:1204-1211 (`.ai-card-foot`, styles are B's) are deleted.
- Session A: `fishy/DetailsDisclosure.tsx:56` reads `MODEL_MARK_NAMES[model.provider]` instead of `AI_BADGES` (the fishy flow is A's, agreed 2026-10-18); `WatchWindow.tsx:158-165` reads `MODEL_MARK_NAMES` instead of `AI_BADGES_SHORT`; `watch/height.ts:17` keeps its wrap allowance only for "Apple Intelligence"; `watch/copy.ts:48-52` `AI_BADGES_SHORT` is deleted; `labels.ts:318-327` `AI_BADGES` is deleted and `MODEL_MARK_NAMES: Readonly<Record<ExplainerProvider, string>>` added in its place (apple "Apple Intelligence", chatgpt "ChatGPT", claude_plan "Claude", claude "Claude", ollama "a local model"); `PROVIDER_NAMES` (labels.ts:303) is untouched, and so are its two readers; `YourAiSection.tsx:131` draws the disclaimer by provider; `styles/watch.css:79-84` goes (one rule, agreed with B); README.md:133 follows the Settings sentence.

### Contracts

```ts
// apps/desktop/src/app/labels.ts (shared, A's region)
export const PROVIDER_NAMES: Readonly<Record<ExplainerProvider, string>>;   // exists at :303; the route's name for the Settings "Your AI" row; unchanged
export const MODEL_MARK_NAMES: Readonly<Record<ExplainerProvider, string>>; // new; the model's name for the hidden span (GuidedModelBlock, ChatModel), DetailsDisclosure and the watch line
export const YOUR_AI: { ...; disclaimer: { remote: string; apple: string } };
// apps/desktop/src/guided/copy.ts (B's region)
export const CONNECT: { ...; disclaimer: string };
```

Order: A adds `MODEL_MARK_NAMES` first (one line in labels.ts, the badge tables still present), then B's render edits, then A's deletion of `AI_BADGES` and `AI_BADGES_SHORT` and the watch edit the same day. Two tests still import `AI_BADGES`: apps/desktop/src/guided/copy.test.ts:7 (asserted at :54-55, a shared file) and apps/desktop/src/guided/FishyFlow.test.tsx:7 (asserted at :351, A's); A moves both to `MODEL_MARK_NAMES` in the deletion commit, as region-local edits, so tsc and vitest never go red. `GuidedModelBlock` and `ChatModel` keep their `provider` prop for the hidden span and `data-provider`.

### Files

Session B: components/GuidedModelBlock.tsx, chat/ChatModel.tsx, guided/ConnectScreen.tsx, guided/copy.ts (CONNECT), copy.test.ts, styles/chat.css, styles/ai-guided.css, GuidedModelBlock.test.tsx, ChatModel.test.tsx, styles/components.css:1204-1211 (`.ai-card-foot`), the harness badge constants and helpers (harness.ts:2583-2584, :3367-3368, :674-690, :2670-2673, :3394-3398 and the inline checks at :360, :1068, :1318, :1523, :1534, :1731-1733, :2652, :2772, :2780, :2953, :3707), docs/SECURITY-MODEL.md:122 and :178 (region-local), docs/DESIGN-AI.md:219, docs/DESIGN-AI-PRESENCE.md:32 and :356-360, docs/DESIGN-AGENT.md:290.
Session A: watch/WatchWindow.tsx, watch/copy.ts, watch/height.ts, watch/WatchWindow.test.tsx:172-190, :478, :564, watch/copy.test.ts:79, :115-120, guided/fishy/DetailsDisclosure.tsx and FishyFlow.test.tsx:351, app/labels.ts:318-327 (`AI_BADGES` → `MODEL_MARK_NAMES`) and :390, screens/YourAiSection.tsx and its test, styles/watch.css:79-84 (one rule, agreed with B), docs/SECURITY-MODEL.md:183 (region-local), README.md:133.

### Tests and shots

- copy.test.ts: `CONNECT.disclaimer` walked under the banned list, 1.6 and the never-words; a new assertion that no exported string in copy.ts, labels.ts or watch/copy.ts contains "Not verified" or "Written by".
- Harness: one `assertModelMark(page)` replaces the deleted badge asserts: every `div.guided-model` holds a visually hidden provider name; every `p.guided-model-line` in the watch window ends with a provider name; `connect-choose` asserts the disclaimer is a `p` above the fold at 900x600; `settings-your-ai` asserts the two sentences for a remote provider and the Apple line for `apple`.
- Unit: ConnectScreen renders the disclaimer as text with no control; YourAiSection renders it per provider and not for `claude`; WatchWindow.test.tsx pins the name word; the height test re-runs.

### Security model

SECURITY-MODEL.md:122 ("On-device AI sidecar", "Streaming: partial values are rendered as text nodes only, labelled") → "partials are rendered as text nodes under the 2 px model rule, with the provider's name as hidden text". :178 ("Injection defences", "Rendering: model text becomes React text nodes") → "The card carries the provider's name as an accessible text node and the 2 px model rule; no markdown, no HTML, no links, no copy button." :183 (the owner-decision paragraph, "The watch window's short badge stays until its own pass") → "The watch window's reason line ends with the provider's name from `MODEL_MARK_NAMES`; no badge anywhere." :230 ("What can never happen", "Model output is text in a labelled card") → "Model output is text in a marked card". Every validator stays; model text still never becomes a control label (:180, "The model's text is never a control label"). README.md:133 (the "Your AI" section, the paragraph "Your check-up and your fixes never leave this Mac", which still says "Not verified"): the paragraph is the Settings sentence plus the disclaimer.

---

## 7. The sidebar and Back buttons (TASKS row 33)

### What the person sees

```
┌──────────┬────────────────────────────────────────────────────┐
│ ● ● ●    │ Talos Labs   ‹ Back   What I watch                 │  52 px strip (drag region)
├──────────┼────────────────────────────────────────────────────┤
│ Check-up │                                                    │
│ Chat     │             (the 560 px column, centred            │
│ Overview │              in this area)                         │
│ All checks│                                                   │
│          │                                                    │
│ Settings │                                                    │
│ Licensed │   (only when licensed)                             │
└──────────┴────────────────────────────────────────────────────┘
```

- The same `Sidebar` in both shells, 220 px, rows in this order: "Check-up" (the walk-through), "Chat" (when `showChat`, App.tsx:604-606, unchanged rule), "Overview", "All checks"; foot: "Settings" and the pill only when licensed, in the neutral pill colour (the rust accent is for actions, DESIGN-MINERAL.md:107). `aria-current="page"` on the active row. Dimmed and inert while a scan runs (Sidebar.tsx:33-35, unchanged). Hidden until `settings.onboarded`: the pre-onboarding welcome (App.tsx:466-481) keeps the strip only, so the first screen has one primary and nothing dead.
- The strip: brand, then "‹ Back" as `button.toolbar-back` when `router.canGoBack` (visible text always "Back", chevron `aria-hidden`, `aria-label` "Back to {label}" from `BACK_LABELS`), then the optional title. No right-hand link on any screen; while scanning, "Cancel" only (App.tsx:704-710, unchanged). The expert titlebar's `.top-actions` ("‹ Check-up", "Settings", App.tsx:657-678) goes; the guided strip's "Details" and "Settings" (GuidedShell.tsx:70-73) go; the mode links "Step by step" (ChatScreen.tsx:37) and "Chat" (Guided.tsx:21-33) go, because the two sidebar rows are those places. Coverage and week drop their strip "Back" link (CoverageScreen.tsx:174, WeekScreen.tsx:30). The finding's page-head "‹ Findings" (App.tsx:770-771) goes; the strip's Back serves it with the right label whatever the origin.
- The Findings page head (App.tsx:766) reads "All checks"; its empty state and the Overview button that opens it say the same word.

### What the code does

- `app/router.ts`: `canGoBack: boolean` (stack.length > 1), `previous: Route | null`, `root(route)` (stack becomes `[route]`, lastMove "navigate"), and `navigate` is a no-op when `routeKey(route) === routeKey(current)` (the key at App.tsx:680). No dedupe by name (it would strand `returnTo` flows: [guided, coverage] plus a root tap must not leave coverage with nothing under it; `root` resets the stack, which is what a row means). No cap needed once roots reset.
- The sidebar's `onSelect` calls `router.root(NAV_ROUTES[name])`; "Check-up" also calls `guided.toSteps()` and "Chat" calls `guided.toChat()` (the guided controller lives in the app context, DESIGN-V03.md:275, so the held phase survives a detour and a row tap picks the mode). `settings.guided.chatHome` only decides which root opens at launch. Everything else pushes: a finding from any list, Connect, the fishy flow, "What I watch", "Your week", a chat card's open_details. "Not now" on Connect and "Done" on the fishy flow still pop.
- Focus on a route change is unchanged (App.tsx:796-814): Back from a finding focuses the card it came from.
- `BACK_LABELS: Readonly<Record<RouteName, string>>` lives in app/labels.ts, not guided/copy.ts (copy.test.ts:47 walks every export of copy.ts against the banned list, and the label for the list page is "All checks" but the finding's own label is "Details"): guided "Check-up", chat "Chat", overview "Overview", findings "All checks", finding "Details", settings "Settings", connect "Connect", fishy "Something seems fishy", coverage "What I watch", week "Your week". `NAV_LABELS` beside it: checkup "Check-up", chat "Chat", overview "Overview", findings "All checks", settings "Settings". The `SidebarKey` and `NavKey` keys stay `findings` (icons.ts:67, App.tsx:64-70); only the label changes.
- Layout: section 5's grid; `.guided-shell` and `.shell-expert` share `.shell-body`.
- Harness: `nav(page, label)` (harness.ts:153-157) maps "Findings" through `NAV_LABELS`, so the seventeen call sites in A's regions stay as they are; `back()` already clicks `button.toolbar-back` (:161-163).

### Contracts

```ts
// apps/desktop/src/app/router.ts (shared; B edits, A reviews)
export interface Router {
  readonly route: Route;
  readonly lastMove: RouteMove;
  readonly canGoBack: boolean;
  readonly previous: Route | null;
  navigate(route: Route): void;   // no-op when routeKey equals the current route's
  back(): void;
  replace(route: Route): void;
  root(route: Route): void;       // stack := [route]
}
// apps/desktop/src/app/labels.ts (shared; B's region for this iteration)
export const NAV_LABELS: Readonly<Record<SidebarKey, string>>;
export const BACK_LABELS: Readonly<Record<RouteName, string>>;
// apps/desktop/src/components/Sidebar.tsx (B)
Sidebar({ items, current, license, dimmed, onSelect })   // unchanged props; the pill draws only when license.status === "valid"
// apps/desktop/src/guided/GuidedShell.tsx (B)
GuidedShell({ title?, back?: { label: string; onClick } , children })   // strip `links` prop removed
```

A's screens draw no Back of their own and keep calling `navigate`. The Toolbar `back` prop (components/Toolbar.tsx:30) is no longer passed by RouteToolbar.

### Files

Session B: app/router.ts and router.test.ts; components/Sidebar.tsx and Sidebar.test.ts; components/Toolbar.tsx; guided/GuidedShell.tsx and GuidedShell.test.tsx:66-76; guided/shell.test.ts; chat/ChatScreen.tsx:37; guided/screens/Guided.tsx:21-33; guided/screens/CoverageScreen.tsx:174; daily/WeekScreen.tsx:30 (the one-line `strip` prop removal, A's file, carried in B's P2 commit as a region-local edit so tsc is never red between commits; section 11); App.tsx (the sidebar wiring :600-635, ExpertTitlebar :657-678, RouteToolbar :749-785, the finding back :770-771, the Findings head :766, the pre-onboarding branch :466-481); app/labels.ts (`NAV_LABELS`, `BACK_LABELS`, the two literals at App.tsx:609-610 move here); styles/base.css, guided.css, screens.css:4-13, components.css:122-149 and :322-372; qa/harness.ts (`nav()`, `chat-strip` :2753-2755, `guided-strip-step-by-step` :2847-2853, the round-trips :3021 and :3034-3036, `chat-from-sidebar` :316-328 inverted, `overview-with-checkup-row` :1124-1130, `coverage` :2278-2281, :2291, the week shots :3802 and :3818); App.test.ts:141-159; docs/DESIGN-V03.md:22, :262, :275, :277; docs/DESIGN-CHAT.md:16, :78-82; docs/DESIGN-CHAT-UI.md:21, :185-187; docs/DESIGN-DAILY.md:32, :137; docs/DESIGN-THREATS-V2.md section 4.
Session A: screens/Findings.tsx and Overview.tsx wherever the word "Findings" is a person-facing label (the literals compile either way, so they follow P2 in A's next commit).

### Tests and shots

- router.test.ts: `root` collapses the stack; `navigate` to the current route is a no-op; `canGoBack` false on a root and true after a push; `previous` is the route under the top; a finding opened twice from two origins; connect opened from the chat and left by "Not now".
- App.test.ts: the focus rules hold with the strip Back; the Back `aria-label` reads "Back to Overview" from the Overview and "Back to Chat" from the chat.
- GuidedShell.test.tsx: `aside.sidebar` with `nav[aria-label="Main"]` present once onboarded; no `.guided-strip-link`; Back present only with `canGoBack`.
- Sidebar.test.ts: five rows with Chat, four without; the pill only when licensed.
- Harness: `chat-strip` wants no link and no icon button; `chat-from-sidebar` requires `aside.sidebar` on the chat; the step-by-step round trips click the "Check-up" and "Chat" rows; `overview-with-checkup-row` drops the toolbar-back assertion; `coverage` asserts `.toolbar-back` above the fold; new `welcome-no-sidebar` (900x600, pre-onboarding), `finding-back-from-overview`, `finding-back-from-chat` (open a finding from each origin, assert the aria-label, click Back, assert the origin's h1 has focus), `guided-sidebar-900` (the column fits beside the sidebar at the minimum window). About 230 of the 307 shots re-baseline (every guided, chat, connect, fishy, coverage and week shot gains the sidebar; every expert shot loses the top-right links). `assertGuidedScreen` (harness.ts:650-657) is unchanged: it counts inside `main.guided` only.
- axe on every shot: the strip the one banner, the sidebar the one `nav`, `main.guided` or `main.screen-host` the one main.

### Security model

None. README "The check-up" (:9, the paragraph starting "The guided check-up is the home screen") gains one sentence: one sidebar in both shells, Back in the strip.

---

## 8. Recipes (TASKS row 34)

### What the person sees

The recipe card in the chat, the same DOM for the walk-through's batch step (guided/screens/BatchStep.tsx) minus the checkboxes there:

```
┌────────────────────────────────────────────────────┐
│ I can fix these now.                               │
│                                                    │
│  ☑ The firewall is off                             │
│  ☑ Updates are not automatic                       │
│  ☑ Anyone nearby can send you files                │
│  ☐ Remote Login is on                              │
│                                                    │
│  macOS asks for your password once.                │
│                                                    │
│              [ Fix these for me ]                  │
│                 Do these later                     │
│                                                    │
│  The rest come one at a time.                      │
└────────────────────────────────────────────────────┘
```

- Headline `RECIPE.title` "I can fix these now." (authored). Rows are `guided.headline` per id in `allowed.batch`, in the engine's order (admin first, catalogue order; drawn from the `items` order of `fix_preview_batch` once previewed, unordered set before), never model text. Each row is a checkbox: the model's `ruleIds` pre-ticked, the rest unticked; the app-derived recipe ("Do it for me", Apple Intelligence, plainOutput ChatGPT) ticks all. Ticks follow `stillAllowed`: a row whose id left `allowed.batch` (accepted, snoozed, fixed) disappears.
- The password line only when any ticked id has `needsPassword` in fix-catalog.json (`BATCH.password`, cut to one sentence in section 4); the batch card at cards.ts:188 takes the same branch.
- Primary `BATCH.button` "Fix these for me" (existing), link `BATCH.later` "Do these later" (existing). The count is in the row ticks, not in the button.
- Foot `ACTIVITY.recipe.rest` "The rest come one at a time." only when a `later` entry exists (022, 029, a show step). Locked ids are not rows; the lock card follows once no free step is left, as today (controller.ts:306-314). No "{k} more with a licence" line.
- While it runs, the rows take the activity states from `ACTIVITY.rows`; after the recheck each row shows done or failed as a word plus an icon.
- Developer mode: the fix sheet's "What will run" shows Rust's plan lines in a `CodeBlock` and, above them, the `RecipeDocument` JSON in a second `CodeBlock` with `copy: true`. That is the owner's JSON, inspectable, never editable, never on disk.

The model's one-line reasons are its reply above the card, as prose.

### What the code does

Core (one commit, Session A, because the schema triplet and the parity test cannot be split across sessions):

- `INTENT_KINDS` gains `"fix_recipe"` (packages/core/src/chat/intents.ts:5-22) and `INTENT_KINDS_WITHOUT_RULE` lists it; `ChatIntent` gains `readonly ruleIds?: readonly RuleId[] | null`. `CARD_KIND_FOR` in packages/core/src/chat/transcript.ts:29 is an exhaustive `Record<IntentKind, ChatCardKind | null>`, so the same commit adds the row `fix_recipe: "batch"` there (B's file, region-local, section 11); without it tsc is red.
- `INTENT` in packages/core/src/explainer/schemas.ts:91-101 gains `ruleIds: { type: ["array", "null"], maxItems: 16, items: { type: "string", minLength: 1, maxLength: 32 } }`, listed in `required` (flat, closed, no `anyOf`; `strictSchema` strips the length keywords for ChatGPT; Claude Code takes the same JSON through `--json-schema`; the Swift on-device chat is the ask shape and has no intent type).
- `ai::schemas::CHAT` (apps/desktop/src-tauri/src/ai/schemas.rs:17) mirrors the line; packages/core/fixtures/explainer-schemas.json regenerates; apps/desktop/src-tauri/tests/explainer_schemas_contract.rs holds.
- `buildAllowed` (packages/core/src/chat/allowed.ts:85-95) pushes `fix_recipe` with `fix_rule` and `fix_batch` when `scanReady`; `ONE_EACH` lists it; `toAllowedInput` serialises it.
- `readIntent` (explainer/validate.ts:263-288), the `fix_recipe` branch: `ruleIds` must be an array; each id must match `SAFE_STRING_PATTERN`, exist in the report, and be in `allowed.batch` or `allowed.fix`; ids in `allowed.fix` whose fix-catalog.json row has `choice !== "none"` or `passphrase` are returned as `later` with the reason from the row (`needs_choice`, `needs_passphrase`); a choice-free `allowed.fix` id (the single-batchable case, plan.ts:148-152) joins the recipe; a locked id moves to `locked` as today; duplicates drop; anything else drops per entry, never the reply; an empty list after filtering drops the intent. When a `fix_recipe` is kept, `fix_batch` and any `fix_rule` naming one of its ids are dropped (the rule at :201-205 extended).
- `stillAllowed` (allowed.ts:150-160) gains a `fix_recipe` branch: true when `ruleIds ∩ allowed.batch` is non-empty.
- New packages/core/src/chat/recipe.ts: `RecipeDocument` and `buildRecipe(plan, allowed, report, intent | null): RecipeDocument`, deriving `version` (1), `reportId` (`report.reportId`), `source` (`"model"` when an intent is given, `"app"` otherwise), `run` (ticked ids in `allowed.batch`), `later` (plan order, reason by step kind: a fix step with a choice gives `needs_choice`, with a passphrase `needs_passphrase`, a show step `settings_link`, the `permission:full_disk_access` step (packages/core/src/guided/plan.ts:38) `permission`), `locked` (`plan.locked`). `buildAllowed` subtracts ids whose rule passes in the held report (`rulePasses`), so a recipe run on 3 of 5 leaves `allowed.batch` with 2 without a plan rebuild; that edit is A's, in the same P7 commit as the `fix_recipe` push and the `stillAllowed` branch, so allowed.ts is touched once.
- The prompt (explainer/remote.ts:130-131) gains one sentence: "To fix several things at once, name one fix_recipe intent with ruleIds from allowed.batch and say in one short line each why you chose them; name no order."

Desktop (Session B):

- `cards.ts` `stepForIntent`: for `fix_recipe` return the plan's own batch step (id "batch") with `ruleIds` narrowed to the ticked ids; no synthetic step, so `doneStepIds`, `ofFloor` and `fixWhatYouCan`'s lookup are unchanged. The card stores `ruleIds` and the tick state; at the tap it rebuilds the step from `ticked ∩ allowed.batch` and marks the card stale with `CHAT.staleDone` when that set is empty.
- `runBatch.ts` already takes `step.ruleIds` (previewBatch then applyBatch); after `readBatchOutcome`, `chat-bridge.ts` narrows the plan's batch step through `core.setPhase` to the ids not yet fixed, so the card and `allowed.batch` shrink.
- The chip "Do it for me" (section 2) seeds the card with every row ticked; on settle `scheduleWalk` continues through `later` (controller.ts:322-334, :601-619), each card with its own primary and macOS's own dialog; the walk never calls `startStep`.
- `ChatCard.tsx` draws the checklist rows (`ul.recipe-list > li > label > input[type=checkbox]`); `guided/screens/BatchStep.tsx` reuses the list without checkboxes.

Rust (Session A): no engine change. `fix_preview_batch(rules)` rejects an unknown id (`not_in_catalog`), a non-batchable or duplicate id (`invalid_choice`), lands a precondition failure in `excluded`, and sorts admin first in catalogue order (batch.rs:169-200). The webview gate (`RULE_ID_PATTERN`, `MAX_BATCH_RULES` 32, tauri-fix.ts:40-41) is unchanged.

### Catalogue entries added (Session A, apps/desktop/src-tauri/src/fix/catalog.rs)

Both rows are choice-free and secret-free, so `batchable` is true by the existing predicate (catalog.rs:625-629) and the pinned set becomes 16. Neither line was run on this Mac. The Rust rows, the TS `in_app` flip, the regenerated fix-catalog.json, the `DEEP_LINK` list and the pinned count land in one commit (P6): tests/fix_catalog_contract.rs:48-57 asserts `FIX_CATALOG` equals the in_app set of fix-catalog.json exactly, and catalog.rs:756 `batchable_is_the_fourteen_rule_set` pins the set, so a split would leave cargo test red. Section 13's real-Mac pass gates shipping the rows, not the tests.

- **TL-MAC-032 AirDrop.** User level, no dialog, needs nothing from the person. Steps: `/usr/bin/defaults write com.apple.sharingd DiscoverableMode -string Off` then `/bin/launchctl kickstart -k gui/<uid>/com.apple.sharingd` with a new bound slot `Arg::GuiService("com.apple.sharingd")` that expands to `gui/<uid>/<label>` from `getuid()` beside `Arg::GuiDomain` (catalog.rs:73, run.rs:151); a test pins every `GuiService` label to `^[A-Za-z0-9.]+$` and the only one to `com.apple.sharingd`. `Off` passes `LITERAL`; "Contacts Only" would not, and the benchmark asks for off (`cis: "2.3.1.1"`, tl-mac-032.ts:12); the pane stays one tap away for Contacts Only. The rule's `evaluate` (tl-mac-032.ts:47-51) fails only on `everyone`, so Contacts Only passes the rule and the fix sets a stricter state than the rule needs; open question 1. Recheck `remoteAccess` (the collector reads `DiscoverableMode`, remote_access.rs:152). Reversible `InSettings("System Settings > General > AirDrop & Handoff")`. `sideEffects: "workflow"` with the sheet line "AirDrop and Handoff restart for a moment." No `prompt_for` line (user level). TS: `confirmTitle` "Turn AirDrop off", `confirmVerb` "Turn it off", `guided.verb` "Turn it off" (11), `guided.where: null`, `guided.done` "Done. Only people you pick can send you files." (existing done line kept if it already scores under 1.6), `fix.summary` "Turn AirDrop off." (1.00 with the label strip). Not verified: whether sharingd reads the new value without the kickstart, and what Continuity drops for the moment.
- **TL-MAC-034 Internet Sharing.** Admin, one dialog, needs nothing from the person. Steps: `/usr/bin/defaults write /Library/Preferences/SystemConfiguration/com.apple.nat NAT -dict-add Enabled -int 0` (keeps the rest of the NAT dictionary, so the sharing interface choice survives a reversal) then `/bin/launchctl bootout system/com.apple.NetworkSharing` with `tolerate_exit: Some(3)`. `prompt_for` (run.rs:312-335): "Talos Labs wants to turn Internet Sharing off." Recheck `remoteAccess`; so the recheck reads the daemon and not only the plist, the collector adds a sibling field `internetSharingService: ServiceState | null` (packages/core/src/domain/system-state.ts, beside `internetSharing: Tri` at :209, which stays a `Tri` so the TRI vocabulary, the watch exposure probe and `ev.tri` at tl-mac-034.ts:43 are untouched) from `launchctl print system/com.apple.NetworkSharing` (exec::Bin::Launchctl, read-only; null when the output did not parse, as `ServiceState.serviceLoaded` is documented at :186-192) and the rule fails on `internetSharing === "on" || internetSharingService?.serviceLoaded === true`. The new field is required on the type, so every fixture carrying `remoteAccess` gains it: packages/core/fixtures/{fresh-install,dev-machine,hardened,watch-cases}.json, packages/core/src/fixtures/{fresh-install,dev-machine,hardened}.ts, packages/core/src/domain/system-state.guard.ts (and test/domain/guard.test.ts), test/helpers/canary-state.ts, test/rules/tl-mac-034.test.ts (one new case per branch). Reversible `InSettings("System Settings > General > Sharing > Internet Sharing")`. TS: `confirmTitle` "Keep its internet to itself?" (28, 1.60), `confirmVerb` "Turn it off", `guided.verb` "Turn it off", `guided.where: null`, `guided.done` "Done. Your Mac keeps its internet to itself now." (existing), `fix.summary` "Turn Internet Sharing off." (1.00 once `PRODUCT_LABELS` strips "Internet Sharing"; "Stop sharing the internet." scored 1.75 and is out). Not verified: that the bootout stops a running share (the daemon is /usr/libexec/InternetSharing under com.apple.NetworkSharing, on demand).

In the P6 commit both rules flip to `apply: "in_app"` in tl-mac-032.ts and tl-mac-034.ts, leave `DEEP_LINK` in packages/core/test/engine/guided-strings.test.ts:50 and join the in_app set; catalog.rs:756 `batchable_is_the_fourteen_rule_set` is renamed and pinned to 16 and SECURITY-MODEL.md:216 says 16 in the same commit; `guided.where` becomes null; `fix.settingsPane` stays on both so `convertedShowStep` (plan.ts:226-233) has a pane fallback; docs/RULES.md rows change from "settings link" to "in-app"; apps/desktop/src/adapters/demo-fix.ts needs no edit (demo-fix.ts:72-73 derives batchable from `rule.fix.apply`); packages/core/src/rules/fix-catalog.ts regenerates fix-catalog.json; tests/fix_catalog_contract.rs holds.

Phase 2, after a real-Mac pass on the two rows above (Session A; the lines are indicative, not an entry of this iteration, so iteration 6 starts from here):

- **TL-MAC-024 orphan launch item** (the plist whose program no longer exists; never 023, whose items are mostly vendor helpers and whose `review` status fires for every third party). Listing-bound (`FixChoice::Plist`, mod.rs:71, `check_plist_path` inputs.rs:129 against `reveal::fresh_plists`), one card per plist like 022 per share, never batchable. `~/Library/LaunchAgents` (user): `/bin/launchctl bootout gui/<uid> <plist>` (tolerate 3) then `/bin/mv -n <plist> <quarantine>`; `/Library/LaunchAgents` (admin): `/bin/launchctl bootout gui/<uid> <plist>` (root may act on the gui domain inside the script) then `/bin/mv -n <plist> <quarantine>`; `/Library/LaunchDaemons` (admin): `/bin/launchctl bootout system <plist>` then `/bin/mv -n <plist> <quarantine>`. `<quarantine>` is `Arg::QuarantineDir`, a Rust-owned `<app data>/quarantine/<timestamp>/` (0700, no TCC), listed under Developer mode with "Put it back"; never `rm`, never `~/.Trash`. Recheck `persistence`. `prompt_for` on the two admin variants: "Talos Labs wants to move a start-up item aside." New `FixBin::Mv` with a test that every Mv step takes exactly `Arg::PlistPath` and `Arg::QuarantineDir`. Needs "plist" in `FixApplyChoice` (finding.ts:104) and fix-catalog.ts, a plist branch in plan.ts `fixSteps` (:127-141) and FixStep's choice handling (B's files), and `choice_name` in fix_catalog_contract.rs.
- **TL-MAC-025 login item.** User level: `/usr/bin/osascript` with `tell application "System Events" to delete login item "<name>"` over stdin, never `-e` (SECURITY-MODEL.md:204), the name bound from Rust's own listing (login_items.rs:9) only when it matches `^[A-Za-z0-9 ._-]{1,64}$` and is unique, escaped with `as_quote` (privileged.rs:26), deep-link fallback otherwise; a `run_user` variant with a stdin pipe; an adversarial round-trip test through osascript like the `/bin/sh -c` one; the Automation permission. Recheck `loginItems`. Not batchable. This is a second osascript shape beside `do shell script`, so two SECURITY-MODEL sentences change with it: the Osascript row of the exec allow-list (:33, "login items, one fixed script") becomes "login items, one fixed read script and one fixed delete script with a bound item name", and the privilege-path sentence (:206, "This is the one place the product runs a shell") gains "the login-item delete runs no shell: it is one AppleScript line with the name quoted by `as_quote`". Verify first that the delete removes an item registered through the modern background-items API.
- **TL-MAC-017** stays manual unless a later design captures `pwpolicy getaccountpolicies` as `previous` at preview, refuses when a category outside the stock set exists, writes the policy bytes immediately before the osascript spawn into a fresh O_EXCL 0700 directory and removes them in a `Drop` guard, and restores the captured policy on reversal. Not this iteration. Superseded on 2026-10-20: built to docs/DESIGN-FIX-017.md, as built in its section 12.

### The recipe document

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Talos Labs recipe (iteration 5)",
  "description": "Two shapes. `intent` is the one entry the model may emit inside CHAT_JSON_SCHEMA.intents (packages/core/src/explainer/schemas.ts INTENT; flat and closed; mirrored one-line in apps/desktop/src-tauri/src/ai/schemas.rs CHAT; pinned in packages/core/fixtures/explainer-schemas.json). `document` is what the app derives after validation (packages/core/src/chat/recipe.ts), draws as the checklist and shows read-only in Developer mode. Only `document.run` reaches Rust, through the unchanged fix_preview_batch. strictSchema strips the length and pattern keywords for ChatGPT, so validateChat in core and preview_batch in Rust are the real checks.",
  "$defs": {
    "ruleId": { "type": "string", "pattern": "^TL-MAC-[0-9]{3}$" },
    "intent": {
      "type": "object",
      "additionalProperties": false,
      "required": ["kind", "ruleId", "signalId", "when", "ruleIds"],
      "properties": {
        "kind": { "type": "string", "enum": ["fix_rule", "fix_batch", "fix_recipe", "show_where", "explain_rule", "open_details", "show_list", "rescan", "change_ai", "snooze_rule", "accept_rule", "open_watch", "investigate", "close_watch", "remind_rule", "write_up", "what_if"] },
        "ruleId": { "type": ["string", "null"], "minLength": 1, "maxLength": 32 },
        "signalId": { "type": ["string", "null"], "minLength": 1, "maxLength": 48 },
        "when": { "type": ["string", "null"], "enum": ["tomorrow", "sunday", null] },
        "ruleIds": {
          "$comment": "fix_recipe only; null on every other kind. Kept ids are those in allowed.batch (run) or a choice-free allowed.fix id; ids with a choice or a passphrase become later; locked ids become locked; the rest drop per entry.",
          "type": ["array", "null"], "maxItems": 16,
          "items": { "type": "string", "minLength": 1, "maxLength": 32 }
        }
      }
    },
    "document": {
      "type": "object",
      "additionalProperties": false,
      "required": ["version", "reportId", "source", "run", "later", "locked"],
      "properties": {
        "version": { "const": 1 },
        "reportId": { "type": "string", "minLength": 1, "maxLength": 64 },
        "source": { "type": "string", "enum": ["model", "app"] },
        "run": {
          "$comment": "The ticked batchable ids, deduped, each in allowed.batch at the tap; drawn in Rust's run order (admin first, catalogue order) once previewed. One tap, one macOS dialog when any item is admin.",
          "type": "array", "uniqueItems": true, "maxItems": 16, "items": { "$ref": "#/$defs/ruleId" }
        },
        "later": {
          "$comment": "Plan steps that follow one card at a time, in plan order; the reason comes from the fix-catalog.json row or the step kind, never from the model: needs_choice and needs_passphrase from a fix step's row, settings_link from a show step, permission from the permission:full_disk_access step.",
          "type": "array", "maxItems": 32,
          "items": {
            "type": "object", "additionalProperties": false, "required": ["ruleId", "reason"],
            "properties": {
              "ruleId": { "$ref": "#/$defs/ruleId" },
              "reason": { "type": "string", "enum": ["needs_choice", "needs_passphrase", "settings_link", "permission"] }
            }
          }
        },
        "locked": {
          "$comment": "plan.locked when unlicensed; never drawn on the card.",
          "type": "array", "maxItems": 36, "uniqueItems": true, "items": { "$ref": "#/$defs/ruleId" }
        }
      }
    }
  },
  "oneOf": [{ "$ref": "#/$defs/intent" }, { "$ref": "#/$defs/document" }]
}
```

The `intent` half is enforced at runtime by `validateChat` (core) and `fix_preview_batch` (Rust). The `document` half is documentation: the repo has no JSON Schema validator, so nothing checks a derived `RecipeDocument` against it at runtime. It is pinned by the recipe.test.ts cases below, one per field, and a drift between the two is a doc bug, not a security one, because only `document.run` reaches Rust.

### Contracts

1. `ChatIntent.ruleIds` and the `fix_recipe` kind: Session A lands intents.ts, schemas.ts, the fixture, schemas.rs:17 and the parity test in one commit, with the property line exactly as above, as a region-local edit of B's two core files agreed here. B does not touch validate.ts or the controller before that commit.
2. `RecipeDocument` and `buildRecipe` (packages/core/src/chat/recipe.ts): Session A. B's card and the Developer sheet read it.
3. `stepForIntent` returns the plan's batch step narrowed by `ruleIds`; `runBatch.startBatch` takes `step.ruleIds` unchanged; the engine commands are unchanged.
4. `fix-catalog.json` rows for 032 and 034 with `batchable: true`; the TS `batchable` (fix-catalog.ts:37) and the Rust `batchable` (catalog.rs:625-629) agree per rule under fix_catalog_contract.rs:79-80.
5. The password line is derived from fix-catalog.json `needsPassword` over the ticked ids; `BATCH.password` is one sentence.

### Copy

`RECIPE.title` "I can fix these now." (1.00); `BATCH.button`, `BATCH.password` (cut), `BATCH.later` reused; `ACTIVITY.recipe.rest` "The rest come one at a time." (28, 1.00); chip "Do it for me" (12, 1.00); `RECIPE.json` "Show as JSON" (Developer mode only, so outside the guided walk). 032 and 034 confirm strings as above. "policy" and "command" are banned on guided screens (words.ts:2), so the card never says either.

### Files

Session A: packages/core/src/chat/{intents,allowed,transcript}.ts (the `fix_recipe` line, the whole `buildAllowed` edit and the `stillAllowed` branch, the `fix_recipe: "batch"` row in `CARD_KIND_FOR`; region-local edits of B's files, section 11), explainer/{schemas,validate,remote}.ts, new chat/recipe.ts and chat/recipe.test.ts, packages/core/fixtures/{explainer-schemas.json,chat-instructions.txt}, apps/desktop/src-tauri/src/ai/schemas.rs:17, tests/explainer_schemas_contract.rs, src-tauri/src/fix/{catalog,run}.rs, fix/tests_batch.rs (032 and 034 in one script under the fake osascript), tests/fix_catalog_contract.rs, src-tauri/src/collect/macos/remote_access.rs (`internetSharingService`), packages/core/src/rules/macos/tl-mac-{032,034}.ts (`apply: "in_app"`), packages/core/src/domain/system-state.ts and system-state.guard.ts (the new field), the fixtures listed under TL-MAC-034 above, packages/core/test/engine/guided-strings.test.ts:50 (`DEEP_LINK`), packages/core/src/rules/fix-catalog.ts, fixtures/fix-catalog.json, docs/RULES.md, docs/SECURITY-MODEL.md Boundary 4 (region-local), qa/harness.ts watch region (`finding-032-fix`, `finding-034-fix`, `settings-dev-recipe-json`).
Session B: apps/desktop/src/chat/{cards,controller,chips,state,reduce}.ts, chat/ChatCard.tsx, guided/chat-bridge.ts, guided/screens/BatchStep.tsx, guided/copy.ts (RECIPE, CHIPS, ACTIVITY.recipe), styles/chat.css and guided.css (`.recipe-list`), components/FixSheet.tsx (the JSON block only; A's file, region-local, section 11), qa/harness.ts chat region (`chat-recipe-card`, `chat-recipe-partial` (a demo turn whose fixture reply names 2 of 4 ids: two ticked, two unticked), `chat-recipe-later` (022 present: the foot line), `chat-recipe-stale` (accept a rule after the card draws: its row goes), `chat-recipe-unlicensed` (the dev-machine unlicensed plan: the card draws from the free batch or, when `allowed.batch` is empty, the walk's first card and no recipe card), light and dark, both sizes), docs/SECURITY-MODEL.md:161 (region-local), docs/DESIGN-CHAT.md:328, docs/DESIGN-AGENT.md.

### Tests

- packages/core/test/chat: `fix_recipe` kept only when `scanReady`; ids outside `allowed.batch` and `allowed.fix` dropped; 022 and 029 to `later` with the catalogue reason; a choice-free single fix id joins `run`; locked ids to `locked`; duplicates collapsed; cap 16; a `fix_rule` beside a kept recipe is dropped; the fixture round-trips; `stillAllowed` false once every id left `allowed.batch`; `buildAllowed` after a 3-of-5 run has 2.
- packages/core/test/chat/recipe.test.ts, one named case per document field, so the schema above is pinned by code: `version` is 1; `reportId` equals `report.reportId`; `source` is `"model"` with an intent and `"app"` without; `run` is a subset of `allowed.batch` with no duplicate and at most 16 entries; `later` carries `needs_choice` for 022, `needs_passphrase` for 029, `settings_link` for a show step and `permission` for the `permission:full_disk_access` step, in plan order, at most 32; `locked` equals `plan.locked`, at most 36; the document has no key outside the six.
- Rust: catalog.rs tests (the new slot, the literal pattern, batchable 16, the prompt line); tests_batch.rs; explainer_schemas_contract.rs green.
- Desktop: controller tests for the chip, the partial recipe's ticks, the tap sequence (previewBatch with the ticked ids, then the walk appends the next card idle and `fix_preview` is not called until its own primary), the stale card; cards.test for the narrowed batch step.

### Security model

docs/SECURITY-MODEL.md, region-local edits:
- :191 ("Allow-list", "Fifteen rules have an entry") → "Eighteen rules (002, 003, 007, 008, 009, 011, 013, 015, 016, 019, 020, 021, 022, 029, 030, 032, 033, 034)"; the bound slots gain `GuiService` (a fixed label after `gui/<uid>` from `getuid()`). P0 first makes it sixteen with 033; P6 makes it eighteen.
- :216 ("Batch fixes (v0.3)", "That is 13 rules") → "16 rules". P0 first makes it 14; P6 makes it 16.
- :161 ("The chat task", "The chat adds a fifth task") gains: "A `fix_recipe` intent is a list of rule ids from the allow-lists in the same request; the app validates it per id, draws every batchable id as a row the person can untick, Rust re-validates the ticked set as a batch, and it runs through the same one tap and one dialog. The model names ids, never a command, a path or an order, and can narrow a recipe but never hide a batchable fix."
- :179 ("The model has no tools") gains: "In the chat task it may name a set of catalogue rule ids as a recipe; nothing runs until the person taps." A's P7 commit.
- :230 ("What can never happen", "A model cannot write, choose or trigger a fix") becomes: "A model cannot write or trigger a fix. In the chat task it may propose a selection of catalogue ids; the person sees every batchable id as a row and nothing runs until the tap and macOS's dialog." A's P7 commit, beside :179, so the two sentences never contradict each other inside the file.
- :232 ("A batch cannot carry a path") unchanged: the recipe runs on the batch path, which carries rule ids only. :302 ("never written to disk") unchanged: no recipe file.
- README "In-app fixes" (:91, "14 of the 16 in-app rules" → "16 of the 18 in-app rules") and "Your AI" (:135, the paragraph "Once your AI has answered, the check-up opens as a conversation": the chip list and the recipe card sentence).

### As built, chat side (2026-10-18)

The recipe card is the batch card in a recipe mode (`data-kind="batch"`, `data-recipe="true"`), never a new card kind. The chip is `do_it_for_me` ("Do it for me"); "Do them all" and "Fix what you can" are gone, so the opening draws three chips with the urgent card live and four otherwise. The chip builds the app's recipe over `allowed.batch` less the ids of `bridge.active` (`recipeRows`, the "What's next?" rule) and starts the walk with the card; a validated `fix_recipe` lands through `cardFor` with `buildRecipe(plan, allowed, { reportId: plan.reportId }, intent)` over the same rows and starts the walk before `model_ready`, so the typed path goes on after the run as the chip does. The primary is one path for the recipe and the plain batch card (controller.ts `primary`, case "batch"): it returns while the scan is busy, filters the ticked ids against the live `allowed.batch` at the tap, runs the plan's batch step narrowed to that set (`stepForIntent`, contract 3) and marks the card stale with `CHAT.staleDone` only when every ticked row left the list; with rows and no tick the primary is disabled. The password line is derived over the ticked ids from fix-catalog.json `needsPassword` (contract 5); `BATCH.password` stays two sentences until P9. "Then I'll ask you about:" (`RECIPE.then`) lists only the `needs_choice` and `needs_passphrase` entries of `document.later` (022, 029), as headlines indented to the ticked text, never a show step or the permission step; the foot `ACTIVITY.recipe.rest` covers those. The "nobody can do from an app" group (section 2) has no plan step and is not drawn. The rows keep plan order (`byPoints`): the preview that gives Rust's order runs at the tap, when the checklist is no longer drawn. While the card works it lists its ticked headlines as a plain `GuidedList` above the activity rows; resolved, each row reads done or failed. The walk's checklist folds a live idle recipe's rows into one row under `RECIPE.title` and leaves the later ids out of the next-two slice, both counted in "and N more" (`WalkRow.folded`), which differs from DESIGN-AGENT 2c's "a batch expanded to its rules"; the lead line under a recipe card is null, `ACTIVITY.plan.lead` on the fall-through. A demoted recipe row reads "I can fix N things for you now." and `recipe_narrowed` (dispatched only while the scan is ready) keeps idle cards and rows on `allowed.batch`, which now subtracts `memory.accepted` (allowed.ts, one line). The fall-throughs: `run` empty gives the walk's own fix card for the one choice-free fix (`chat-recipe-unlicensed`), nothing to land gives `endIfDone()` or `CHAT.stillChecking`. After a partial run `chat-bridge.ts` narrows the plan's batch step to the ids neither fixed, routed nor left alone and `walkNext` lands the next undone card (022 can land before a routed show step; left as is). Not built: the Developer-mode JSON block (`RECIPE.json`, FixSheet.tsx; `recipe.document` stays on the card message for it), `BatchStep.tsx`'s shared `.recipe-list` DOM, a typed grammar form for "fix everything" (the model path answers it, `chat_reply=recipe` in the demo), docs/DESIGN-CHAT.md:328, DESIGN-AGENT.md section 1 and DESIGN-AI.md:256. Verified on a static demo build (docs/QA-REPORT.md "Iteration 5 P8: the recipe card, final check"); a real recipe run with the admin dialog and the 034 recheck need a real Mac.

### As built, phase 2 rows 024 and 025 (2026-10-19)

Built in the Rust fix engine, core and the expert shell; none of the lines below has run on a real Mac. Where the build differs from the phase 2 bullets above, it says so here.

- **024.** `FIX_CATALOG` holds a dispatcher row with no steps and `variants: &ORPHAN_VARIANTS`; the bound plist's folder (`LaunchFolder::UserAgent`, `SystemAgent`, `SystemDaemon`) picks the variant, and every plan holds the variant, never the row (`apply_with` refuses a row with no steps). The listing is `reveal::fresh_orphan_plists` (persistence items with `programExists == false`), the check is the watch's `check_plist_path`, the choice is `Choice::OrphanPlist` with the wire `{ kind: "plist", path }`. The quarantine folder is `<app data>/quarantine/<UTC time to the millisecond>-<origin word>`, not `<timestamp>` alone: the origin word is how Put it back knows which folder a plist came from without writing a manifest. Rust names it at preview (`fix_preview` now passes the app data folder through `run::preview_in`) and makes it at apply, right before the first step, 0700, new, never through a link. Put it back is `RESTORE_CATALOG` (three rows, `Choice::Quarantined`), reached through three new main-window commands (`quarantine_list`, `quarantine_restore_preview`, `quarantine_restore_apply`) and drawn in Settings > Developer mode (`screens/MovedAside.tsx`): the newest copy per plist, file name, origin, time, and Put it back, which shows the plan first and moves nothing until the second tap. Every `mv` step is `-n <plist> <quarantine>` or, on the way back, `-n <moved plist> <folder>`; the catalogue test pins both shapes, which widens "every Mv step takes exactly `Arg::PlistPath` and `Arg::QuarantineDir`" by the way back. Neither the list nor a put-back writes a journal line. The TS rule is `in_app`, `choice: "plist"`, `needsPassword: true` (two of the three folders ask; each plan says which), verb "Move it aside". 024 stays in `LEFT_ALONE` (packages/core/src/guided/plan.ts, Session B's): the guided plan still never makes it a step, so `fixSteps` needs its plist branch before it leaves that list.
- **025.** `Choice::LoginItem`, wire `{ kind: "login_item", name }`, bound by `login_item::bind_name` against a fresh `login_items::collect` (the same System Events read the collector makes); the step is `FixBin::Osascript` with no argument and `Stdin::DeleteLoginItem`, run by `privileged::run_user_with_stdin` with a 45 s budget. `as_quote` was not reused: it lives in `admin_osascript.rs`, which the default build does not compile, so `login_item::quote` is the escaper (backslash and double quote escaped, anything outside printable ASCII refused). `check_step` refuses `/usr/bin/osascript` on the admin path. The TS rule is `in_app`, `choice: "login_item"`, verb "Remove it", `guided.where` null; it keeps `settingsPane: "login_items"`, so `convertedShowStep` and the expert card fall back to the pane when no name can be bound. 025 is `review`, so the guided plan never makes it a step either.
- **Desktop.** The expert FixCard's "Which one" select lists 024's `orphanPlist` entries by file name (the full path when two share a name) and 025's `loginItemName` entries that Rust could bind; with none it keeps Open System Settings. The guided walk (src/checkup, src/chat, src/guided) is untouched.
- **Only a real Mac can say:** the exit code of `launchctl bootout gui/<uid> <plist>` and `bootout system <plist>` for a plist that is not loaded (3 is tolerated; if macOS answers 5 the step needs a second tolerated code); that root's `mv -n` into the 0700 folder keeps owner and mode; that `/Library/LaunchAgents` bootout as root reaches the person's gui domain; that `delete login item` removes an item registered through `SMAppService` as well as a classic one, and what System Events answers for a name it does not find; the Automation prompt on the first delete when the read never asked.

---

## 9. Shared contracts

| contract | owner | consumers |
|---|---|---|
| `CodeBlock({ lines: CodeLine[], copy, subject? })`, DOM `figure.code-block`, token `--text-code` | A (component), B (CSS and token, lands first) | FixCard, FixSheet (A); the Developer recipe JSON block (B) |
| `FixCommand.step?: number`, the step passthrough in `renderCommands` | A (core and placeholders) | FixCard, catalog.test.ts |
| `Router` { route, lastMove, canGoBack, previous, navigate (no-op on the same key), back, replace, root } | B (shared file, A reviews) | every screen, Sidebar, GuidedShell, RouteToolbar, the harness `back()` |
| `NAV_LABELS`, `BACK_LABELS` in app/labels.ts; `SidebarKey` and `NavKey` keys unchanged | B (shared region) | App.tsx both shells, GuidedShell, the harness `nav()` |
| `Sidebar` in both shells (rows Check-up, Chat, Overview, All checks; foot Settings; pill only when licensed); `GuidedShell` without `links` | B | A's screens draw no Back and no links |
| `.shell-body` grid and the canvas layers at `var(--sidebar-width)` in both shells; `assertWide` want `220 + (w - 220 - 560) / 2` | B | the five wide shots |
| `MODEL_MARK_NAMES` (new) and `YOUR_AI.disclaimer` (labels.ts); `PROVIDER_NAMES` (labels.ts:303, exists, unchanged); `CONNECT.disclaimer` (copy.ts); hidden provider span in every model block | A (labels), B (copy and blocks) | `MODEL_MARK_NAMES`: GuidedModelBlock, ChatModel, DetailsDisclosure, WatchWindow, `assertModelMark`; `PROVIDER_NAMES`: Settings.tsx:464, screens.test.ts:1015; the disclaimers: ConnectScreen, YourAiSection |
| `fix_recipe` in `INTENT_KINDS`; `CARD_KIND_FOR.fix_recipe` = `"batch"` (transcript.ts:29); `INTENT.ruleIds` nullable array; `ai::schemas::CHAT`; explainer-schemas.json; the validator branch; `buildAllowed` (the `fix_recipe` push and the passing-rule subtraction) and the `stillAllowed` branch; `RecipeDocument`, `buildRecipe` | A (one commit, region-local in B's core files) | cards.ts, controller.ts, ChatCard, the Developer sheet |
| `stepForIntent` returns the plan's batch step narrowed by `ruleIds`; chat-bridge narrows the batch step after an outcome | B | runBatch.ts (unchanged), useFix.ts (unchanged) |
| `FIX_CATALOG` rows 032 and 034, `Arg::GuiService`, batchable 16, fix-catalog.json, `RemoteAccess.internetSharingService: ServiceState \| null` | A | plan.ts (unchanged logic), demo-fix.ts (unchanged), the recipe through `allowed.batch` |
| `PRODUCT_LABELS` in words.ts; the caps table of section 4 as tests | A (core tests, labels.test.ts), B (copy.test.ts walk) | every string edit in both lanes |
| `BATCH.password` one sentence; the password line derived from fix-catalog.json `needsPassword` | B (copy), B (cards.ts:188 and the recipe card) | the batch card, the recipe card, BatchStep |

## 10. Build order

Each package leaves the tree green and the harness passing. "In the tree" means the uncommitted work on d61ffad; nobody resets it.

1. **P0 doc drift.** A. docs/SECURITY-MODEL.md:191 ("Fifteen rules" → sixteen, with 033) and :216 ("13 rules" → 14); docs/DESIGN-V03.md:369, :371; tauri-fix.ts:39. The same commit re-reads every SECURITY-MODEL line number quoted in this document against the working tree (the :183 owner paragraph shifted Boundary 4 and later by two; the numbers here are already the shifted ones). Depends on nothing. Ten minutes.
2. **P1 CSS and token for the code block.** B. styles/tokens.css (`--text-code`), styles/components.css (the `.code-block`, `.code-line`, `.code-block-caption` rules added; `.command-list` and `.command` left in place), docs/DESIGN-MINERAL.md section 2. Depends on nothing.
3. **P2 navigation.** B. router.ts, Sidebar.tsx, Toolbar.tsx, GuidedShell.tsx, App.tsx regions, labels.ts (`NAV_LABELS`, `BACK_LABELS`), the CSS grid, the harness helpers and the re-baseline, plus the one-line region-local edits of A's files that the `strip` prop removal forces: daily/WeekScreen.tsx:30 and guided/screens/CoverageScreen.tsx:174, in the same commit, so tsc is never red. A changes the "All checks" literals in screens/** in its next commit. Depends on nothing. Goes before every other re-baselining package so the 307 shots re-baseline once.
4. **P3 wide layout on the sidebar.** B. base.css, guided.css, `assertWide`, qa/README.md, the two docs. Depends on P2.
5. **P4 code blocks and the step rewrites.** A. CodeBlock.tsx, FixCard, FixSheet, Settings switch, settings/index.ts, finding.ts `step`, rules 005, 017, 029, 030, 031, the two harness visits, and the deletion of `.command-list` and `.command` from styles/components.css:1109-1141 (region-local, the component change and the rule deletion in one commit). Depends on P1.
6. **P5 badge finish and the disclaimer.** A adds `MODEL_MARK_NAMES` to labels.ts (one line, nothing deleted), then B (the hidden span, DetailsDisclosure, ConnectScreen, CSS including `.ai-card-foot`, tests, harness `assertModelMark`), then A the same day (WatchWindow, watch/copy.ts, height.ts, the `AI_BADGES` deletion, YourAiSection, SECURITY-MODEL.md:183, README). Depends on P2 (the connect shot's baseline).
7. **P6 catalogue rows 032 and 034.** A, one commit: catalog.rs (the two rows, `Arg::GuiService`, the pinned set renamed and set to 16), run.rs, remote_access.rs, system-state.ts and system-state.guard.ts (`internetSharingService`), the fixtures listed in section 8, tl-mac-032.ts and tl-mac-034.ts flipped to `apply: "in_app"` with the new strings, fix-catalog.json regenerated, `DEEP_LINK` in guided-strings.test.ts:50 without the two ids, RULES.md, SECURITY-MODEL.md:191 and :216 (eighteen and 16), tests_batch.rs, the two finding shots. Depends on P0. The split the earlier draft proposed (Rust rows first, TS rules still `deep_link`) is not possible: tests/fix_catalog_contract.rs:48-57 asserts `FIX_CATALOG` equals the in_app set of fix-catalog.json exactly and catalog.rs:756 pins the batchable set, so cargo test is red until both sides move. The real-Mac pass (section 13) gates shipping, not the tests; if the pass fails, the whole P6 commit is reverted, not half of it.
8. **P7 recipe, core and Rust.** A. intents.ts, transcript.ts (`fix_recipe: "batch"` in `CARD_KIND_FOR`), schemas.ts, the fixture, schemas.rs:17, validate.ts branch, allowed.ts (`buildAllowed` and `stillAllowed`, the whole edit), recipe.ts and recipe.test.ts, remote.ts sentence, chat-instructions.txt. One commit. Depends on P0.
9. **P8 recipe, the card.** B. cards.ts, controller.ts, chips.ts (one chip), state.ts, reduce.ts, ChatCard.tsx, chat-bridge.ts, BatchStep.tsx, copy.ts RECIPE and CHIPS, FixSheet.tsx JSON block, the five chat shots. Depends on P7 and P4 (the CodeBlock for the JSON).
10. **P9 copy budget and cut list.** A (catalogue, labels.ts bodies, screens, the core and labels tests, DESIGN-V03 section 6) and B (copy.ts blocks, copy.test.ts, FixStep.tsx, DESIGN-WATCH.md:268) in their lanes; each string and its pin in one commit. Depends on P4 (029, 030, 031 steps point at blocks) and P5 (CONNECT.body with the disclaimer beside it).
11. **P10 Full Disk Access copy.** A. Settings.tsx:83 and :243, package.json `desktop:app`, DEVELOPMENT.md, the settings shots. Depends on nothing.
12. **P11 phase 2 rows (024, 025) and the 017 design.** A, with B's plan.ts and FixStep plist branch. Depends on the real-Mac pass of P6.

One full harness walk, axe, motion, WebKit, cargo and the desktop tests at the end of each package; docs/QA-REPORT.md appended per package; docs/TASKS.md rows 27 to 34 updated at each. The harness runs against a static demo build on port 1431, never the dev server, while the other session edits the checkout.

## 11. File ownership (the two sessions)

Session A, the watch side: src/watch/**, src-tauri/src/watch/**, tray.rs, commands.rs, src-tauri/src/fix/**, src-tauri/src/ai/schemas.rs, src-tauri/src/collect/**, packages/core/src/rules/** and the fix catalog, packages/core/src/chat/recipe.ts, src/screens/**, src/daily/**, accept, claude_code.rs, qa/harness.ts watch region; this iteration also components/CodeBlock.tsx, components/FixCard.tsx, FixSheet.tsx (B edits the JSON block region in P8), PassphraseSheet.tsx, components/AiCard.tsx, components/FindingCard.tsx (both touched by B's uncommitted first pass; A owns them from here), app/placeholders.ts, settings/index.ts (the developer block), app/labels.ts (`AI_BADGES` → `MODEL_MARK_NAMES`, `YOUR_AI`, the cut bodies; `PROVIDER_NAMES` untouched), the core copy-budget tests, and the one-commit recipe set (intents.ts, transcript.ts `CARD_KIND_FOR` row, allowed.ts whole `buildAllowed` and `stillAllowed`, explainer/{schemas,validate,remote}.ts, the two fixtures).

Session B, the chat side: src/chat/**, packages/core/src/chat/** (except recipe.ts and the lines above), packages/core/src/explainer/** (except the lines above), src/adapters/*explainer*.ts, GuidedShell.tsx, Hero, ScoreMeter, activity, motion, styles/*.css (including the `.ai-card-foot` deletion), guided/{useGuided,state,actions,chat-bridge,landing,screens}; this iteration also components/Sidebar.tsx, components/Toolbar.tsx, components/GuidedModelBlock.tsx, guided/ConnectScreen.tsx, guided/ExplainPanel.tsx, guided/EndScreen.tsx, guided/StepLine.tsx, packages/core/src/guided/plan.ts (phase 2's plist branch), app/router.ts (A reviews), app/labels.ts (`NAV_LABELS`, `BACK_LABELS` region). guided/fishy/** and packages/core/src/watch/playbook.ts are A's (the fishy flow is the watch side's; agreed 2026-10-18), including the recover headline and the disconnect screen's "Details" link from docs/notes/visual-review-422795e.md.

Shared, region-local edits only: App.tsx, app/router.ts, guided/copy.ts and copy.test.ts, app/labels.ts, app/demo-boot.ts, qa/harness.ts, docs/SECURITY-MODEL.md, docs/TASKS.md, docs/QA-REPORT.md, and for this iteration: packages/core/src/chat/{intents,transcript,allowed}.ts and packages/core/src/explainer/{schemas,validate,remote}.ts (A's P7 commit only), styles/components.css (A deletes `.command-list` and `.command` in P4; everything else B), components/FixSheet.tsx (A's What-will-run region; B's JSON block), daily/WeekScreen.tsx:30 and guided/screens/CoverageScreen.tsx:174 (B's P2 commit only), README.md (A: "In-app fixes", "Your AI" :133, "Known limitations in unsigned builds"; B: "The check-up" :9, "Your AI" :135), docs/DESIGN-V03.md (A: section 6 and :369, :371; B: :22, :262, :275, :277, :502), docs/DESIGN-MINERAL.md (B: section 2 and :112; A: nothing). Before touching App.tsx or router.ts the editing session sends the other the file list; `git status` first for the other session's uncommitted set; commit by path, never `git add -A`; never checkout, reset or stash.

## 12. Open questions for the owner

Only what cannot be defaulted; every other choice above has its default.

1. AirDrop: the rule passes on Contacts Only (tl-mac-032.ts:47-51 fails only on `everyone`), but the fix sets Off, which goes further than the rule needs, only because the literal allow-list cannot carry a space and "Contacts Only" has one. Contacts Only stays one tap away in the pane. Acceptable, or widen the allow-list pattern for one value so the fix matches the rule.
2. Internet Sharing: `-dict-add` keeps the interface choice; the bootout is unverified against a running share. If the real-Mac pass fails, 034 stays a deep link and the batchable count stays 15. Build it, or leave it.
3. Phase 2 (024 orphan launch items into a Talos quarantine folder, 025 login items through System Events): build after this iteration, or not at all.

## 13. What only a real Mac can verify

- TL-MAC-032: `defaults write com.apple.sharingd DiscoverableMode -string Off` then `launchctl kickstart -k gui/<uid>/com.apple.sharingd` takes effect on macOS 27, and what Continuity drops for the moment.
- TL-MAC-034: the NAT `-dict-add` write plus `launchctl bootout system/com.apple.NetworkSharing` stops a running share; exit 3 is the only tolerated code; `launchctl print system/com.apple.NetworkSharing` reports loaded and not loaded as the collector expects.
- One admin dialog for a recipe of 16 items against `batch_timeout` (120 s plus 15 s per admin item, privileged.rs:61-63).
- A Claude or ChatGPT turn that returns a `fix_recipe`, its drop rate under the validator, and that strict mode on both routes accepts the nullable array.
- The "Talos Labs" row in Full Disk Access for `pnpm desktop:app`, and whether an unsigned bundle loses the grant after a rebuild.
- The sidebar and the strip Back in WKWebView with the traffic lights at (18, 18) and the drag region on the strip, at the 900x600 minimum and at 1512 and 3024.
- VoiceOver reading the recipe card's checkbox rows and the hidden provider name in a model block.
- The watch window height after the short badge becomes the provider's name (watch/height.ts:17).
- Phase 2 lines (`mv -n` of a root-owned plist into the quarantine folder; the login-item delete after the Automation prompt).

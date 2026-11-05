# Browser QA reference

Drives the web build of the desktop app in headless Chrome. The app runs in **demo mode**: every port is backed by a core fixture, so nothing touches Tauri, the Keychain, the filesystem, the network or any system setting. Google Chrome must be installed; `playwright-core` launches it with `channel: "chrome"`.

Start with the [testing guide](../../../docs/TESTING.md) for the shared checks and live-test policy. The dated feature sections below record the harness coverage at the time of implementation. Read each script before running an opt-in live check.

## Start the demo server

```sh
cd apps/desktop
pnpm dev:demo                                   # port 1430
VITE_TALOS_DEMO=1 pnpm exec vite --strictPort --port 1431   # any other port
```

Then open `http://localhost:1430/?reset=1` in a browser. Harness scripts start a server when nothing answers on the requested port, then stop that server when they finish. A server you started yourself is left alone.

Demo mode is a build-time switch. `VITE_TALOS_DEMO=1` must be in the environment of the Vite process; nothing in the page or in localStorage can turn it on. `tauri dev` and `tauri build` refuse to run with it set. See `docs/design/SECURITY-DETAILS.md`.

## Unified workspace, 25 October 2026

The main navigation has Guide, Security, Storage, Passwords, and Settings. Guide holds the conversation and a single Review, Watch, History and AI panel. Operational controls have moved out of Settings. The older screenshot walks below describe their dated layouts. Use the current workspace and interaction checks for this layout:

```sh
pnpm exec tsx qa/workspace.ts --port 1580 --out /tmp/talos-workspace-chrome
pnpm exec tsx qa/workspace.ts --webkit --port 1581 --out /tmp/talos-workspace-webkit
```

Each engine covers both schemes at 900 × 600, 900 × 850, 1100 × 760 and 1512 × 900. It checks keyboard tab navigation, persistent chat drafts, research cards and sources, file confirmation and cancel, connected and disconnected AI, paused watch and incomplete coverage. It exercises the visible Mac, Downloads and internet watch switches. Research controls must show the selected provider's readiness and omit a connect prompt when connected. Each run captures 66 screenshots and checks overflow, runtime errors and serious or critical axe findings. Browser fixtures make no live provider or system calls. This detailed matrix uses the high technical profile.

The current `guidance.ts`, `local-protection.ts`, `software-updates.ts` and `security-assistant.ts` flows use these same panels. File and software reviews open from Review. Downloads monitoring and internet research open from Watch. AI recovery opens from AI. Settings has five sections, with local model setup under Advanced. The repeated cycle harness retains its original assertions about consent, uncertain evidence and explicit actions.

## FileVault guidance, 26 October 2026

```sh
pnpm exec tsx qa/filevault-guidance.ts --port 1586 --out /tmp/talos-filevault-guidance
pnpm exec tsx qa/filevault-guidance.ts --webkit --port 1587 --out /tmp/talos-filevault-guidance-webkit
```

This fixture walk covers the inline Set up FileVault action, the focused Review steps, and the explicit Open FileVault settings action. It checks free and licensed states, keyboard focus, a visible primary at 900 × 600, Back and Return preserving the current step, failed and stalled settings launch, cancellation, late completion and states where no setup action belongs. Opening guidance makes no settings or AI call. A demo settings launch records the requested pane and changes no Mac setting.

The default palette is light, including under a dark OS preference. The title strip stays dark. Light and dark browser emulation checks this policy. An explicit internal `data-theme="dark"` override retains the alternate tokens.

## Beginner view and sustained navigation, 26 October 2026

```sh
pnpm exec tsx qa/workspace-profile-check.ts --port 1603 --out /tmp/talos-beginner-chromium > /tmp/talos-beginner-chromium.json
pnpm exec tsx qa/workspace-profile-check.ts --webkit --port 1604 --out /tmp/talos-beginner-webkit > /tmp/talos-beginner-webkit.json
pnpm exec tsx qa/workspace-soak.ts --port 1594 --out /tmp/talos-workspace-soak-chromium
pnpm exec tsx qa/workspace-soak.ts --webkit --port 1595 --out /tmp/talos-workspace-soak-webkit
```

The profile check covers the low technical profile at four supported window sizes in both OS schemes. Local file and software actions must stay reachable. Research headlines and raw local paths must stay out of the default visible view. Security news remains reachable through the collapsed optional section. It also verifies that high technical profiles and Developer mode keep the detailed view. The harness captures screenshots, rejects any axe violation or horizontal overflow, and writes its JSON result to stdout.

The soak runs five cycles in one browser session with a ninety-second real pause after each cycle. It checks keyboard and pointer navigation, retained drafts, FileVault Back and Return focus, canceled launches, late completion and explicit retry. Each engine takes about seven and a half minutes. `progress.json` and `results.json` record actual elapsed time and browser errors. Run the two engines sequentially for a fifteen-minute observation. The canceled launch uses a demo adapter and opens no Mac setting.

## URL parameters

All optional. They are read once, when the page loads (`src/app/demo-boot.ts`).

Scan and fixtures:

| Parameter | Values | Effect |
|---|---|---|
| `fixture` | `dev-machine` (default), `hardened`, `all-unavailable`, `fresh-install`, `windows-minimal`, `unsigned-build` | The `SystemState` the collector returns. `unsigned-build` is the dev machine as `pnpm desktop` reads it: TL-MAC-018 and TL-MAC-022 `permission_denied` (no socket table) and TL-MAC-028 `needs_full_disk_access` |
| `delay` | milliseconds, default `120` | Pause per section while collecting (17 sections) |
| `pace` | `0` | Collapses the Scanning screen's reveal schedule. Every shot that is not about pacing passes it |
| `fda_after` | `N` | `fullDiskAccess` flips to true on the Nth capability poll. Absent: never granted |
| `automation` | `granted`, `denied`, `not_determined` | What `capabilities()` reports for Automation. With `not_determined` the `loginItems` row holds for 9 s (`DEMO_PROMPT_HOLD_MS`), the way the real Automation prompt blocks `osascript`, so the prompting copy can be captured |
| `poll_after` | `N` | A watched section passes on the Nth poll of the away-watch |
| `poll_unavailable_after` | `N` | A watched section becomes unreadable on the Nth and each later away-watch poll |
| `watch_after` | `N` | Alias of `poll_after` (v0.3) |
| `fail` | `013` or `TL-MAC-013`, `001` or `TL-MAC-001`, comma-separated | Forces the named rules to fail on the fixture. 013 makes the screen saver idle time 60 minutes, which gives a user-level fix on `dev-machine`; 001 swaps in the dev machine's unencrypted disk, so `hardened` can fail the one critical rule |
| `scan_error` | `collector_crashed`, `timeout`, `schema_mismatch` | The demo collector rejects with that error once, so the next `start()` succeeds. Serves the `home-failed` shot and its "Try again" assertion |

Fixes:

| Parameter | Values | Effect |
|---|---|---|
| `fix` | `ok` (default), `still_failing`, or any `FixError`: `cancelled`, `command_failed`, `timeout`, `plan_expired`, `precondition_changed`, `not_in_catalog`, `invalid_choice`, `invalid_input`, `busy` | Outcome of every single Apply. On `ok` the fixture section is replaced by a passing variant, so the recheck turns green. `still_failing` runs and rechecks to the same failing section. The six pre-run errors resolve with no step; `command_failed` names a step. `wrong_password` is still accepted, for old journal lines, but no in-app fix raises the password dialog in V1, so no shot uses it |
| `fix_delay` | milliseconds | Pause after each step of a fix or a batch item reports `running`, so the running state can be captured. `60000` holds it there |
| `batch` | `ok` (default), `partial`, `timeout` | Outcome of every batch Apply (v0.3). `ok` replaces every touched fixture section by its passing variant, as `fix=ok` does. `partial` fails the second item at step 0 with `command_failed`. `timeout` stops at the first item's first step: nothing changes and every item is `not_run`. `cancelled` and `wrong_password` are still accepted and run every item, as `ok` does, since no batch raises the password dialog in V1 |

AI:

| Parameter | Values | Effect |
|---|---|---|
| `provider` | `apple` (default), `chatgpt`, `claude_plan`, `claude`, `ollama` | Pre-seeds `explainer.provider`. Only `claude` and `ollama` turn Developer mode on; `chatgpt` and `claude_plan` are for everyone (AI layer) |
| `ai` | `available` (default for `apple`; `not_connected` is the default for `chatgpt` and `claude_plan`), the Apple states `device_not_eligible`, `apple_intelligence_not_enabled`, `model_not_ready`, `helper_unavailable`, and the provider states `not_connected`, `connecting`, `needs_sign_in`, `limit_reached`, `plan_not_eligible`, `provider_unavailable`, `not_offered` | The initial availability of the seeded provider's fake explainer. With `provider=apple` (or none) only the Apple states apply. `not_offered` also disables that provider's row on the Connect screen. A state other than `not_connected`, `connecting` or `not_offered` counts as a sign-in on this Mac, so Settings shows Disconnect |
| `ai_until` | ISO date | The `until` reported with `limit_reached`; the card and the Explain disclosure print it as "It comes back at 18:00." Absent: "It comes back on its own." |
| `ai_ready` | milliseconds | Flips `model_not_ready` to `available` after this long, for the re-probe path |
| `explainer` | `not_configured`, `no_api_key`, `network`, `auth`, `timeout`, `rejected_output`, `refused`, `unknown`, `needs_sign_in`, `limit_reached`, `provider_unavailable` | Every explainer call fails with this reason. Absent: the fake explainer streams a canned answer |
| `connect` | `ok` (default), `closed`, `plan_not_eligible`, `unavailable`, `timeout`, `fetch_failed` | The outcome of every demo sign-in. `ok` turns the provider `available` and connected; the others land on the matching failed screen (`unavailable` is `provider_unavailable`; `fetch_failed` shows the "I couldn't fetch Claude's helper." screen for whichever provider was started, so pair it with `provider=claude_plan&claude_fetch=1` to see it after the fetching stage) |
| `connect_delay` | milliseconds, default `1500` | Wait per connect stage (the fetch, then the sign-in). `60000` holds a connecting screen for capture; `0` settles at the first 2 s poll |
| `claude_fetch` | `1` | A Claude sign-in shows the "Getting Claude ready." fetching stage before the browser stage |

The demo sign-in opens no browser page: `DemoAiConnect` plays the stages on timers and records `{ kind: "aiConnectStart", arg: provider }`, `{ kind: "aiConnectCancel", arg: provider }` and `{ kind: "aiDisconnect", arg: provider }` on `window.__talosDemoCalls`, never a URL. A cancelled AI request (the "Stop" button) is recorded as `{ kind: "aiCancel" }`. The Connect screen's "Not now" writes `aiAskedAt` into `talos.guided`; seed it with `memory={"version":1,"aiAskedAt":"<iso>"}` to see the end-screen row skipped.

App state:

| Parameter | Values | Effect |
|---|---|---|
| `reset` | `1` | Clears localStorage before boot |
| `dev` | `1` | Developer mode on (`developer.enabled`) |
| `onboarded` | `1` | Marks the app as onboarded, so the launch check-up starts on its own and the strip draws the gear; without it the home opens on "Check my Mac" |
| `licensed` | `1` | Pre-installs the demo licence. The watch is part of the full version, so the fishy and Settings watch shots carry it; without it the webview pushes `watch_set_profile` with `false`, the demo watch settles to calm with no items, and Settings shows no Watch section. `DemoWatch` also starts in the licensed state only with it, so a `watch=act` page records `watch:notified` only when licensed; the watch window (`watch.html`) is always licensed |
| `memory` | JSON | Seeds `localStorage["talos.guided"]`, the guided memory (snoozes, later counts, waiting, pending restart, the permission snooze, and the date each check was left alone by choice (`accepted`)) (v0.3) |
| `since` | `1` | Seeds a previous report with two fixed and one new finding, so the panel's eyebrow carries the since line (`home-result-since`) |
| `continue` | `home` (`guided` is read as `home` for one version) | Seeds `talos.continue` with `{ "kind": "home" }`, the relaunch continuation, so the app reopens on the home |
| `technical` | `medium` | Sets the profile's technical level, which makes the SSH key fixes (029) guided steps (v0.3) |

Watch (DESIGN-WATCH.md section 8; the window is served at `/watch.html` with the same parameters):

| Parameter | Values | Effect |
|---|---|---|
| `watch` | `calm`, `look`, `act`, `unreadable`, `first-run`, `paused`, `not-connected`, `look-empty`, `no-report` | The watch window state `DemoWatch` serves (DESIGN-WATCH-WINDOW.md contract J). `unreadable` carries three unavailable probes with reason `unsigned_build` (the socket table an unsigned build cannot read). `paused` sets `pausedUntil` an hour ahead; `not-connected` forces `ai: { enabled: false, provider: null }` and the window's Connect line; `look-empty` is keep_an_eye with no items and `rulesSince.appeared` 1; `no-report` has no last check-up. Every state but first run carries `nextCheckAt` 48 minutes ahead, `lastChangeAt` 3 days ago and the report `demo-report` (72, fair) with its next step `TL-MAC-001`. Absent: a calm, enabled, non-first-run state with no items. `act` also pushes `watch:notified` onto `__talosDemoCalls` at construction |
| `fishy` | `persistence`, `listener`, `guard`, `remote`, `admin`, `dns`, `backup`, `app`, `shell`, `exposure` | The top item's kind, which picks screen 1's headline and the signal set. Default `persistence` when `watch=act` or `watch=look`. `app` is an unchecked unsigned bundle with a library insert as its witness (Details: `Helper.app`, not signed); `shell` a changed `~/.zshrc` digest with the same witness (Details: the file path and "changed at"); `exposure` Internet Sharing on with AirDrop Everyone, and `fishyGate=1` starts it on the gate |
| `fishyGate` | `1` | Puts the item in `gated`, so the fishy flow starts on the "Did you just change this?" screen |
| `fishyWired` | `1` | `WatchDetails.wifiAvailable` is false, so the disconnect and recover screens show the wired variant ("Block incoming connections", "Allow incoming again") |
| `watchAi` | `off`, `apple`, `chatgpt`, `claude`, `limit` | The badge on Advise rows and whether a model sentence appears. `off` and `limit` give no sentence; `limit` also gives `lastVerdict: null`. It also decides the window's `ai` (`off` and absent: the switch off with ChatGPT still chosen; `limit`: ChatGPT on) and the judge's reason line (`chatgpt` and `claude` in every rating; `apple` never on calm; `off`, `limit` and absent none) |
| `watchReason` | `0` | Hides the judge's reason line (`WatchState.judge` null) |
| `watchNext` | `0` | Hides the "Up next" link (`WatchState.next` null) |
| `watch_flip` | `calm`, `keep_an_eye`, `act_now` | Flips the rating and the items to this value after `watch_flip_after` and emits `onState`, so `qa/motion.ts` can measure the status crossfade (DESIGN-PLAYFUL.md 3.9) |
| `watch_flip_after` | milliseconds, default `1000` | The delay before the flip; only read with `watch_flip` |
| `check_delay` | milliseconds | Holds `checking: true` for that long after "Check now", whatever `delay=` says; absent, the demo's own delay applies. For `walkChat`'s `chat-activity-watch-check`; `chat-watch-act-now-mid-chat` is served by `watch_flip=act_now&watch_flip_after=<ms>` |
| `ransomNote` | `1` | Ticks "I saw a message asking for money", so the do-not-pay row appears on the experts screen |
| `moved` | `1` | Seeds one moved-aside start-up file. Settings shows Moved aside with or without a licence. Put it back opens a confirmation before preview/apply. The demo move adds a row to the same list |
| `coverage` | `signed`, `unsigned`, `off`, `unlicensed` | The "What I watch" state (DESIGN-THREATS-V2.md section 4a): `unsigned` lists `probe.listeners` under `unsigned_build` (the bracket "needs a signed build" and the five gap rows), `signed` nothing unavailable (four gap rows), `off` the watch switch off (the off intro and the one "Turn the watch on" link), `unlicensed` starts `WatchState.licensed` false; the intro reads the licence gate, and `licensed=1` pushes `watch_set_profile` with `true`, so the unlicensed intro and no link appear only without `licensed=1` (the harness runs it on `G_FREE`). Absent leaves the state alone |
| `watch_open=coverage` | | Replays `watch:open { screen: "coverage" }` once, a tick after the app subscribes, with no question (`withWatchOpenScreenReplay` in `src/app/demo-boot.ts`, beside the chat draft's `withWatchOpenReplay`); the app opens "What I watch" on it |
| `watchMemory` | JSON | Seeds `localStorage["talos.watch"]`, the watch memory (snoozed signals, "This is fine" dates and counts, "Not now" per action, `fishyRanAt`, notified items), stored as given |
| `investigate` | `same`, `changed`, `unavailable`, `cap`, `limit`, `noprovider`, `off` | DESIGN-AGENT watch side (docs/design/DESIGN-AGENT.md section 4, Demo). What `DemoWatch.investigate(signalId)` plays: the rows are `investigationSet(signalId)` (three for a persistence or listener item, else the one owning probe), each a `running` emit then a terminal one on `onActivity`, `DEFAULT_WATCH_DELAY_MS` (400 ms) apart, then a re-rate through `rateWatch` that fires `onState`. `same` and `changed` give `done` rows with that word; `unavailable` gives `failed` rows; `cap` and `limit` run the rows with `same` and carry `roundReason` `cap_reached` or `limit_reached` on the last emit; `noprovider` and `off` run the rows with `same`, `roundReason` `no_provider` or `ai_off`, and no reason line. The judge's reason line (`DEMO_INVESTIGATE_REASON`) sits on the first row only, with `watchAi` naming a provider and only for the three word values. A state that is not enabled and licensed answers `watch_off`; an id with no item, or one whose `investigationSet` is empty (`sig.login_items_count`, `sig.authorized_keys_changed`, `sig.sshd_config_changed`), answers `no_item`. Absent reads as `same` |
| `closeWatch` | `60` | DESIGN-AGENT watch side. Seeds `closeWatchUntil` an hour ahead with `everyMinutes` 15, as `watch_close_watch(60)` leaves the state, so `watch.html?watch=calm&closeWatch=60` reads the window's closer line "Checking every 15 minutes until HH:MM" (`WATCH_WINDOW.closerWatch`) |

The chat (docs/design/DESIGN-CHAT.md section 7, docs/design/DESIGN-CHAT-UI.md section 5, docs/archive/DESIGN-HOME-V2.md section 3). The chat sits beside the check-up panel on every home shot; `provider=chatgpt&ai=available` connects it, and without a provider it answers the typed forms only:

| Parameter | Values | Effect |
|---|---|---|
| `chat_reply` | `urgent`, `disk` (default), `leave_disk`, `cannot`, `outside`, `inject`, `too_many`, `app_voice`, `long`, `watch`, `remind`, `writeup`, `whatif`, `investigate`, `greeting`, `recipe` | The canned reply the fakes stream for a typed turn; `inject`, `too_many` and `app_voice` exercise the validator, `long` the pill, `watch` the `open_watch` card; `remind`, `writeup` and `whatif` name DESIGN-AGENT's intents and land their app answers after the block; `investigate` names the gated kind, which the validator drops while `WATCH_AGENT_PORTS_READY` is false; kept since the flag flipped (DESIGN-AGENT chat side): the reply names the live watch item, so it is kept when `allowed.investigate` has that id and dropped otherwise; `greeting` is a two-paragraph reply in the model's own voice with no intent and no related id, so nothing is attached; `recipe` (iteration 5 section 8) names one `fix_recipe` with two of the four batch ids plus 022, so the recipe card lands with two rows ticked, two unticked and the foot line |
| `remind` | `due` | Patches the stored `memory` (or `{"version":1}`) with `reminders` and `snoozed` for `TL-MAC-002` at yesterday 09:00, so the opening carries the reminder line and the firewall card is live (`withDemoReminder` in `src/app/demo-boot.ts`) |
| `writeup` | `1` | Opens the write-up card on the opening once (`window.__talosDemoChat.openWriteUp`) |
| `writeup_save` | `saved`, `cancelled` | DESIGN-AGENT chat side. What the demo's write-up port answers to "Save as a file…" (`DemoWriteUp`): `saved` draws "Saved." beside the link, `cancelled` draws nothing. The call is recorded on `__talosDemoCalls` as `writeup_save` with the text's length as `arg`, never the text. Absent reads as `saved` |
| `chat_fail` | any `ExplainerFailure` (`limit_reached`, `needs_sign_in`, `provider_unavailable`, `rejected_output`, `too_long`, `busy`, `cancelled`, ...) | Fails the next turn with that reason before any partial |
| `chat_fail_after` | `N` | With `chat_fail`: streams N partials first, then fails |
| `chat_fail_once` | `1` | With `chat_fail`: the first chat call of the page fails, every later one answers (the busy re-send shot, `chat-busy-explain`) |
| `explain_delay` | milliseconds | Holds each explain this long before its first field streams (the queued-turn and Explain-queue shots) |
| `chat_first_partial` | milliseconds | Holds the first partial this long (`9000` for the still-waiting line, `60000` for the caret-alone shot) |
| `chat_divider` | `1` | Dates the opening eleven minutes back (`window.__talosDemoChat.openingAgoMs`), so the next message draws the time divider |
| `watch_open=chat` with `question` | text, at most 500 characters | Replays `watch:open { screen: "chat", question }` a tick after the app subscribes, through a wrapper over the watch port (`withWatchOpenReplay` in `src/app/demo-boot.ts`), so `demo-watch.ts` is untouched until the real emit lands; the chat takes it as a draft |

The watch params the chat walk reuses: `watch_flip=act_now&watch_flip_after=<ms>` flips the rating while the chat is on screen (`chat-watch-act-now-mid-chat`) and `check_delay=<ms>` holds `checking: true` after "Check now" (`chat-activity-watch-check`, run at real pace so the 20 s fallback stays away). Calls are recorded as `{ kind: "chat", ... }` with the question as `prompt` and never the context.

`DemoWatch` (`src/adapters/demo-watch.ts`) records `{ kind, arg }` on `window.__talosDemoCalls` for `watch_check_now`, `watch_pause`, `watch_acknowledge`, `watch_answer_gate`, `watch_snooze`, `watch_set_enabled`, `watch_set_interval`, `watch_set_notify`, `watch_set_profile`, `watch_request_notify_permission`, `watch_action_preview` and `watch_action_apply` (with the `watch.*` id), `watch_open_source` (the action id, never a URL), `watch_open_main` (the screen word, never the question typed in the window), and the `watch:notified` event. It has no autostart method; `autostartIsEnabled()` stays on `DemoWatch` only, so the harness reads the demo's login item. `arg` is an id, a boolean or a number; a URL, a path or profile text is never recorded. Plans expire after five minutes like `DemoFixPort`'s.

Daily reading (DESIGN-DAILY.md section 5, "Demo"):

| Parameter | Values | Effect |
|---|---|---|
| `daily` | `calm` (default), `fix`, `act`, `fog`, `first`, `checked`, `none` | The seeded `daily.json` history `DemoDaily` serves (`src/adapters/demo-daily.ts`). `calm` is 30 rows at 72 with 24 cycles each; `fix` is a week from 68 to 72 on day 4 with one fix in the app; `act` a week with an act now and three changes on day 5, then two worth-a-look days (pair it with `watch=look` or `watch=act` for the live word); `fog` 30 calm rows then today with cycles, no check-up, no score and every probe unavailable; `first` one row, today; `checked` six calm rows then today with no cycle. `none` is empty and inert: no row is ever written, so the card and the plan line never appear. The param touches `DemoDaily` only, never `DemoWatch`. Every landing records through the core reducers, so a scored check-up clears `fog` on the dev machine; the fog shot runs on `fixture=all-unavailable`, whose check-up lands unscored |
| `today` | `YYYY-MM-DD` | Pins the day the reading keys on (`window.__talosDemoToday`, read by `dailyNow()` in `src/daily/clock.ts`, as local noon) and the seed's end date, so the rows and the bars are stable. Absent: the real local date |
| `daily_reading` | `1` | Seeds the daily slot of the in-memory `last-brief.json` (`DemoBriefStore`) with a canned paragraph keyed on today and named for the URL's provider (default `chatgpt`), so the week screen and the Overview card show it with zero calls. Pair it with `provider=chatgpt&ai=available` (or the Apple default): the slot is shown only while that provider is available |
| `daily_fail` | an `ExplainerFailure` | Fails the daily moment of the checkup task with that reason; the other moments answer as `brief=` says |

The journal (DESIGN-JOURNAL.md section 8):

| Parameter | Values | Effect |
|---|---|---|
| `journal` | `week` (default), `month`, `empty` | The lines `DemoJournal` serves (`src/adapters/journal.ts`, seeded by `src/adapters/demo-journal-seed.ts`, a copy of the core test seed). `week` is seven days of hourly cycles (168, two changes), one check-up with `browsers` and `loginItems` unavailable, three fixes of which one did not change and one failed, and 31 model calls (24 by the watch, 7 in the chat): the figures of the chat's "What did you check?" message. `month` is thirty days with a daily batch and calls on every task and provider, the scope-trimming case. `empty` is no line at all. Dates are relative to `today=` when given (local noon), else the real clock. Every append from the app is recorded as `journal_append` with the kind word as `arg`; `journal_clear` is recorded with no `arg` |
| `journal_export` | `saved` (default), `cancelled`, `failed` | What "Export the log" in Settings, Privacy answers: `saved` draws "Saved." under the row and records `journal_export` with the file's byte count as `arg`; `cancelled` draws nothing and records `0`; `failed` rejects with `command_failed`, draws "I couldn't save it there." and records `0`. Never the scope, a line or a path |

The checkup task (DESIGN-AI-PRESENCE, "As built"):

| Parameter | Values | Effect |
|---|---|---|
| `brief` | `none` (default), `canned`, `slow`, `rejected` | What the fake explainers answer the `checkup` task. `none` answers `not_configured`, so the regression walk's opening and plan stay bare; `canned` answers the canned reading after 1200 ms (0 under `pace=0`): the plan summary and one line per step from the profile and the catalogue, the end reading naming the fixed rules, the daily paragraph from the day's worst rating and fixes; `slow` the same after 8000 ms; `rejected` a summary with a fenced block, which the validator rejects. Every call is recorded as `{ kind: "checkup", arg: <moment> }`; the brief store records `briefSave` and `briefClear` |

`DemoDaily` records `{ kind: "dailyRecordLanding", arg: score }`, `{ kind: "dailyRecordScore", arg: score }` and `{ kind: "dailyRecordFix", arg: count }` on `window.__talosDemoCalls`; the number only, never a date.

`pace=0` also collapses the guided auto-advance and flash timers (v0.3).

Example: `http://localhost:1430/?reset=1&fixture=all-unavailable&onboarded=1&delay=0&pace=0`.

What the demo adapters do (`src/adapters/demo.ts`):

- Collect emits `started` then `ok` or `unavailable` per section in `SECTION_KEYS` order, honours cancel, then resolves the fixture. Rechecks return the fixture section again unless `fix=ok` or `poll_after` has replaced it with a passing variant.
- `DemoFixPort` answers `fix_preview` with a plan built from the catalog entry, runs `fix_apply` through the phases above with `fix_delay` between them, and records every call on `window.__talosDemoCalls` as `{ kind: "fixPreview" | "fixApply" | "fixCancel" | "fixReveal", ... }`. Nothing is applied and no URL is ever recorded. From v0.3 `previewBatch` builds the items from the catalog and `applyBatch` honours `batch=`; they are recorded as `{ kind: "fixPreviewBatch", arg: ruleIds }` and `{ kind: "fixApplyBatch", arg: planId }`.
- `DemoAppleExplainer` streams the canned explanation in 40 ms word chunks and passes core's validators: a prioritisation is a permutation of the eligible ids and no text contains a command line. `DemoProviderExplainer` does the same for `chatgpt` and `claude_plan`, reading its availability from `DemoAiConnect`, so a connect that finishes in the demo turns the provider available at once and Disconnect turns it `not_connected`.
- The licence accepts two keys: `TL1.DEMO` for typed entry (plan personal, 1 seat, id `demo`, tag `deadbeef`), and `DEMO_LICENSE_KEY_PASTED` (`TL1.` + `DEMO` five times + `.` + 64 `D` characters), which matches the paste regex so the `lock-licence-pasted` shot exercises auto-verify. Any other key is rejected as unsigned. Remove clears it.
- Secrets and the last report live in memory and vanish on reload. Settings use localStorage as in the real app.
- Opening a System Settings pane, the buy page and restart open nothing. Each call is pushed onto `window.__talosDemoCalls` as `{ kind: "openSettingsPane", arg: pane }`, `{ kind: "openBuyPage" }` or `{ kind: "restart" }`, so a script can assert on it.
- "Remove Talos from this Mac" (Settings, Privacy) removes nothing: `DemoRemoval` records `{ kind: "remove_talos_data" }`, answers a summary with nothing failed and nothing kept, and Quit records `{ kind: "app_quit" }`.

## Screenshots

```sh
cd apps/desktop
pnpm exec tsx qa/snap.ts --port 1430 --out qa/screenshots/<name> [--only expert|guided|ai|watch|accept|chat|daily]
```

Walks the expert screens over the home (P0, DESIGN-SIMPLE section 1: every shot boots the home, lets the launch check-up land, and reaches the Overview through the check-up panel's foot "Details" link (`openOverview`, DESIGN-HOME-V2 section 2), the list through the score card's "All checks" link (`openFindings`) and Settings through the strip's gear (`openSettings`); `goHome` presses Back until none remains), then the home's own shots, then the AI-layer screens, then the watch window and the fishy flow, then the accept and chat walks (`--only` limits the run to one of the six), and saves each screen in light and dark at 1100x760 and 900x600 as `<screen>-<variant>-<scheme>-<width>.png`. Screenshots are full page: the content column is unrolled and the viewport grows until the document fits (up to three passes, because the guided top padding steps up once the window passes 700 px tall), so the whole screen is visible, the sidebar's foot included. A shot with its own `size` (the watch window) is captured at that size only and is not unrolled. A shot with `viewport: true` (every `home-*` and `chat-*` shot of the home) is the window as it shows: no unroll, no growth, motion frozen (`freezePage`), since the panel scrolls alone and the 900 stack keeps its sticky feet; one with `sizes` is captured at those sizes (the home's result and chat states add 1512x900); one with `stacked: true` is scrolled to the chat pane first under 1100 px (`prepareShot`), as the mock reads. The list of files is printed to stdout. `qa/screenshots/` is git-ignored. Shots marked volatile capture a moving state and may differ between runs. Exit 0 is clean, 2 means the walk finished with layout warnings (see the watch section), 1 is a failed assertion or a crash.

When another session edits the checkout, run the walks against a static build rather than the dev server, which reloads the page mid-walk on every save: `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist && pnpm exec vite preview --outDir /tmp/talos-demo-dist --port 1509`, then pass `--port 1509` to the script (`ensureServer` reuses a port that answers). Rebuild after the last source edit.

The v0.1 shots that survive: Overview, Findings, a free and a locked finding, Settings with Developer mode off and on, a finding with Terminal commands, an AI explanation on a non-free finding (`explain-free`: the AI card idle above the fix lock, whose body names every fix, Check again and the menu bar watch), an AI explanation and a suggested order, the Couldn't-check cards on `all-unavailable`, Overview on `hardened` and `fresh-install`, Overview and Findings on `windows-minimal`. About is a Settings section now, so the two About shots are part of `settings-reduced` and `settings-licensed`. Back from a finding is the "‹ Findings" button.

Added in v0.2, each in both schemes and both sizes:

| Group | Shots |
|---|---|
| Overview and Findings | `overview-inline-actions`, `overview-transition` (100 ms after `presented`), `findings-cost-words` |
| Fix sheet | `finding-firewall-pane` (the firewall's page: one action, "Open System Settings", which records `openSettingsPane` and no `fixPreview`), `fix-confirm-user` (`fail=013`, the user-level screen saver fix; the sheet never mentions a password), `fix-running` (volatile), `fix-done`, one shot per `FixError` but `wrong_password`, named `fix-<error>` with underscores turned into hyphens (`fix-cancelled`, `fix-command-failed`, `fix-timeout`, `fix-precondition-changed`, `fix-plan-expired`, `fix-invalid-choice`, `fix-invalid-input`, `fix-not-in-catalog`, `fix-busy`), `fix-still-failing`, `fix-passphrase`, `fix-watching`, `fix-passed` |
| Permissions | `permission-watching`, `permission-granted`, `permission-reopen`, `permission-prompting` |
| AI | one shot per availability state, named `ai-<state>` with underscores turned into hyphens (`ai-device-not-eligible`, `ai-apple-intelligence-not-enabled`, `ai-model-not-ready`, `ai-helper-unavailable`), `ai-failed` (`explainer=network`), `ai-streaming` (volatile), `ai-ready` |
| Licence and Settings | `lock-licence-pasted`, `settings-reduced`, `settings-dev-on` |
| Window | `window-inactive` |

Assertions in the walk: the opening is not reached before 6000 ms after the paced launch check-up starts (4500 ms with reduced motion); the "Checking your Mac. n of 17 areas." line advances; the Cancel icon button and every sheet's primary button sit above the 600 px fold at 900x600; `window.__talosDemoCalls` records the expected preview and apply calls and never a URL.

The v0.3 walk-through (the welcome, scanning, since, plan, step, paywall and end screens and the sidebar, DESIGN-V03.md section 7) is gone with the deletions pass (DESIGN-SIMPLE section 7); none of its shots is left in `harness.ts`. `guided-stopped`, `guided-failed` and `guided-wide` live on as `home-stopped`, `home-failed` and `home-wide`, and `finding-back-from-overview` stays in the expert walk (the strip's `button.toolbar-back` reads "Back to Overview"; after Back the focused element is the card's `a.finding-card-title`). The home's shots and assertions are under "The home, version 2" below.

Added for the AI layer (DESIGN-AI.md section 11), each in both schemes and both sizes, axe on all. Base `G` is `reset=1&onboarded=1&delay=0&pace=0` on `dev-machine`; `CHATGPT` is `G&provider=chatgpt&ai=not_connected`, `CLAUDE` the same with `claude_plan`, `EXPERT` is `G&provider=chatgpt`:

| Group | Shots |
|---|---|
| Not now | `guided-connect-not-now` ("Not now" on Connect goes back to where it was opened from, Settings, and writes `aiAskedAt`) |
| Connect | `guided-connect` (from "Connect my AI": three native radios, ChatGPT selected, "Connect ChatGPT", the disclaimer as `p.guided-meta.guided-connect-note` after the radiogroup and before the primary with no control in it, "Not now" above the 600 px fold), `guided-connect-claude-selected` (the primary follows the selection), `guided-connect-not-offered` (`ai=not_offered`: the ChatGPT row disabled with "Not available yet", "Connect Claude"), `connect-from-settings` (the same screen reached from Settings "Change"; the reach proves "Not now" lands back where it came from; `connect-from-ask` is retired with the Ask screen) |
| Connecting | `guided-connect-chatgpt-waiting` (volatile, `connect_delay=60000`), `guided-connect-claude-fetching` (volatile, `CLAUDE&claude_fetch=1&connect_delay=60000`), `guided-connect-claude-waiting` (volatile), `guided-connect-done` (volatile, `connect=ok&connect_delay=0&pace=2` so the tick stays 2800 ms) |
| Connect failures | `guided-connect-cancelled` (Cancel on the waiting screen), `guided-connect-failed-closed`, `guided-connect-failed-plan`, `guided-connect-failed-unavailable`, `guided-connect-failed-timeout` (`connect=closed|plan_not_eligible|unavailable|timeout&connect_delay=0`), `guided-connect-failed-fetch` (`CLAUDE&claude_fetch=1&connect=fetch_failed`), `guided-connect-choose-another` (after the plan failure, the failed row still selected) |
| Settings | `settings-your-ai-connected`, `settings-your-ai-not-connected`, `settings-your-ai-needs-sign-in`, `settings-your-ai-limit-reached` (`ai_until` today 18:00), `settings-your-ai-not-offered` (`EXPERT&ai=<state>`), `settings-your-ai-disconnected` (after Disconnect) |
| Overview | `overview-ai-<state>` for the seven provider states, underscores turned into hyphens (`overview-ai-not-connected` also opens Connect and returns), `overview-ai-connected` (`licensed=1`, the suggested order with no badge), `overview-ai-free` (the same without a licence: the card is idle, "Suggest an order" produces the order, no licence field) |

AI-layer assertions: every guided shot passes `assertGuidedScreen` (one primary on choose and failed, none on waiting, fetching and done, Cancel the only link on the browser screen and no link on the Claude fetch, primary and link above the fold at 900x600); the Connect screen shows no progress line; the headline, sentence and primary of each failure match DESIGN-AI.md section 4; the end row's `aria-label` is "Get things explained. Connect the AI you already use" with no literal separator and a height of at least 44 px; the row never becomes the "Do this next" card; the progress total does not drop across the connect detour; the Settings pill word and the presence of Disconnect follow the state and no password field is drawn; the sidebar's "Chat" row opens the guided shell and never the chat while nothing is connected; each Overview card carries the spec line and its one action (none for `limit_reached`, which prints `.ai-card-until`); `__talosDemoCalls` records `aiConnectStart` with `chatgpt` or `claude_plan`, `aiConnectCancel` on Cancel, `aiDisconnect` on Disconnect, and never a URL.

Added for the menu bar watch (DESIGN-WATCH.md section 9), axe on all. The window shots load `${baseUrl}/watch.html?<query>&pace=0` and are captured at 320 px wide and the state's own height, the one the sum rule of DESIGN-WATCH-WINDOW.md gives the real window (`src/watch/height.ts`, the same rule as `tray.rs` `window_height`, both pinned to the `heights` key of `packages/core/fixtures/watch-cases.json`; `WATCH_WINDOW_SHOTS` in `harness.ts`, `Shot.size`, `captureWholeScreen(..., { fixed: true })`), so a shot shows any clipping the window would. The file name carries the width, `watch-window-<state>-<scheme>-320.png`. The fishy shots use base `G` = `reset=1&fixture=hardened&onboarded=1&delay=0&licensed=1&pace=0` (`G_FREE` is the same without `licensed=1`), which lands on the end screen at once, with `watch=act` so the end screen shows the watch's act-now card; every flow is opened from that card's "See what to do", in both schemes and both sizes:

| Group | Shots |
|---|---|
| Watch window | The shots, each `name` (`query`, height): `watch-window-calm` (`watch=calm&watchAi=chatgpt&watchReason=0`, 280: the authored line, the score, "Up next", the ask field; "What changed?" is typed and Enter records `watch_open_main` with `chat` and clears the field), `watch-window-calm-reason` (`watch=calm&watchAi=chatgpt`, 332: the judge's line with "ChatGPT, not verified"), `watch-window-look` (`watch=look&watchAi=chatgpt&watchReason=0`, 316: after a "Check now": "Checking now", then "Checked just now"), `watch-window-look-reason` (`watch=look&watchAi=chatgpt`, 396: the reason line under the why; "Ask why this matters" is clicked and records `watch_open_main` with `chat`), `watch-window-look-empty` (`watch=look-empty&watchAi=chatgpt`, 324: "Your last check-up found 1 new thing."; the link reads "Ask what changed", never "Ask why this matters", since there is no item), `watch-window-act` (`watch=act&watchAi=chatgpt&watchReason=0`, 324: the source line, `watch:notified`), `watch-window-act-reason` (`watch=act&watchAi=chatgpt`, 404: the reason line under the primary), `watch-window-first-run` (`watch=first-run`, 170: the timer sentence and "Start me when you log in"), `watch-window-paused` (`watch=paused`, 152: "Paused until HH:MM", "I'll check again when the hour is up.", no field) |
| Gate | `guided-fishy-gate` (`fishy=remote&fishyGate=1&watch=act`: "Did you just change this?", primary "No, I didn't", link "Yes, that was me"), `guided-fishy-gate-exposure` (`fishy=exposure&fishyGate=1&watch=act`: the body "A sharing setting was switched on at HH:MM.", no `watch:notified`) |
| Noticed | `guided-fishy-noticed-persistence`, `guided-fishy-noticed-listener`, `guided-fishy-noticed-guard`, `guided-fishy-noticed-remote` (reached through the gate's "No, I didn't"), `guided-fishy-noticed-admin`, `guided-fishy-noticed-dns`, `guided-fishy-noticed-backup`, `guided-fishy-noticed-app` (Details opened: the bundle name, its path, "not signed" and Reveal in Finder), `guided-fishy-noticed-shell` (Details opened: the file path and "changed at HH:MM", no Reveal), `guided-fishy-noticed-exposure` (reached through the gate's "No, I didn't") (`fishy=<kind>`, one per headline, Details closed unless said), `guided-fishy-noticed-details` (Details open: the three local lines, the ransom box, Reveal in Finder, the phase line and the source button) |
| Disconnect | `guided-fishy-disconnect` ("Turn Wi-Fi off"), `guided-fishy-disconnect-wired` (`fishyWired=1`, "Block incoming connections") |
| Stop | `guided-fishy-stop` ("Stop it", reached by running Wi-Fi off), `guided-fishy-stop-no-entry` (`fishy=listener`, the "Quit the program named in Details" body with "Block incoming connections") |
| Eradicate and experts | `guided-fishy-eradicate` ("Move it aside" for a user start-up file, reached by running Stop it), `guided-fishy-experts` (the move adds one undo row, then the expert list has "Done" and no link), `guided-fishy-experts-details` (the first row open: "Decided by the app itself", the source line, the source button), `guided-fishy-experts-model` (`watchAi=chatgpt`: the model sentence, then "ChatGPT" alone as the meta word), `guided-fishy-experts-ransom` (`fishy=dns&ransomNote=1`, the do-not-pay row present), `guided-fishy-experts-app` (`fishy=app`: Wi-Fi off leads straight to the experts, no stop or eradicate screen, the seven base rows) |
| Review and undo | `home-watch-look-reviewed` (`watch=look&fishy=app&watch_open=watch`: finishing the flow removes its Show me primary); `settings-moved-aside-free` (`moved=1`, no licence), `settings-moved-aside-confirm` (Cancel focused, no preview yet), `settings-moved-aside-restored` (preview/apply use `watch.put_back_user_agent`, the restored row disappears) |
| What I watch | `coverage` (`G&coverage=unsigned`, Settings then "What I watch": the title, the five group headings, "network services (needs a signed build)", five gap rows, no primary, no `.guided-link`, the strip's `button.toolbar-back` reads "Back to Settings" above the fold and returns to Settings), `coverage-signed` (`coverage=signed`: no bracket, four gap rows), `coverage-off` (`coverage=off`: "The watch is off. I look at these when you open me." and the one link "Turn the watch on"), `coverage-unlicensed` (`G_FREE&coverage=unlicensed&watch_open=coverage`: reached by the replayed open event since Settings has no Watch section; "I look at these each time you open me.", no link, never the full version), `settings-watch-coverage-link` (Settings licensed: the one link under the Watch section after the not-antivirus sentence, whose tap lands on the title) |
| Recover | `guided-fishy-recover` ("Turn Wi-Fi on"), `guided-fishy-recover-wired` ("Allow incoming again") |
| Privacy (DESIGN-JOURNAL section 8) | `settings-privacy` (`G&guided=0&journal=week`: the section between Licence and Developer mode, the two read lists under "What I read" and "What I never read" (four rows each), the provider sentence, the two permission rows (Full Disk Access, Automation) with their status words, no `#permissions-heading`, the "I keep a log" paragraph, the "Export the log" row with its one Export button, the "Clear the log" link, no "Saved.", no Developer line, no `a`, nothing recorded), `settings-privacy-exported` (volatile, `journal_export=saved`, Export pressed: "Saved." as a status under the row, `journal_export` once with a positive number and no text), `settings-privacy-cleared` (volatile, the link pressed: "Cleared." for 1.5 s, `journal_clear` once, no dialog), `settings-privacy-dev` (`dev=1`: the muted "{lines} lines, {kb} KB" line from `journal_read`'s counts). Every shot asserts no journal record carries a rule id, a signal or probe id, a slash or a `prompt`, and `assertNoUrlRecorded` |
| Settings | `settings-watch` (`licensed=1`: the Watch section second in Settings, after Your AI: the watch switch with "It starts when you log in. With this off, I only check when you open me.", the segmented "How often", the notify switch "Tell me when something needs a look" with its two-grade description, the not-antivirus sentence, no "Start when I log in" switch; the watch switch records `watch_set_enabled` alone either way, never `autostart_enable` or `autostart_disable`, and the demo's login item follows it (on at launch, off after the switch goes off, on again after it goes on), as Rust's `watch::sync_login_item` does inside the call), `settings-watch-locked` (`G_FREE&guided=0`: no Watch section and no watch switch, Your AI first, no `#checkup-heading`, the Licence section with "Free: the check-up, how to fix urgent things yourself, and AI on this Mac", the paid line naming the watch and the one licence field, `watch_set_profile` `false`), `settings-watch-unlock` (the same screen with the demo key pasted: the Watch section appears after Your AI with its defaults (watch on, every hour, notify on), `watch_set_profile` `true`, `watch_request_notify_permission` exactly once, `notifyAskedAt` written, no `autostart_enable`, and the demo's login item on after the licensed push), `settings-your-ai-about-you` (`G&guided=0`: the "About you" `details.settings-disclosure` is the last row of Your AI, closed, with the one-line profile summary; no "About you" section and no profile form under Developer mode; the shot is taken with it open on the four profile questions) |

Watch assertions: every fishy shot has exactly one `.button-primary` with the spec's label, the spec's one `.guided-link` or none, no `.guided-progress`, the expected number of `.guided-source` lines (one on every screen that suggests an action, two on the disconnect screen), Details closed unless the shot opens it, and never an `input[type='password']`; the admin rows (Wi-Fi, block incoming, allow incoming) show the password line and the user-level stop row does not; every headline is free of machine text; screen 5's main `.guided-end-list` holds seven rows (eight with the ransom row), no `a`, and no button but the rows themselves, with Lockdown Mode under "More experts suggest"; an open Details shows a `.fishy-phase` line and a `button.fishy-source-button` and no `a`; the watch window is 320 px wide with no sideways overflow, shows at most one `.button-primary` (one on the look and act shots, none on the calm, first-run and paused ones), the status icon and word together, a "Checked ..." line, the two footer links, the source line on `act` only and never the evidence sentence, no `[title]` anywhere in `main.watch`, no `.guided-model-badge` and no "Not verified" or "Written by" text, one visually hidden `h1` reading "Talos Labs" as the only heading and no row of its own, the judge's `.guided-model-line` holding the sentence and one `span.visually-hidden` with the model's name ("ChatGPT" on the `watchAi=chatgpt` shots) and a model line on exactly the `-reason`, `-calm-unreadable` and `-look-empty` shots, the ask field on the calm shots with an AI only, the Connect line on `-calm-not-connected` only, "Up next" on `-calm-reason` and not on `-calm-no-report`, the unreadable row's text naming the areas and "Not available in this build", `watch_open_main` recorded with `chat` after Enter in the field and after "Ask why this matters" and never the question text, and `watch_request_notify_permission` never recorded on a window page; with `licensed=1` Settings shows the Watch section after Your AI with the defaults (watch on, every hour, notify on), and unlicensed it shows no Watch section and the Licence section names the watch; `__talosDemoCalls` records `watch_action_preview` and `watch_action_apply` with `watch.*` ids (`watch.wifi_off`, `watch.stop_user_agent`, `watch.block_incoming`, `watch.wifi_on`), `watch_open_source` with an action id, `watch_answer_gate`, `watch_acknowledge`, `watch_snooze`, `watch_check_now`, `openSettingsPane` with `login_items`, never `autostart_enable` or `autostart_disable` (Rust writes or removes the login item inside `watch_set_enabled` and `watch_set_profile`, and the demo mirrors it), `watch_set_notify` and `watch_set_interval` from their controls, `watch:notified` on every licensed `watch=act` page that is not gated and never on `calm`, `look`, `unreadable`, `first-run`, a gated item or an unlicensed page, never a URL (`assertNoUrlRecorded`), `watch_set_profile` with `true` on every licensed page and `false` on every unlicensed one, and `watch_request_notify_permission` never on a page load and exactly once after the Settings notify switch turns on, the Welcome button is pressed, or a pasted key activates the watch (`settings-watch-unlock`; the paywall and lock pastes record it too, as `notifyAskedAt` in `talos.watch` is still null there); `localStorage["talos.watch"]` gains `normalForMe` and `acknowledgeCount` after "This is fine", `actionNotNow` and `snoozedSignals` after "Not now", and `fishyRanAt` after the flow ends. DESIGN-AGENT watch side: `__talosDemoCalls` also records `watch_investigate` with the signal id (once per "Look into this" tap, refusals included) and `watch_close_watch` with `60` from the chat only (the recover screen sets the day through `watch_action_apply` with `watch.wifi_on` or `watch.allow_incoming` and records no `watch_close_watch`), and never a URL or a path. `DemoWatch` also sets `window.__talosDemoWatch` to itself, so a script can call `investigate` and subscribe `onActivity` on the static build without the chat UI.

Added for "Leave it alone, I know the risk" (DESIGN-ACCEPT.md section 7), each in both schemes and both sizes, axe on all. Base `A` is `reset=1&fixture=dev-machine&onboarded=1&delay=0&pace=0`; `<accepted 001>` is `memory={"version":1,"accepted":{"TL-MAC-001":"2026-10-10T09:00:00.000Z"}}`, URL-encoded:

| Group | Shots |
|---|---|
| Finding detail | `finding-detail-offer` (`A&guided=0`, the disk finding: the fix card, then `.accept-offer` with its sentence and the "Leave it alone, I know the risk" button, no strip), `finding-detail-left-alone` (`A&guided=0&<accepted 001>`, the same finding from Findings: `.accept-strip` reads "You chose to leave this on 10 October. It still counts against the score." with "Ask me again", the "Left alone" pill in `.detail-meta`, no fix card, no lock, the AI card and the recheck card), `finding-detail-ask-again` (the same start; "Ask me again" is pressed, the fix card and the offer come back, the strip is gone and the entry is cleared) |
| Findings and Overview | `findings-left-alone-pill` (`A&guided=0&<accepted 001>`: inside "Needs fixing" the last card is the disk with the "Left alone" badge and no AI rank; the group count equals the card count and the Overview tile), `overview-chosen-line` (`A&guided=0&provider=chatgpt&ai=available&<accepted 001>`: `.score-chosen` reads "1 thing you chose to leave still counts.", "Next three fixes" keeps its heading without the disk, "Suggest an order" renders no disk row under any heading) |

Accept assertions: `__talosDemoCalls` records no `fixPreview`, `fixApply`, `fixPreviewBatch` or `fixApplyBatch` after an acceptance and never a URL.

Added for the chat (docs/design/DESIGN-CHAT.md section 8, docs/design/DESIGN-CHAT-UI.md section 7), `walkChat`, each in both schemes and both sizes, axe on all. Base `C` is `reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available&licensed=1` since the tiers of 2026-10-20 (`C_LICENSED` names the same base); `C_FREE` is the same Mac with `provider=apple` and no licence:

| Group | Shots |
|---|---|
| Opening | `chat-reduced-motion` (`reducedMotion: "reduce"`), `chat-dev-calls` (`C&dev=1`: "Calls this check-up: 0"), `finding-back-from-chat` (volatile, `C&chat_reply=cannot`, typed: the Details card's primary opens the finding in the expert shell, the strip's Back reads "Back to Chat" and no `main .toolbar-back`; Back returns to the chat with the person turn intact and no Back on the home) |
| Model turns | `chat-stopped` (Stop: "Stopped.", the "Send again" chip, no model block), `chat-still-waiting` (volatile, `chat_first_partial=9000`: "Still waiting for ChatGPT."), `chat-still-waiting-paced` (volatile, `chat_first_partial=9000` at the real pace: at 7 s after Enter the Writing line and no still-waiting line, at 8.5 s the still-waiting line and no Writing line, and once `.model-text` has text neither line), `chat-model-cards` (`chat_reply=disk` at the real pace, since `pace=0` turns motion off and coalesces partials at 400 ms: the block sampled every 30 ms while it streams, at least twelve distinct text lengths with no badge at any sample, then two `p` paragraphs, a card under the block, one call), `chat-greeting` (`chat_reply=greeting`, "hi": two paragraphs, no card, no row, no notice, one call), `chat-dropped-reply` (`chat_fail=rejected_output`: the "I couldn't use that answer" line, no model block, no badge, no card, "Send again" under the person's turn, one call), `chat-comma` ("," in the field: Send disabled, Enter sends nothing, no call), `chat-limit-notice`, `chat-signed-out-notice`, `chat-did-not-answer`, `chat-too-long` (`chat_fail=`: the notice, no model block, one call), `chat-apple-derived-row` (`provider=apple&chat_reply=too_many`: `data-provider="apple"`, no badge, and "Details:" rows from `relatedRuleIds`, never a live card, and no row for the disk the live card already names), `chat-busy-explain` (volatile, `chat_fail=busy&chat_fail_once=1` at the real pace: the turn comes back busy once and reads the reworded `CHAT.busyExplain` ("One moment ...") in a `.chat-notice-block` with no `.chat-chip`, the one `.chat-person` kept, the dots and Stop, then the reply under the same turn with no second person turn, never "didn't answer" or "Try again"; two chat calls, meeting point 7) |
| Agent | `chat-opening-reminder` (`C&remind=due`: the lead "You asked me to bring this up today: The firewall is off." once, the firewall card live ahead of the disk, the reminder cleared from `talos.guided`), `chat-remind-sunday` (typed "remind me on Sunday": the date is a Sunday), `chat-whatif` (typed on the firewall: the cost line alone, the why is the card's, "Leave it alone" chip, no second line), `chat-whatif-critical` (the disk: the cost line then "This is the one that would hurt most.", the disk's card live), `chat-writeup` ("Write this up": `pre.chat-writeup` starts with the title, no `/`, no "Where:", no rule id, one primary "Copy it", no link), `chat-model-remind` (`chat_reply=remind`: the reminder answer after the block, one call, the date written), `chat-model-investigate-dropped` (`C_LICENSED&chat_reply=investigate`: the reply lands, no card, no notice, one call). Chat side of the watch port: `chat-investigate` (volatile, `C_LICENSED&watch=act&watchAi=chatgpt&investigate=changed&fix_delay=60000`, the "Look into this" chip: the lead, one running probe row, no state line, a typed "look into this" while it runs is not echoed, stays in the field and starts no second round, `watch_investigate` once with `sig.persistence_new`), `chat-investigate-done` (`watch=look&watchAi=chatgpt&investigate=changed&fix_delay=0`, "Write this up" then typed "look into this": three `done` rows reading `changed`, one `p.guided-model-line` with no badge, the state line, the closer chip after it and no second look chip), `chat-investigate-apple` (`watch=act&watchAi=apple`, the chip: the grey line with no badge, `DECIDED_BY_APP` nowhere; the log is scrolled so the grey line is in the shot), `chat-investigate-off` (`watchAi=off&investigate=off`: rows reading `same`, no model line, no notice), `chat-investigate-cap` and `-limit` (`investigate=cap|limit`: the rows, then the refusal inside the round as `p.chat-round-refusal` above the state line, no notice, no link and no chip), `chat-investigate-noprovider` (rows, no notice, no badge), `chat-investigate-watch-off` (`C_LICENSED&coverage=off`, typed on the write-up card: the watch-off line with "Open Settings", no `watch_investigate`, no round), `chat-investigate-free` (`C&watch=look`, typed: the full-version line, no link, no call), `chat-investigate-act` (`watch=act`, the chip: when the state line reads "This needs doing now." a live watch card sits after the round, else a warning), `chat-closer-watch` (`C_LICENSED&watch=act`, the "Watch closer" chip: the closer headline, one `ok` row "I'll check every 15 minutes until HH:MM.", `watch_close_watch` once with 60, the chips "What's next? · Show me the list"), `chat-closer-paused` (`watch=paused`, typed: the paused line, the call recorded), `chat-closer-already` (`watch=act&closeWatch=60`: no closer chip after the act card, typed answers "I check every 15 minutes as it is.", no call), `chat-writeup` now also expects one `.guided-link` "Save as a file…", `chat-writeup-saved` (`C&writeup_save=saved`, the link: "Saved." in `.chat-writeup-saved`, `writeup_save` once with the text's length and no text), `chat-writeup-cancelled` (`writeup_save=cancelled`: no "Saved.", no notice, the call recorded) |
| Zero-call paths | `chat-guard` (a pasted path: the guard line, the draft kept), `chat-accept-grammar` ("leave the disk alone": the accept card), `chat-accept` (its primary: the accepted line, `talos.guided` gains the entry), `chat-watch-draft` (`watch_open=chat&question=why`: the field holds "why"), `chat-composer-near-limit` (445 characters: "55 left"), `chat-later-no-card` (`fixture=hardened`, typed "later": the app's own `.chat-notice`, no call) |
| Journal (DESIGN-JOURNAL section 5) | `chat-scope` (`C&licensed=1&journal=week`, typed "What did you check?", which routes as the chip: `.chat-app[data-label="scope"]` with "Here is what I checked.", the source line "I wrote this from the log on your Mac. Your AI was not asked for it.", the check-up line "I read 15 of 17 areas.", the unreadable line, "The menu bar watch ran 168 times in 8 days and saw 0 real changes today." (the week seed spans eight local dates; the demo watch last checked today with no real change), "Fixed in Talos in the last 30 days: 1.", "Fix attempts that did not hold: 2.", the calls line with 24 by the watch, 7 in the chat and the check-up figure, the four figures adding up (the seed's 31 plus the readings the demo asked for on landing, which the log keeps), five `ul.chat-scope-gaps li`, the hint and `button.guided-link` "Open Settings"; the scope row What's next? · Show me the list · Check again), `chat-scope-empty` (`fixture=hardened&licensed=1&journal=empty&daily_reading=1`, a deliberate change from the spec's dev-machine base so the chip can be tapped third in the nothing row, with the daily slot seeded so the demo asks for no reading of its own: the one line "I haven't kept a log yet.", no headline, no list, no link), `chat-scope-typed` (`journal=week`, typed "what can't you see?": the same message; "Open Settings" reaches the Settings heading and Back restores the transcript with the message intact), `chat-scope-watch-off` (`C&licensed=1&coverage=off&journal=week`: "The menu bar watch is off now. It ran 168 times in 8 days and saw 0 real changes today." in place of the count line). On every shot: no `/`, `TL-MAC-`, `sig.` or `probe.` in the message, no card or primary inside it, at most four chips, no `chat` call recorded, `assertNoUrlRecorded` |

Chat assertions (`assertChatScreen`): every `.chat-card` has at most one `.button-primary` and one `.guided-link`; exactly one `.button-primary` inside `.chat` while a card is idle and none while one works; none in `.chat-composer`; no `.chat-badge`, `.ai-card-foot` or `.guided-model-badge` anywhere, no "Not verified." in the body, and every `div.guided-model` holds a visually hidden span naming the model (`assertModelMark`, DESIGN-ITERATION-5 section 6; a model block also names its provider in `data-provider`); exactly one live region on the page counting implicit roles, the `.chat-status` element outside `.chat`; the newest card's primary above the 600 px fold at 900x600; every `.chat-activity-row` has a non-empty state word, at most one is running, and no `.spin` turns beside the word "your password"; `__talosDemoCalls` records no `chat` call on the opening, chip, card, guard and accept shots and one on every model-turn shot; never a URL. Two more: `chat-watch-act-now-mid-chat` (`watch=calm&watch_flip=act_now&watch_flip_after=1500`, then a chip: the "Act now:" exchange lands last with no pill) and `chat-activity-watch-check` (volatile, `watch=calm&check_delay=60000&chat_reply=watch`: the `open_watch` card's "Check now" draws one running row "Checking your Mac", no primary, one call). Added with the chat side of the watch port: no `p.guided-model-line` inside any `.chat-card`; every `p.guided-model-line` sits inside `.chat-app[data-label="round"]` with no badge; every `watch_investigate` record carries a `sig.` id as its `arg` and no `chat` record carries one; a `writeup_save` record is a number with no `prompt`; no record holds `/Users/` or `.txt`. The round shots add: `watch_investigate` once per round, the investigation message carries no primary, link or chip, and its rows are all terminal when the state line is read.

Layout warnings. Two checks in the watch walk are collected as warnings instead of stopping the walk, so every shot is still written: the 600 px fold on the fishy screens (the primary and the link at 900x600; screen 5 is exempt because its "Done" closes the list, as the end screen's "Check again" does), and the window's content height against that state's height from the sum rule (`src/watch/height.ts`, the same table as `tray.rs` `window_height`, both pinned to the `heights` fixture). A warning is printed as `[qa] warning: ...` when it is raised and again at the end; `snap.ts` then exits 2 (1 is a crash, 0 is clean), and `axe.ts` keeps its own exit code. The run of 2026-10-17 on the final tree (`qa/screenshots/final`) raised none: the `act` window's content fits the 360 px window with the footer visible, "This is fine, I know it" sits above the fold with Details open, and after "Not now" the act-now card leaves the end screen, because the controller snoozes every act-now item with the one the flow showed (`useWatch` `snoozeTargets`, DESIGN-WATCH.md note 49) and `DemoWatch.snooze` re-rates what is left by the rules. That last check is now an assertion, not a warning: `guided-end-after-fishy-not-now` fails when the card stays or the second `watch_snooze` is missing. An earlier run that day raised three (a 27 px footer clip on the `act` window, an 8 px fold miss with Details open, and the "Not now" card); the first two no longer reproduce on this tree and the third was the snooze rule, closed by note 49.

The harness runs against the demo bundle, where `DemoFixPort` fakes rechecks. Under `tauri dev` the build is unsigned, the kernel withholds the socket table, and every real recheck of rules 019 to 022 comes back `unreadable`, so those four fixes can only be seen to pass on a signed build (`docs/SIGNING.md`). The same empty socket table makes the watch's listener, remote access and file sharing signals read "I couldn't check" on every tick under `pnpm desktop`, and a dev build's notifications arrive under Terminal's name, so the harness asserts the `watch:notified` event on the demo page instead of a banner.

### The home, version 2 (docs/archive/DESIGN-HOME-V2.md)

The check-up is its own panel beside the chat (2026-10-19). `walkGuided` holds the panel's ready, diagnosing, stopped and failed states and the wide window; `walkChat` holds the result panel's states, the batch, the walk, the closing and the chat beside them. Every shot is `viewport: true`; the result and chat states (`home-result`, `home-result-free`, `home-chat`, `home-chat-writing`) are captured at 1100x760, 900x600 and 1512x900, the rest at the two app sizes; the chat states at 900 are scrolled to the chat pane first (`stacked: true`). Base `C` is `reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available&pace=0`, `C_LICENSED` adds `licensed=1`, `HARDENED` is the same on `fixture=hardened`; `DEV` and `FIRST_RUN` as before.

| Group | Shots |
|---|---|
| Ready and diagnosing (`walkGuided`) | `home-ready` (`FIRST_RUN`: the band "Let's check your Mac." with `FIRST_RUN.body`, one `button.chat-start` "Check my Mac" in `.panel-foot` with the meta line, no body, the chat mounted with its composer and the two chips "What will you read? · Does this leave my Mac?", the ready turn, one `[role=status]`, no gear before onboarding, no Back, no sidebar), `home-diagnosing` (volatile, paced: the band "Checking your Mac." and "Reading 17 areas. N of 17 done.", `ul.areas` with 17 `li.area`, the active row's `svg.spin`, the shimmering `.bar`, the lock line, `button.strip-action[title='Stop']` the strip's one control, no `.button-primary` anywhere, the status reading "Checking your Mac. N of 17 areas.", the chips "What are you reading? · Does this leave my Mac?"), `home-stopped` (Stop: "I stopped before the end.", "Start again", the gear back), `home-diagnosing-prompting` (volatile, `automation=not_determined`: the lead and the status read the Automation line), `home-diagnosing-reduced` (volatile, reduced motion: no `.spin`, no `.bar-shimmer`), `home-failed` (`scan_error=timeout&dev=1`: "I couldn't finish checking.", `FAILED.body`, "Try again", the Developer error line), `home-wide` (see Wide windows) |
| Result (`walkChat`) | `home-result` (`C_LICENSED`: `.panel[data-view="result"]`, the title "8 things to fix. Your Mac: At risk." (the dev machine scores 34), "One of these is urgent.", the ring, the eyebrow, eight `li.row` in `.rows[data-result]`, seven ticked, no lock, the octagon on the critical row, "I'll show you where" on the six pane rows (001, 002, 010, 022, 026, 003) and no note on AirDrop, the by-hand row `li.row-steps` (011) with no tick and `button.row-link` "Show me how", no `.password` element, "Fix these for me" and Details, the chips "What is urgent? · What did you check? · Your week", the opening's two lines under the "Today" divider, no card and no primary in the log, no fix call, `checkup` calls `plan` only), `home-result-since` (`since=1`: the eyebrow "Your check-up · Since last time: 2 fixed, 1 new."), `home-result-free` (`C_FREE`: the disk's row alone, ticked, with "I'll show you where"; no `.row-locked`; the `.unlock` line "7 more things to fix in the full version." with "Unlock"; "This one is urgent."; the primary "Show me where" and no "Fix these for me"; no hidden-for-your-level line; the opening "I found 8 things. One is urgent: your disk is not locked." and the free tick line), `home-result-unlock` (Unlock: `div.licence` with the field inside the line, the link gone), `home-result-unlocked` (volatile, the demo key pasted: the count line gone, eight rows drawn, seven ticked, the by-hand row 011 with "Show me how" and no tick, "Fix these for me"), `home-result-untick` (licensed: the firewall's pane unticked: `.row-unticked` with "Leave it alone", no note, six ticked, the primary "Fix these for me" since AirDrop stays ticked, no call), `home-result-accept` ("Leave it alone": `.walk[data-kind="accept"]` under the list with the row's headline as its meta, "Leave it alone?", `CHAT.acceptBody`, its own primary and "No, keep asking"; the foot's primary `.quiet`; nothing in the log), `home-result-left-alone` (its primary: the row gone, seven rows, "7 things to fix" (a left-alone row is not counted), `talos.guided.accepted` has 002, no call), `home-result-do-it-typed` (two rows unticked, typed "do it for me": the bubble, the seven rows with a tick ticked, "Fix these for me", nothing started, no call), `home-result-only-panes` (`memory` accepting 002: two pane rows, "Show me where"), `home-result-nothing` (`HARDENED`: "Nothing to fix. Your Mac: Good.", no rows, Details alone in `.panel-foot.plain`, the chips "What did you check? · Your week", the one-line opening), `home-result-stale` (`C_LICENSED`, typed "leave the firewall alone": the accept card live in the log with the foot quiet, then its primary: seven rows, no firewall row, no call), `chat-dev-calls` (`dev=1`: `.chat-foot .chat-calls` "Calls this check-up: 0") |
| Batch, walk, closing | The dev machine has no batch in V1 (docs/design/DESIGN-V1-NO-ADMIN.md), so these shots run on `C_BATCH` (`C_LICENSED&fail=TL-MAC-013`): the batch is 013 and 032, then six pane steps, then 011 by hand. `home-working` (volatile, `fix_delay=60000`, the shared folder's pane unticked then "Fix these for me": `.panel[data-view="working"]`, "Fixing 2 things." with no `.password` element, the two batch rows in `.rows[data-record]`, three `.activity` rows, "Then, one at a time" over five `li.row.dim` without the unticked row, no checkbox, no foot, no primary anywhere, the chat's "On it." line, one `fixPreviewBatch` with exactly 013 and 032 and no `fixPreview`), `home-done-walk` (`fix_delay=0`: "Done. 2 things fixed." and "Now the 6 that need you, one at a time.", two `[data-s="done"]` rows, the walk card `.walk[data-kind="show"][data-cue="high"]` "1 of 6 · I'll show you where" on the firewall with its one primary and "Do this later", no foot, the chat's done line, the chips "Check again · What did you check?", one preview with the two ids and one apply), `home-done-partial` (`batch=partial`: AirDrop reads `did_not_change` and its pane step is the walk's first card), `home-walk-show` (the first link: the shared folder's pane step "2 of 6 · I'll show you where", the deferred firewall still open in the record), `home-walk-later` (three more links: the disk's pane step "5 of 6" with the critical cue and "Show me where"), `home-walk-watching` (volatile, four links to the disk, then "Show me where": `openSettingsPane` recorded, the card `[data-state="working"]` with "Watching for the change" and "See if it worked", no primary), `home-later-typed` (`C`, the firewall unticked, "Show me where" twice, typed "i will do this later": the card leaves the slot, the status speaks "OK, I'll remind you another day.", the notice "OK.", `talos.guided.snoozed` has 001, no call), `home-closing` (two pane rows unticked before the batch, then the walk's links until the closing: "2 fixed, N still open.", the next-time lead, the ring, the two unticked rows `[data-s="still_open"]`, "Check again" and Details, the end turn, the chips "Write this up · Check again · What did you check?"), `home-check-again` ("Check again": a fresh result, one opening, no person turn, no end turn, no call), `home-closing-nothing` (`HARDENED&licensed=1`: the title, no rows, no Check again, Details alone) |
| The honest home (`walkChat`, 2026-10-20) | `home-set-aside` (`C_LICENSED` with eight rules put off in `memory`, the disk nine times: the title "Nothing for me to fix now. 10 wait on you. Your Mac: At risk.", "Still urgent: your disk is not locked.", no Calm word in the eyebrow, the aside "10 set aside still count in the grade.", nine `li.row-aside` in `ul.aside-list` with seven "Do it now" links, "Show me how" on the by-hand row (011) and the octagon on the critical row, the left-alone reason "I leave this one to you", the hidden line, the chat opening "Nothing for me to fix now. 10 wait on you.", no "I'm reading your Mac now" turn, no primary), `home-set-aside-do-now` ("Do it now" on the disk: the walk card lands, "1 thing to fix. Your Mac: At risk.", the set-aside list goes), `home-hidden-level` (`C_LICENSED`: "1 more is hidden for your level. Change it in Settings", the link opens Settings and Back returns to the result), `home-unread` (`fixture=unsigned-build`: "I couldn't check 3 things. See which"), `home-unread-see-which` (the link opens the Full check-up at `#couldnt-check` with the `#unsigned-build` card) |
| The free version (`walkChat` and `walkAi`, 2026-10-21, docs/design/DESIGN-TIERS.md section 5.3) | `home-result-free-no-urgent` (`C_FREE` on `fixture=filevault-on`: "7 things to fix. Your Mac: Poor.", no row, no urgent line, "All 7 are in the full version." with Unlock, the primary "Full check-up", the opening "I found 7 things." then the same line as a notice), `chat-show-list-free-no-urgent` (typed "show me the list": "All 7 things to fix are in the full version." with Unlock; no "What is urgent?" chip), `home-set-aside-free` (`C_FREE` with everything put off: the title "Nothing for me to fix now. 10 wait on you. Your Mac: At risk.", rows 001 with Do it now and 014, "8 more in the full version.", no hidden line), `home-set-aside-do-now-free` (the disk's show card in the slot, "1 thing to fix"), `home-closing-free` (the disk put off from its card: "Nothing fixed, N still open.", the count line, no Check again), `home-no-ai-free` (`provider=apple&ai=device_not_eligible`: no connect line; typed, "I can answer that with ChatGPT or Claude in the full version." with Unlock), `home-no-ai-apple-off` (`ai=apple_intelligence_not_enabled`: "Turn on Apple Intelligence and I can answer that." with "Open Apple Intelligence settings"), `chat-opening-reminder-free` (`remind=due` on the hidden firewall: no lead, the reminder kept), `chat-free-do-it` (the disk unticked, typed "do it for me": "All ticked. Tap Show me where when you're ready."), `connect-free` (`walkAi`, no licence: the ChatGPT and Claude rows disabled with "Plus or Pro, in the full version" and "Pro or Max, in the full version", On this Mac selected, the note, the billing line and Unlock). The other `walkChat` visits run on the licensed base `C`; the Connect visits' `CHATGPT` and `CLAUDE` bases carry `licensed=1`. |
| The chat beside it | `home-chat` (`C_LICENSED&chat_reply=disk`, typed: the bubble, the model turn with two paragraphs and its hidden mark, the avatar column, the listed card `.chat-card[data-listed="true"]` with `button.chat-show-in-list` and no primary, the chips "Why? · What's next? · What if I leave it?"; the link flashes the panel row `[data-flash="true"]`; one call), `home-chat-pill` (volatile: two long replies so the log overflows at 1100x760, a wheel scroll to the top, then a chip; `button.chat-pill` must show and the log must not follow the append), `home-chat-thinking` (volatile, paced, `chat_first_partial=60000`: one evaluate right after Enter reads one `.msg-person`, three `.guided-model .dots i` running `bounce`, no caret, Stop, no chips, `data-writing="true"` on the band's spiral with `spiral-breathe`; no card, one call), `chat-stopped` (Stop: "Stopped." and "Send again" on the turn, no block), `home-chat-writing` (volatile, paced, `chat_reply=long`: the caret running `caret-blink`, no dots, no chips), `home-chat-grouped` (two typed zero-call forms: the second `.msg.msg-person.grouped` at most 8 px under the first while the entrance plays, 4 px at rest, no avatar on a person turn), `home-no-ai` (`provider=chatgpt&ai=not_connected`: the placeholder "Ask what is urgent, or what I checked.", `.connect-line` once with "Connect my AI", the chips kept), `home-no-ai-refusal` (typed: "I can answer that once your AI is connected." with the one link, no call), `home-watch-look` (`C_LICENSED&watch=look&watch_open=watch`: the "Today, HH:MM" divider, the lead, the look card after the opening with the high cue, "Show me" and "I know, leave it", the foot's primary `.quiet`, the chips "Look into this · Watch closer · What's next?"), `home-watch-act` (`watch=act`: "Act now:", "See what to do", "I know, leave it", `watch:notified`), `home-gear`, `finding-back-from-chat` (`chat_reply=cannot`: the details card's primary opens the finding, Back "Back to Home", the bubble kept) |
| Kept, re-pinned | `chat-reduced-motion` (the dots and the spiral still), `chat-still-waiting`, `chat-still-waiting-paced` (the dots at 7 s, the line under them at 8.5 s, both gone at the first word), `chat-details-round-trip` (the panel's Details mid-turn and Back), `chat-model-cards` (the listed card after the block), `chat-greeting`, `chat-dropped-reply`, `chat-comma`, `chat-outside`, `chat-app-voice`, the four notices, `chat-busy-explain` (the dots in place of the Writing line), `chat-later-no-card`, `chat-guard`, `chat-accept-grammar` and `chat-accept` (the typed accept card live in the log, the foot quiet; its primary removes the panel row), `chat-show-list-typed` (typed "show me the list": "The plan", one `.chat-row` per free step, the locked count once, never a chip), `chat-list-empty` (`HARDENED&licensed=1`: `CHAT.listEmpty`, no heading, no row), `chat-watch-draft`, `chat-apple-derived-row` (the "Details:" rows, no card), `chat-composer-near-limit`, `chat-watch-act-now-mid-chat` (the chip is "What did you check?"), `chat-activity-watch-check`, `chat-opening-reminder` (the lead on the opening, no card), `chat-remind-sunday` (typed "remind me about the disk on Sunday"), `chat-whatif` and `chat-whatif-critical` (one `p.chat-app-body` or two, the disk's card listed), `chat-writeup` (typed "write this up": "Copy it" with the foot quiet, "Save as a file…"), the investigate, closer and write-up save shots (typed "write this up" where the chip was "Write this up"; the closer row's chips are "What's next?"), `chat-model-remind`, `chat-model-investigate-dropped`, the four `chat-scope*` shots (the row after the scope is "What's next? · Check again"; the empty seed's row before the tap is "What did you check? · Your week" and after it "Check again") |

Removed with the course correction: `home-first-run`, `home-progress`, `home-progress-prompting`, `home-progress-reduced`, `chat-opening`, `chat-opening-since`, `chat-opening-brief`, `chat-opening-free`, `chat-opening-nothing`, `chat-opening-webkit`, `chat-card-step-line`, `chat-explain-open`, `chat-failed-then-next`, `chat-activity-batch`, `chat-activity-done`, `chat-activity-failed`, `chat-whats-next-after-batch`, `chat-activity-single-admin`, `chat-recipe-card`, `chat-recipe-later`, `chat-recipe-partial`, `chat-recipe-unlicensed`, `chat-recipe-stale`, `chat-batch-card`, `chat-lock-card`, `chat-show-card`, `chat-activity-show-watching`, `chat-do-them-all-list`, `chat-do-them-all-promoted`, `chat-do-them-all-reduced`, `chat-end`, `chat-end-brief`, `chat-model-waiting`, `chat-check-again-free`, `chat-check-again-opening`, `chat-busy-queued`, `chat-explain-queued`, `chat-show-step-line`, `chat-later-typed`, `chat-divider`, `chat-new-pill`, `chat-remind-tomorrow`, `chat-wide`. Renamed: `chat-recipe-stale` is `home-result-stale`, `chat-opening-webkit` is `home-result-webkit`, `chat-later-typed` is `home-later-typed`, `chat-new-pill` is `home-chat-pill`, `chat-watch-act-now` is `home-watch-act`, `chat-wide` is `home-wide`, `chat-model-waiting` is `home-chat-thinking`, `chat-check-again-opening` is `home-check-again`.

Home assertions (`assertHome`, every home shot): exactly one `.button-primary:not(.quiet)` in the whole window (the panel foot, a walk card, a chat card or the folded bar; `primaries: 0` while work runs or with nothing to fix), the panel foot's primary's bottom at or under the window height, the one live primary above the 600 px fold at 900x600, at most one primary and one link per `.chat-card` and none on a `[data-listed]` card, none in the composer, at most one `[data-live="true"]` card in the log, every `div.guided-model` with its hidden mark and no badge, one live region (the `.chat-status` element outside the log), at most one running activity row in the log or the panel, no `.panel .password` element (V1 runs no administrator command), the model-line and call-record rules of the old `assertChatScreen`, `calls` chat calls, never a URL or a path. `assertHomeShell`: one strip, the gear alone (none before onboarding), no Back, no sidebar, `.home-split > .pane-panel > section.panel` and `.pane-chat .guided-chat`. `assertStacked` (`home-result`, `home-closing`, `home-chat`, `home-chat-thinking`, `home-chat-writing`): at 900x600 scrolled to the chat pane, `.panel-bar` at the top of the pane with the window's one primary, the foot's `.quiet`, the composer's bottom inside the window, never two live primaries. The selectors: `.msg-person .bubble`, `.msg-app`, `.chat-card[data-kind][data-cue][data-listed][data-live]`, `button.chip`, `.composer textarea` (`chat-composer` stays as a second class), `.chat-day`, `.chat-pill`, `.panel[data-view]`, `.panel-head h1.panel-title`, `.rows[data-result] li.row[data-rule-id][data-sev]`, `input.cb`, `.row-link`, `.row-locked`, `.unlock`, `div.licence`, `.walk[data-kind][data-state][data-cue][data-card-id]`, `.rows[data-record] li[data-s]`, `.activity > li[data-s]`, `.panel-foot .button-primary(.quiet)`, `.panel-bar`.

### Daily reading

`walkDaily` is the last call of `walkGuided` and has its own entry, `--only daily`, for both scripts; each shot in both schemes and both sizes, axe on all. The shots in `qa/screenshots/daily` come from `pnpm exec tsx qa/snap.ts --port 1431 --only daily --out qa/screenshots/daily` and the axe pass from `qa/axe.ts --port 1431 --only daily`, both against a static demo build. At the final check (2026-10-18) the full `--only guided` walk also reached `walkDaily` (200 shots), so either entry covers it. Every shot starts from `reset=1&fixture=dev-machine&onboarded=1&delay=0&pace=0&licensed=1&today=2026-10-17`: the demo watch is live, licensed, enabled and calm, and the day is Saturday 17 October 2026.

| Shot | Params | Reads |
|---|---|---|
| `daily-plan-calm` | the base on `fixture=hardened` (DESIGN-HOME-V2: the line is the panel's eyebrow and an urgent band drops the word) | `.panel-head p.eyebrow`: "Calm." then "Day 30 of nothing changed."; `__talosDemoCalls` holds one `dailyRecordLanding` and one `dailyRecordScore` |
| `daily-plan-look` | `watch=look` | "Worth a look." then "One thing to look at." |
| `daily-plan-act` | `watch=act` | no `.daily-word` or `.daily-clause` in the eyebrow: the act path is the fishy flow |
| `daily-plan-checked` | `daily=checked` | "Checked." then "The watch didn't run." (the seed's today has `cycles: 0`) |
| `daily-plan-none` | `daily=none` | no `.daily-word` or `.daily-clause` in the eyebrow |
| `daily-overview-calm` | `guided=0`, "Run check-up" | `section.card.daily-card` first in `.expert-grid`, the score card second, "Your week" as a `link-button` |
| `daily-week-calm` | `guided=0`, "Your week" | the week screen: strip title "Your week", the strip's `button.toolbar-back` (returns to the Overview), the full card, both bar charts, the day rows, no primary, no link |
| `daily-week-fix` | `daily=fix&guided=0` | a day row reads "1 thing got fixed" |
| `daily-week-act` | `daily=act&watch=act&guided=0` | "Act now." with the cue bar (`data-daily="act"`) and the one "Show me" link |
| `daily-week-fog` | `daily=fog&fixture=all-unavailable&guided=0` | "Couldn't check." then "Nothing I could read today."; the fog line "I couldn't check N areas." |
| `daily-week-first` | `daily=first&guided=0` | "Calm." then "First check-up."; one bar on the week chart |
| `daily-week-none` | `daily=none&guided=0` | no `.daily-card`; `.score-card` first in the grid |
| `daily-week-reduced-motion` | `guided=0`, `reducedMotion: "reduce"` | every `.daily-bars rect` has `animation-name: none` and no transform: each bar sits at its final height |
| `daily-week-fix-reading` | `daily=fix&daily_reading=1&provider=chatgpt&ai=available&guided=0` | the paragraph as `.daily-model div.guided-model.daily-brief` after the month chart, `data-provider="chatgpt"` and no badge, no digit or weekday in it, no control, not on the word line |
| `daily-overview-reading` | the same, "Run check-up" | the paragraph inside the Overview's daily card, after the week bars |

Assertions on every shot with a word: the icon and the word are both present, `span.daily-word` carries no digit, and the word line never matches `/\d+, (Good|Fair|Poor|At risk)/` (the score has its own line). Plan shots go through `guidedTitle` then `assertGuidedScreen` (the line is not a `.guided-link`); the week screen has no `.button-primary` and at most one `.guided-link`. No watch window shot changes.

### Wide windows

Iteration 5 (the maintainer's "not responsive at full width"). One shot per walk at 1512x900, light only, with its own `Shot.size`; each visit sets the viewport itself, reaches several screens, and the walk restores `SIZES[0]` afterwards. All five go through one module-level `assertWide(page, width, kind)`, read after the spiral's finite drift has ended and `settle()`.

| Shot | Walk | Screens | Rule |
|---|---|---|---|
| `expert-wide` | `walk` | Findings, the firewall finding, Settings, then the Overview at 1512 and again at 1800x1000 | `kind: "expert"`: `.expert-head` ends at the window's edge (Rescan at the far right); on a finding `.screen.detail` is centred in the area right of `aside.sidebar` (2 px) and every `.detail > .card`, `.ai-card-host` and `.accept-strip` starts at its padding and is at most `--expert-measure` (820 px) wide; otherwise `.screen` starts at the sidebar's right edge and ends at the window's (2 px), and either every `.settings-section` starts at the padding and is at most the measure wide, or the inner box (`.expert-grid` or `.findings-layout`) fills `.screen` minus its padding (2 px); no sideways overflow on `.content` or the document |
| `coverage-wide` | `walkWatch` | What I watch (`coverage=unsigned`) | `kind: "guided"` |
| `home-wide` | `walkGuided` | the ready home, then the licensed result (`DEV&provider=chatgpt&ai=available&licensed=1`) at 1512, then 1800x1000 | `kind: "home"`: `.pane-panel` is 55 percent of the window within 3 percent, the two panes span the window within 4 px, the composer sits inside the chat pane; the panel is 740 to 840 px wide and the chat pane 600 to 700 at 1512, and the foot's primary shares its row with "Full check-up", with no `.password` element |
| `daily-wide` | `walkDaily` | the week screen (`daily=fix`) | `kind: "guided"` |

The guided lane: `guided.css` centres the 560 px column with `width: min(var(--guided-width), 100%); margin: 0 auto` inside `.content`, which sits right of the sidebar in the shared `.shell-body` grid (`base.css`), and the spiral band is its own overflow clip; at the 900 px minimum `guided.css` sets the content padding to 28 px, so 220 + 28 + 560 + 28 leaves 64 px. The expert lane dropped three caps and one head cap (`screens.css` wide region: `.expert-grid` and `.findings-layout` `max-width: none`, `.detail { --expert-measure: 820px }` on its cards and the accept strip; `components.css` `.expert-head` without its 870 px cap). The 1100x760 finding-detail and accept-strip baselines widen from 700 to 820 px; the Overview and Findings at 900 and 1100 do not move.

## Accessibility

```sh
cd apps/desktop
pnpm exec tsx qa/axe.ts --port 1430 [--only expert|guided|ai|watch|accept|chat|daily]
```

Runs axe-core on the same four walks in light and dark and prints a JSON array of violations (`screen`, `id`, `impact`, `help`, `target`) to stdout. Exits 1 when any violation is serious or critical. Progress goes to stderr, so `> report.json` keeps the JSON clean.

## Motion smoke

```sh
cd apps/desktop
pnpm exec tsx qa/motion.ts --port 1430
```

Measures the moments of docs/design/DESIGN-PLAYFUL.md on the demo at `pace=1`, light scheme, 1100x760, without the harness's unroll CSS. Each moment is read inside the page on the first frame its element exists (`waitForFunction` with `polling: "raf"`) and again after its duration plus a margin, then repeated under `page.emulateMedia({ reducedMotion: "reduce" })`, where the animation must be `none` (or cut to 0.001 ms by `base.css`) and the resting value must be there on the first frame. Exits 1 on any failure; progress goes to stderr.

| Moment | Where | Reads |
|---|---|---|
| `motion-ring-fill` | `guided=0`, "Start check-up" | `.score-meter-figure` below the score, equal by 950 ms, `aria-valuenow` the score throughout |
| `motion-ring-replay` | same, click `[role="meter"]` | the figure drops below the score two frames after the click, equal by 950 ms |
| `motion-watch-status` | `watch.html?watch=calm&watch_flip=act_now&watch_flip_after=1500` | `.watch-status-inner` runs `fade-in` over 0.2 s on the first paint and again on the flip to "Act now", the live region not remounted |
| `motion-breathe` | the chat home (`provider=chatgpt&ai=available&chat_first_partial=60000`), a typed turn, then Stop | `[data-testid="hero-spiral"][data-writing="true"] svg` (the panel band's spiral) runs `spiral-breathe` over 3 s while the request runs, `none` before it and after Stop |
| `motion-reading` | `fixture=hardened` (the dev machine's urgent band drops the word) | `.panel-head p.eyebrow .daily-word` runs `fade-in` over 0.2 s and `.daily-clause` after 0.1 s; then the Overview's seven bars grow once |
| `motion-msg-in` | the chat, a typed turn held | `.msg-person` runs `msg-in` over 0.18 s |
| `motion-dots` | the same | the three `.guided-model .dots i` run `bounce` over 1.2 s, no caret before the first word |
| `motion-caret` | the chat, a typed turn streaming | `.guided-model .caret` runs `caret-blink` over 1 s, the dots gone |

After the moments it idles 5 s on the home and asserts that every animation still in `document.getAnimations()` with `playState === "running"` is `caret-blink`, `spin` or `shimmer`. Finished animations with `animation-fill-mode: both` (the hero bands, the grade word) stay listed in a `finished` state and are ignored.

Skipped with a logged reason (`SKIPPED` in `qa/motion.ts`): `motion-done-disc`, `motion-cue-bar` and `motion-cue-bar-act` (the panel draws no disc; the cue bar is on the walk card and the chat card, measured by `motion-msg-in`), `motion-fixed-count` (the panel's counts are `CountUp` figures frozen by `motionOff()` under `pace=0`; the ring moments cover the count-up). `motion-watch-status` measures the first paint's fade, then the demo's flip from calm to act now (`watch_flip=act_now`): the act span fades in and the live region is not remounted.

`pace=0` also freezes the JavaScript count-ups (the ring, `CountUp`) through `motionOff()` in `src/app/motion.ts`, so every screenshot walk stays byte-stable.

## WebKit pass

```sh
cd apps/desktop
pnpm exec tsx qa/webkit.ts --port 1509 [--out qa/screenshots/webkit]
```

Opens the home in Playwright's WebKit (`webkit.launch`, the engine nearest the app's WKWebView), light scheme, 1100x760, and runs `walkChatWebKit`: `home-result-webkit` (the licensed result: eight rows, three chips, no model block, no call; the log's `mask-image` is not `none`, and the panel body's once scrolled 40 px and carrying `.scrolled`, read through `maskImage` or `webkitMaskImage`; at 1100x760 the body scrolls by one row since the hidden-for-your-level line moved outside it on 2026-10-20; the body mask is a warning when it cannot scroll) and `chat-model-waiting-webkit` (`chat_first_partial=60000` at the real pace: the same one-evaluate first-frame read as `home-chat-thinking`, the dots and Stop, then no badge and one call). One plain `page.screenshot` per shot, no unroll. Exits 1 on any failed assertion; progress goes to stderr. Playwright's WebKit build must be installed (`pnpm exec playwright install webkit` once).

## Home V2 interaction checks

`home-design.ts` checks wrapped drafts at 900, 1100 and 1512 px in both colour schemes. It verifies growth, the height limit, shrinkage and reflow across the stacked breakpoint. It also opens watch alerts at 900 x 600 in normal and reduced motion. The focused headline and primary must appear without the harness scrolling to them.

```sh
pnpm exec tsx qa/home-design.ts --port 1518 --out /tmp/talos-home-design
pnpm exec tsx qa/home-design.ts --webkit --port 1518 --out /tmp/talos-home-design-webkit
```

Use a static demo build on the selected port. Screenshots and `results.json` go to the output directory. The WebKit option needs the same browser installation as `webkit.ts`.

`home-recovery.ts` exercises three scan failures and their Try again controls, Stop and Start again, and manual retries after provider failure, timeout and rejected output. Each retry must send the original question once and restore an editable composer. It checks both schemes at 900 and 1100 px and fails on browser runtime errors. Manual retries retain the failed exchange and start a new one.

```sh
pnpm exec tsx qa/home-recovery.ts --port 1518 --out /tmp/talos-home-recovery
pnpm exec tsx qa/home-recovery.ts --webkit --port 1518 --out /tmp/talos-home-recovery-webkit
```

## Files

- `harness.ts`: CLI args, the demo server, Chrome, and the six screen walks (`walk`, `walkGuided`, `walkAi`, `walkWatch`, `walkAccept`, `walkChat`) shared by both scripts; `walkDaily` runs at the end of `walkGuided` and as `--only daily`; `walkChatWebKit` is the WebKit pass's two shots.
- `snap.ts`, `axe.ts`: the two entry points; `motion.ts` is the motion smoke test; `webkit.ts` is the WebKit pass.
- `home-design.ts`, `home-recovery.ts`: focused layout and failure recovery checks in Chrome or WebKit.
- `tsconfig.json`: the scripts are typechecked by `pnpm --filter @talos/desktop typecheck`.
- `scratch/`: git-ignored space for ad-hoc output.


## File checks and compact model setup

`file_scan=detected`, `missing` or `stale` selects an in-memory protection fixture. These fixtures read no files and download no model.

```sh
pnpm exec tsx qa/local-protection.ts --port 1518 --out /tmp/talos-protection-browser
pnpm exec tsx qa/local-protection.ts --webkit --port 1518 --out /tmp/talos-protection-webkit
```

This checks file review in the side panel, confirmed move and restore, monitoring switches, explicit model setup and selection, five Settings sections, axe, horizontal overflow and browser errors. It covers both schemes at 900, 1100 and 1512 px. Use the native scratch examples in DEVELOPMENT.md to verify the scanner and inference. Browser fixtures do not establish native protection.


## Guided workspace, 24 October 2026

The guided layout introduced the conversation with a compact overview and labelled navigation. The unified workspace above now owns its current placement. The older Home V2 snapshot walks describe the prior composition. Use these flow checks:

```sh
pnpm exec tsx qa/guidance.ts --port 1525 --out /tmp/talos-guidance-browser
pnpm exec tsx qa/guidance.ts --webkit --port 1526 --out /tmp/talos-guidance-webkit
pnpm exec tsx qa/home-recovery.ts --port 1527 --out /tmp/talos-guidance-recovery
pnpm exec tsx qa/advisories.ts --port 1522 --out /tmp/talos-advisory-browser
```

Guidance covers both schemes at 900 × 600, 900 × 850, 1100 × 760 and 1512 × 900. It checks the model readiness reason, guided review without generation, navigation, draft retention, checklist disclosure, grouped advisories, overflow and serious or critical axe findings. Screenshots and results.json go to the output folder. `advisories=node` creates 13 demo advisories across two Node installations for the grouping check. All browser model replies and incidents are fixtures. They do not verify a live provider.

## Five security assistant iterations, 25 October 2026

Run each cycle in both engines from `apps/desktop`:

```sh
pnpm exec tsx qa/security-assistant.ts --iteration=1 --port=1548 --out=/tmp/talos-five-iterations
pnpm exec tsx qa/security-assistant.ts --iteration=1 --webkit --port=1549 --out=/tmp/talos-five-iterations
```

Choose `--iteration=1` through `5`: Downloads coverage, research freshness, local AI recovery, response retry, and local Protection status. Each checks light and dark at 900, 1100 and 1512 px, including overflow, runtime errors and serious/critical axe findings. The response-failure fixture consumes the first stop plan and rejects the first move. Status fixtures use `file_monitor=off|running|paused|gap`, `threat_watch=off|never-run|fresh|stale|failed|failed-empty`, and `file_scan=response-failure|missing|detected`. These are demo observations and actions. They do not measure native detection efficacy.

Cycle 5 selects the detailed profile for the Protection status shortcut. It waits for the baseline Mac check before asking about its saved result. Button and typed replies must start no scan, AI request or Watch action. Shared capacity, timeout, queued-read fairness and late-reply recovery are verified with deferred promises in the status-pool and chat tests.

Four further long-tail cycles use `--iteration=6` through `9`: active work versus saved evidence, partial process outcomes, retry recovery with AI disabled, and invalid dates plus failed status reload. Use separate ports for simultaneous engines. Additional fixtures are `file_scan=busy|partial-response|status-failure` and `threat_watch=invalid-time|future-time`. The status-failure move returns verified evidence, loses its notification, and fails its next read. Reload recovers the saved state without another move. Async race, timeout and provider-switch proofs live in the related unit tests, where deferred replies can be controlled exactly.

The next four cycles use `--iteration=10` through `13`: unavailable-status controls, a stalled AI connection check, failed update-approval revocation and historical process evidence. `ai_probe=hang` holds fresh demo readiness checks while cached readiness remains readable. Cycle 11 advances the browser clock beyond the ten-second UI deadline and verifies no chat or connection start. `advisories=approval-failure` starts with one demo grant, rejects the first revocation and permits the next. `file_scan=saved-response` starts with a three-day-old incomplete process report. Cycle 13 verifies its time survives a demo rescan, then requires a fresh preview before replacing it with a confirmed stop result. Browser fixtures exercise presentation only. Exact-identity retention, persistence limits and consent-revision races have native scratch regressions.

## Beginner coverage regression

`workspace-coverage.ts` checks the beginner Review surface at 900 × 600. It uses `advisories=partial` to keep an existing software finding visible with the incomplete-coverage message, then follows “Review software” to the saved detail. It pauses the demo clock, stops a file scan before completion, and follows “Review file check” to the saved stopped report without starting another scan. It also checks that security news stays collapsed, and runs axe, overflow and browser-error assertions on each state. No native scanner or live provider is used.

```sh
cd apps/desktop
pnpm exec tsx qa/workspace-coverage.ts --port 1608 --out /tmp/talos-workspace-coverage-chromium
pnpm exec tsx qa/workspace-coverage.ts --webkit --port 1609 --out /tmp/talos-workspace-coverage-webkit
```

Screenshots and `results.json` are saved under the output path.

## Saved app signature review

`app-check-summary.ts` checks the saved TL-MAC-035 result in Review and its details route. The demo-only `app_check=partial|unsigned|unavailable|listing-limited` flag builds partial read coverage, an unsigned/unmarked bundle, an unavailable app collector, or an incomplete directory inventory. With no flag, the complete pass stays under the collapsed “More checks” section. The browser check verifies the summary hides app names and paths, shows the saved observation time, keeps inventory counts as lower bounds where needed, and opens details without starting a new check. It does not use a native scanner or provider.

```sh
cd apps/desktop
pnpm exec tsx qa/app-check-summary.ts --port 1610 --out /tmp/talos-app-check-chrome
pnpm exec tsx qa/app-check-summary.ts --webkit --port 1611 --out /tmp/talos-app-check-webkit
```

## Local security history

`security-history.ts` checks the History tab in Chromium and WebKit, in both themes at 900 × 600 and 1100 × 760. It covers keyboard entry, source filtering, refresh, evidence disclosures, related file events, every current-review destination, clearing, overflow and serious or critical axe findings. Each engine captures 40 screenshots. `journal=history` supplies a focused fixture with checkups, monitoring, file detection and response, software checks, updates and research. The week and month journal fixtures retain their existing counts. Unit tests cover read coalescing, bounded timed-out requests across reopening, adapter replacement, clear races and zero scanner or provider calls.

```sh
cd apps/desktop
pnpm exec tsx qa/security-history.ts --port 1610 --out /tmp/talos-security-history-chromium
pnpm exec tsx qa/security-history.ts --webkit --port 1611 --out /tmp/talos-security-history-webkit
```

## Gmail and email AI review

The Review panel's email workflow uses a read-only Gmail account integration. Browser QA uses only synthetic mailbox adapters. It does not sign in, read a real account, fetch message links or images, inspect attachments, or call a live model. The standalone pasted-text assessor remains covered by unit tests.

```sh
pnpm exec tsx qa/email-review.ts --port 1686 --out /tmp/talos-gmail-review-chromium
pnpm exec tsx qa/email-review.ts --webkit --port 1687 --out /tmp/talos-gmail-review-webkit
pnpm exec tsx qa/gmail-background-review.ts --port 1688 --out /tmp/talos-gmail-background-chromium
pnpm exec tsx qa/gmail-background-review.ts --webkit --port 1689 --out /tmp/talos-gmail-background-webkit
pnpm exec tsx qa/gmail-background-review.ts --port 1688 --soak-minutes=75 --out /tmp/talos-gmail-background-session
pnpm exec tsx qa/email-ai-consent.ts --port 1690 --out /tmp/talos-email-ai-chromium
pnpm exec tsx qa/email-ai-consent.ts --webkit --port 1691 --out /tmp/talos-email-ai-webkit
```

`email-review.ts` covers the picker, selected local assessment, recent-message batch, clearing and HTML content with hostile resource URLs. It runs at 320, 390, 700 and 1100 px in both themes. No embedded resource may be requested. Message destinations remain inactive.

`gmail-background-review.ts` checks default-off behavior, explicit opt-in, bounded local notices, the Guide's counts-only summary, direct message review, persistence of the enabled preference and clearing on opt-out. Reviewed bodies must stay out of browser storage. It performs no model call.

The optional `--soak-minutes=N` keeps automatic review enabled on one page for up to ninety real minutes. It changes routes every five minutes and verifies each scheduled fifteen-minute refresh. A final result that is due at the deadline has up to sixty more seconds to appear. It records actual updates and scan-call counts in `periodic-checks.json`. Serve a frozen build for this run so source edits cannot reload the page.

`email-ai-consent.ts` uses the scripted demo AI adapter. It checks the exact excerpt preview, no call before remote consent, Stop and late-result retirement, retry, and consent invalidation after a provider change. These fixtures establish UI and data-flow behavior, not detection efficacy or provider accuracy.

## Startup and assistant layout

`assistant-layout.ts` covers the Guide, briefing, Gmail, AI settings and main Settings. It tests light and dark at 390, 860, 1100 and 1440 px. Startup cases navigate while collection is delayed, then stop from another screen. Checks include document and panel overflow, bounds and overlaps of every visible header control, axe findings, runtime errors and external requests.

```sh
pnpm exec tsx qa/assistant-layout.ts --port 1696 --out /tmp/talos-assistant-layout-chromium
pnpm exec tsx qa/assistant-layout.ts --webkit --port 1697 --out /tmp/talos-assistant-layout-webkit
```

`security-briefing.ts` uses a scripted available provider. It checks the automatic AI perspective, source-chip navigation, cached return, narrow layout, accessibility, opt-out and the authored review action. Opening Gmail must perform no message read or email AI task.

```sh
pnpm exec tsx qa/security-briefing.ts --port 1698 --out /tmp/talos-security-briefing-chromium
pnpm exec tsx qa/security-briefing.ts --webkit --port 1699 --out /tmp/talos-security-briefing-webkit
```

## Quick Tasks navigation

`quick-tasks.ts` checks the Tasks command menu in Chromium and WebKit. It covers the native modal dialog, keyboard containment, Escape focus restoration for button and shortcut openers, no-match behavior, named destination focus, repeated History and app-signature navigation, and the guard for another open modal. Both themes run at 900 × 600, 1100 × 760 and 1512 × 900. A 320 × 720 case checks the compact dialog. Every case checks layout overflow, serious axe findings, browser runtime errors, external requests and demo calls that could start scans, actions or provider work.

```sh
cd apps/desktop
pnpm exec tsx qa/quick-tasks.ts --port 1620 --out /tmp/talos-quick-tasks-chromium
pnpm exec tsx qa/quick-tasks.ts --webkit --port 1621 --out /tmp/talos-quick-tasks-webkit
```

## Cited recall and a long assistant session

`security-memory.ts` checks local recall without a ready model, dated citations, a second citation while History is open, repeated citation navigation after filter edits, search, source filters, clearing and truthful empty recall. It runs six layout and theme combinations. `--soak-minutes=N` repeats them for N real minutes. Each cycle reloads its fixture.

`assistant-session.ts` keeps one page mounted. It repeats local questions, Tasks navigation, Gmail selection and local message review, and History filtering without reloading. It checks that three completed recall exchanges remain, expired question echoes leave with their answers, selected email text does not survive navigation, and the default History page renders at most 50 events. It finishes by clearing the log and checking retirement. New runs also record post-clear DOM and heap samples. It records DOM counts and sampled Chromium heap usage after garbage collection. WebKit has DOM measurements only. Heap samples are observations, not proof that the app has no leaks.

Both harnesses pin fixture dates at local noon. Soak duration uses the real monotonic clock. Exact date-rollover behavior is covered separately by the core and History tests. Use a frozen demo build for a long run so source edits and Vite reloads do not restart the session.

`history-capacity.ts` uses the closed `journal=capacity` demo seed with 2,000 typed lines. It checks bounded History pages, a late saved-evidence citation, filters and related-event paging in both browser engines, at three desktop sizes and both themes. Its timing samples describe this fixture only. The harness also checks that reading History starts no scan, action, or provider work.

```sh
cd apps/desktop
pnpm exec tsx qa/history-capacity.ts --port 1648 --out /tmp/talos-history-capacity-chromium
pnpm exec tsx qa/history-capacity.ts --webkit --port 1649 --out /tmp/talos-history-capacity-webkit
```

```sh
cd apps/desktop
pnpm exec tsx qa/security-memory.ts --port 1644 --out /tmp/talos-security-memory-chromium
pnpm exec tsx qa/security-memory.ts --webkit --port 1644 --out /tmp/talos-security-memory-webkit
pnpm exec tsx qa/assistant-session.ts --port 1644 --soak-minutes=60 --out /tmp/talos-assistant-session-chromium
pnpm exec tsx qa/assistant-session.ts --webkit --port 1644 --soak-minutes=60 --out /tmp/talos-assistant-session-webkit
```

## Storage, 30 October 2026

Storage is a main navigation destination beside Guide, Security and Settings. Run `pnpm exec tsx qa/storage.ts --port 1630 --out /tmp/talos-storage` for the integrated browser checks. The harness covers light and dark themes at 900 × 600, 1100 × 760 and 1512 × 900. It checks review gating, protected data, search, selection across navigation, system insights, overflow and accessibility. The native backend and source protection tests are described in [STORAGE.md](../../../docs/STORAGE.md).

## Password review

`passwords.ts` checks the demo review screen in light and dark themes at 900 × 600, 1100 × 760 and 1512 × 900. It checks conflict selection and export gating, navigation retention, clear behavior, overflow, serious or critical axe findings, runtime errors and external requests. Demo mode uses synthetic accounts. This browser walk does not open the native file picker, import real password exports, or write a file.

```sh
cd apps/desktop
pnpm exec tsx qa/passwords.ts --port 1640 --out /tmp/talos-password-review
```

Native parser, merge, export and 500-account coverage is in the Rust `password_review` module tests. These checks do not verify Apple Passwords or Chrome transfer behavior on a real Mac. See [Password review and reconciliation](../../../docs/design/DESIGN-PASSWORDS.md) for scope and limitations.


## Password assistant and Chrome companion

`password-assistant.ts` uses 500 synthetic accounts across 100 services. It checks ChatGPT and Claude plan demo routes in both themes at two window sizes. It covers consent, optional exposure screening, bulk source choice, model coverage, replacement preparation, explicit completion, accessibility and layout. The demo has no password values or external requests.

`password-companion.ts` loads the actual extension in isolated Chromium and connects it to the real native bridge with synthetic credentials. It checks login and change filling, default no-submit behavior, separately approved submission, consumed approval, wrong origins, challenges and disconnect. Its temporary manifest adds access to the fixture origin. The shipped manifest uses activeTab for websites. The script never opens a personal browser profile.

```sh
cd apps/desktop
pnpm exec tsx qa/password-assistant.ts
cargo build --manifest-path src-tauri/Cargo.toml --example talos-password-tools
pnpm exec tsx qa/password-companion.ts
```

The following explicit live checks send synthetic site/count facts through the existing provider connection. They do not send passwords or change accounts. ChatGPT passed 500 accounts across 500 services with 24 valid priorities in 58.65 seconds on 30 October 2026. Claude returned `needs_sign_in`; its live route needs reconnecting and a rerun. These are inventory review timings, not timings for 500 real website changes.

```sh
pnpm exec tsx qa/password-ai-live.ts --run
pnpm exec tsx qa/password-ai-live.ts --run --claude
cargo test --manifest-path src-tauri/Cargo.toml live_public_password_range_is_parsed_by_the_production_client -- --ignored
```

The opt-in native network check uses the public Pwned Passwords example. Imported secrets remain in native memory. The paired companion receives the current and replacement passwords only for the approved exact origins. See [the design and boundaries](../../../docs/design/DESIGN-PASSWORDS.md).

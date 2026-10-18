import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";

/** Shared pieces of the QA scripts: CLI args, the demo server, Chrome, and the screen walk. */

export const DESKTOP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface CliArgs {
  readonly port: number;
  readonly out: string;
}

export function parseArgs(argv: readonly string[], defaults: CliArgs): CliArgs {
  let port = defaults.port;
  let out = defaults.out;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--port" && next !== undefined) {
      port = Number(next);
      i += 1;
    } else if (arg === "--out" && next !== undefined) {
      out = next;
      i += 1;
    } else if (arg?.startsWith("--port=")) {
      port = Number(arg.slice("--port=".length));
    } else if (arg?.startsWith("--out=")) {
      out = arg.slice("--out=".length);
    }
  }
  if (!Number.isInteger(port) || port <= 0) throw new Error(`bad --port: ${port}`);
  return { port, out: resolve(out) };
}

export type WalkName = "expert" | "guided" | "ai" | "watch" | "accept" | "chat" | "daily";
const WALK_NAMES: readonly WalkName[] = ["expert", "guided", "ai", "watch", "accept", "chat", "daily"];

/** `--only expert|guided|ai|watch|accept|chat|daily` limits a script to one walk; absent, every walk runs (`daily` is also the end of `guided`). */
export function parseOnly(argv: readonly string[]): WalkName | null {
  const index = argv.indexOf("--only");
  const raw = index >= 0 ? argv[index + 1] : argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
  if (raw === undefined) return null;
  if (!(WALK_NAMES as readonly string[]).includes(raw)) throw new Error(`bad --only: ${raw} (expected ${WALK_NAMES.join(", ")})`);
  return raw as WalkName;
}

async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface DemoServer {
  readonly baseUrl: string;
  /** Kills the server only if this process started it. */
  stop(): Promise<void>;
}

/** Uses a server already answering on the port, otherwise starts the demo build and owns it. */
export async function ensureServer(port: number): Promise<DemoServer> {
  const baseUrl = `http://localhost:${port}`;
  if (await answers(baseUrl)) {
    console.error(`[qa] using the server already on ${baseUrl}`);
    return { baseUrl, stop: async () => undefined };
  }
  const viteBin = join(DESKTOP_DIR, "node_modules", "vite", "bin", "vite.js");
  const env: NodeJS.ProcessEnv = { ...process.env, VITE_TALOS_DEMO: "1" };
  delete env["TAURI_ENV_PLATFORM"];
  const child: ChildProcess = spawn(process.execPath, [viteBin, "--strictPort", "--port", String(port)], {
    cwd: DESKTOP_DIR,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  let exited = false;
  child.on("exit", () => {
    exited = true;
  });

  const stop = async (): Promise<void> => {
    if (exited || child.pid === undefined) return;
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    for (let i = 0; i < 40 && !exited; i += 1) await sleep(50);
    if (!exited) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
  };
  const onSignal = () => {
    void stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (exited) break;
    if (await answers(baseUrl)) {
      console.error(`[qa] started the demo server on ${baseUrl} (pid ${child.pid})`);
      return { baseUrl, stop };
    }
    await sleep(250);
  }
  await stop();
  throw new Error(`the demo server did not answer on ${baseUrl}\n${output}`);
}

export async function launchChrome(): Promise<Browser> {
  return chromium.launch({ channel: "chrome", headless: true });
}

export interface Shot {
  readonly name: string;
  /** The screen changes with time; reach it again before every capture. */
  readonly volatile?: boolean;
  /** A fixed window size instead of the two app sizes: the 320 px watch window. */
  readonly size?: { readonly width: number; readonly height: number };
  /** The colour schemes to capture; both when absent (the wide-window check runs light only). */
  readonly schemes?: readonly Scheme[];
}

/** Called once per screen. `reach` performs the steps that lead to it and may be called again when the shot is volatile. */
export type Visit = (shot: Shot, reach: () => Promise<void>) => Promise<void>;

const NAV = { name: "Main" } as const;
const STEP_TIMEOUT = 20_000;

/** The list row reads "All checks" (NAV_LABELS.findings, pinned by Sidebar.test.ts); the walks still say "Findings". */
const NAV_LABEL_FOR: Readonly<Record<string, string>> = { Findings: "All checks" };

/** Sidebar rows in both shells: the main nav holds the screens; Settings is the foot row outside it. */
async function nav(page: Page, label: string): Promise<void> {
  const sidebar = page.locator("aside.sidebar");
  const row = label === "Settings" ? sidebar.locator(".sidebar-foot") : sidebar.getByRole("navigation", NAV);
  await row.getByRole("button", { name: NAV_LABEL_FOR[label] ?? label, exact: true }).click();
}

/** The strip's "‹ Back" in both shells, drawn when a route sits under the current one. */
async function back(page: Page): Promise<void> {
  await page.locator("header.title-strip button.toolbar-back").click();
}

async function heading(page: Page, name: string | RegExp, level: 1 | 2 | 3 = 1): Promise<void> {
  await page.getByRole("heading", { name, level }).first().waitFor({ timeout: STEP_TIMEOUT });
}

async function runCheckUp(page: Page): Promise<void> {
  await heading(page, "Overview");
  await page.getByRole("button", { name: "Run check-up" }).click();
  await page.getByText("Last check-up").waitFor({ timeout: STEP_TIMEOUT });
  await settleScore(page);
}

/** The score ring eases up over 900 ms; waits until its figure matches the meter value, or there is no ring. */
async function settleScore(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const meter = document.querySelector(".score-meter [role='meter']");
      if (meter === null) return true;
      const figure = meter.querySelector(".score-meter-figure")?.textContent?.trim();
      return figure === meter.getAttribute("aria-valuenow");
    },
    undefined,
    { timeout: STEP_TIMEOUT },
  );
}

/** A card is an article whose headline link opens the finding. */
async function openCard(page: Page, headline: RegExp): Promise<void> {
  await page.locator("article.finding-card").filter({ hasText: headline }).first().locator("a.finding-card-title").click();
  await heading(page, headline);
}

/** The pasted demo key: matches the LicenceField paste regex, so it verifies without a button press. */
const DEMO_LICENSE_KEY_PASTED = `TL1.${"DEMO".repeat(5)}.${"D".repeat(64)}`;

interface DemoCall {
  readonly kind: string;
  /** An id, a boolean (the licensed flag of watch_set_profile), a number or a list of ids; never a URL or machine text. */
  readonly arg?: string | number | boolean | readonly string[];
}

async function demoCalls(page: Page): Promise<DemoCall[]> {
  return page.evaluate(() => (window as unknown as { __talosDemoCalls?: DemoCall[] }).__talosDemoCalls ?? []);
}

/** Fails when the demo recorded anything that looks like a URL: the app never hands one to the browser. */
async function assertNoUrlRecorded(page: Page): Promise<void> {
  const calls = await demoCalls(page);
  if (/https?:/.test(JSON.stringify(calls))) throw new Error(`a URL was recorded: ${JSON.stringify(calls)}`);
}

/** The element must sit above the 600 px fold at the smallest window height. */
async function assertAboveFold(locator: ReturnType<Page["locator"]>, what: string): Promise<void> {
  const box = await locator.boundingBox();
  if (box === null || box.y + box.height > MIN_HEIGHT) throw new Error(`${what} is below the ${MIN_HEIGHT}px fold: ${JSON.stringify(box)}`);
}

/** Runs a paced check-up and asserts the Overview is not reached before the floor. */
async function pacedCheckUp(page: Page, floorMs: number): Promise<void> {
  const started = Date.now();
  await page.getByRole("button", { name: "Run check-up" }).click();
  await heading(page, "Checking your Mac");
  await page.getByText("Last check-up").waitFor({ timeout: STEP_TIMEOUT });
  const took = Date.now() - started;
  if (took < floorMs) throw new Error(`the Overview was reached after ${took} ms, before the ${floorMs} ms floor`);
}

/** Opens the fix sheet for a finding's in-app fix. */
async function openFixSheet(page: Page, headline: RegExp, verb: RegExp): Promise<void> {
  await openCard(page, headline);
  await page.locator(".fix-action-row").getByRole("button", { name: verb }).click();
  await page.getByRole("dialog").waitFor({ timeout: STEP_TIMEOUT });
}

/** A code block is a figure of `pre > code.code-line` lines, text only, with one Copy button per line only when the block copies (DESIGN-ITERATION-5 section 1). */
async function assertCodeBlocks(scope: ReturnType<Page["locator"]>, figures: number, copy: boolean): Promise<void> {
  const found = await scope.locator("figure.code-block").count();
  if (found !== figures) throw new Error(`expected ${figures} code block(s), found ${found}`);
  const lines = await scope.locator("figure.code-block > pre > code.code-line").count();
  if (lines === 0) throw new Error("a code block holds at least one pre > code.code-line");
  if ((await scope.locator("figure.code-block pre").count()) !== lines) throw new Error("every pre in a code block holds one code.code-line");
  if ((await scope.locator("figure.code-block code.code-line *").count()) > 0) throw new Error("a code line holds text nodes only");
  const buttons = await scope.locator("figure.code-block button").count();
  if (buttons !== (copy ? lines : 0)) throw new Error(`expected ${copy ? lines : 0} Copy button(s), found ${buttons}`);
}

/** Every screen the QA scripts cover, in order. The walk keeps SPA state between shots. */
export async function walk(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  // Every shot that is not about pacing collapses the scan schedule.
  // The v0.2 walk covers the expert home; guided=0 keeps it there (DESIGN-V03.md section 7, Harness).
  const url = (query: string, options: { paced?: boolean } = {}) => `${baseUrl}/?${query}&guided=0${options.paced === true ? "" : "&pace=0"}`;
  const goto = async (query: string, options: { paced?: boolean; reducedMotion?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: options.reducedMotion === true ? "reduce" : "no-preference" });
    await page.goto(url(query, options));
  };
  const LICENSED = "reset=1&fixture=dev-machine&licensed=1&onboarded=1&delay=0";

  // Dev machine, unlicensed, on-device AI.
  await visit({ name: "welcome-single" }, async () => {
    await goto("reset=1&fixture=dev-machine");
    await heading(page, "A calm check-up for your Mac");
  });
  await visit({ name: "welcome-filled" }, async () => {
    await page.getByRole("radio", { name: "As a freelancer" }).check();
    await page.getByRole("radio", { name: "Somewhat" }).check();
    await page.getByRole("switch", { name: /other people's data/ }).check();
  });
  await visit({ name: "overview-dev-machine" }, async () => {
    await page.getByRole("button", { name: "Start check-up" }).click();
    await heading(page, "Overview");
    await heading(page, "Next three fixes", 2);
  });
  // The shot keeps its name from v0.2; the rows now carry no inline action, so it asserts the row shape instead.
  await visit({ name: "overview-inline-actions" }, async () => {
    const rows = page.locator("section[aria-labelledby='next-fixes'] article.finding-card");
    if ((await rows.count()) < 3) throw new Error("the next three fixes should be three rows");
    if ((await rows.locator("button").count()) > 0) throw new Error("a finding row carries no inline action; the row opens the finding");
    if ((await rows.locator(".finding-card-cost").count()) < 3) throw new Error("each row names how the fix is applied");
    if ((await rows.and(page.locator(".finding-fail.finding-sev-critical, .finding-fail.finding-sev-high")).count()) === 0) throw new Error("a critical or high row carries the severity cue class");
  });
  await visit({ name: "findings-dev-machine" }, async () => {
    await nav(page, "Findings");
    await heading(page, "All checks");
  });
  await visit({ name: "findings-cost-words" }, async () => {
    for (const word of ["Fix in app", "Open Settings", "Steps"]) await page.locator(".finding-card-cost").filter({ hasText: word }).first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-free-dev-machine" }, async () => {
    await openCard(page, /The firewall is off/);
    await heading(page, "How to fix it", 2);
  });
  await visit({ name: "finding-locked-dev-machine" }, async () => {
    await back(page);
    await heading(page, "All checks");
    await openCard(page, /A shared folder is open to Everyone/);
    await page.getByRole("region", { name: "This fix is part of the full version" }).waitFor({ timeout: STEP_TIMEOUT });
  });
  // The valid line shows for 800 ms before the lock gives way, so every capture pastes afresh.
  await visit({ name: "lock-licence-pasted", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0");
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /A shared folder is open to Everyone/);
    const lock = page.getByRole("region", { name: "This fix is part of the full version" });
    await lock.getByPlaceholder("Paste your licence key").fill(DEMO_LICENSE_KEY_PASTED);
    await lock.locator(".licence-valid").waitFor({ timeout: STEP_TIMEOUT });
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "settings-reduced" }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0");
    await nav(page, "Settings");
    await heading(page, "Settings");
    await page.getByText("Not granted").first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "settings-dev-on" }, async () => {
    await page.getByRole("switch", { name: "Developer mode" }).check();
    await page.getByRole("radio", { name: "Claude API key" }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "window-inactive" }, async () => {
    await page.evaluate(() => document.querySelector(".shell")?.classList.add("window-inactive"));
  });
  // AI is free once connected (owner decision 2026-10-17): no licence, ChatGPT connected, the composer and an answer.
  const FREE_CONNECTED = "reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available";
  await visit({ name: "chat-from-sidebar" }, async () => {
    // The sidebar's "Chat" opens the chat in the guided shell on the same plan, with the same sidebar; its "Overview" row leads back.
    await goto(FREE_CONNECTED);
    await runCheckUp(page);
    await nav(page, "Chat");
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("aside.sidebar").count()) !== 1) throw new Error("the chat's guided shell draws no sidebar");
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 0) throw new Error("the chat draws a licence field for an unlicensed person");
    await page.locator(".chat-composer").waitFor({ timeout: STEP_TIMEOUT });
    await nav(page, "Overview");
    await heading(page, "Overview");
    await nav(page, "Chat");
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    await assertNoUrlRecorded(page);
  });
  // A non-free failing finding: the explanation is free, the fix stays behind its lock with the new body.
  await visit({ name: "explain-free" }, async () => {
    await goto(FREE_CONNECTED);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /Your Mac answers network probes/);
    const card = page.locator(".ai-card[data-ai-state='available_idle']");
    await card.waitFor({ timeout: STEP_TIMEOUT });
    await card.getByRole("button", { name: "Explain this for me" }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".ai-card.ai-locked").count()) !== 0) throw new Error("the AI card is locked");
    const lock = page.getByRole("region", { name: "This fix is part of the full version" });
    await lock.waitFor({ timeout: STEP_TIMEOUT });
    await lock.getByText("Three fixes are free. A licence unlocks every fix, Check again and the menu bar watch.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 1) throw new Error("one licence field, the fix lock's");
  });

  // Dev machine, licensed, on-device AI (fake).
  // The explanation is cached once it lands, so every capture starts from a fresh report.
  await visit({ name: "ai-streaming", volatile: true }, async () => {
    await goto(LICENSED);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /Your disk is not encrypted/);
    await page.getByRole("button", { name: "Explain this for me" }).click();
    await page.locator(".ai-card").getByRole("button", { name: "Stop" }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "ai-ready" }, async () => {
    await page.locator(".ai-card[data-ai-state='ready']").waitFor({ timeout: STEP_TIMEOUT });
    await assertModelMark(page);
  });
  await visit({ name: "findings-suggested-order" }, async () => {
    await back(page);
    await heading(page, "All checks");
    await page.locator(".findings-aside").getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".findings-aside").getByText("Start with").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "settings-licensed" }, async () => {
    await nav(page, "Settings");
    await page.getByText(/^Licensed, personal plan/).waitFor({ timeout: STEP_TIMEOUT });
  });
  for (const state of ["device_not_eligible", "apple_intelligence_not_enabled", "model_not_ready", "helper_unavailable"] as const) {
    await visit({ name: `ai-${state.replace(/_/g, "-")}` }, async () => {
      await goto(`${LICENSED}&ai=${state}`);
      await runCheckUp(page);
      await page.locator(`.ai-card[data-ai-state="${state}"]`).waitFor({ timeout: STEP_TIMEOUT });
    });
  }
  await visit({ name: "ai-failed" }, async () => {
    await goto(`${LICENSED}&explainer=network`);
    await runCheckUp(page);
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='failed']").waitFor({ timeout: STEP_TIMEOUT });
  });

  // Fix sheet. Rule 002 is an admin fix; 013 (forced to fail) needs no password; 029 takes a passphrase.
  await visit({ name: "fix-confirm-admin" }, async () => {
    await goto(LICENSED);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openFixSheet(page, /The firewall is off/, /^Turn on/);
    await page.getByText("macOS will ask for your administrator password", { exact: false }).waitFor({ timeout: STEP_TIMEOUT });
    await assertAboveFold(page.getByRole("dialog").locator(".sheet-actions .button-primary"), "the sheet's primary button");
    const calls = await demoCalls(page);
    if (!calls.some((c) => c.kind === "fixPreview" && c.arg === "TL-MAC-002")) throw new Error(`no fixPreview recorded: ${JSON.stringify(calls)}`);
  });
  await visit({ name: "fix-confirm-user" }, async () => {
    await goto(`${LICENSED}&fail=013`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openFixSheet(page, /The screen does not lock itself/, /./);
    await page.getByRole("dialog").getByText("No password is needed.").waitFor({ timeout: STEP_TIMEOUT });
    await page.getByRole("dialog").getByText(/^Currently /).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-waiting-password", volatile: true }, async () => {
    await goto(`${LICENSED}&fix_delay=4000`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openFixSheet(page, /The firewall is off/, /^Turn on/);
    await page.getByRole("dialog").getByRole("button", { name: /^Turn on/ }).click();
    await page.getByText("Waiting for macOS to check your password").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-running", volatile: true }, async () => {
    await page.getByText(/^Running \(1 of/).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-done" }, async () => {
    await page.getByText(/^Done\./).waitFor({ timeout: STEP_TIMEOUT });
    const calls = await demoCalls(page);
    if (!calls.some((c) => c.kind === "fixApply")) throw new Error(`no fixApply recorded: ${JSON.stringify(calls)}`);
    await assertNoUrlRecorded(page);
  });
  const ERRORS = ["cancelled", "wrong_password", "command_failed", "timeout", "precondition_changed", "plan_expired", "invalid_choice", "invalid_input", "not_in_catalog", "busy"] as const;
  for (const error of ERRORS) {
    await visit({ name: `fix-${error.replace(/_/g, "-")}` }, async () => {
      await goto(`${LICENSED}&fix=${error}&fix_delay=0`);
      await runCheckUp(page);
      await nav(page, "Findings");
      await heading(page, "All checks");
      await openFixSheet(page, /The firewall is off/, /^Turn on/);
      await page.getByRole("dialog").getByRole("button", { name: /^Turn on/ }).click();
      await page.getByRole("dialog").getByRole("alert").waitFor({ timeout: STEP_TIMEOUT });
    });
  }
  await visit({ name: "fix-still-failing" }, async () => {
    await goto(`${LICENSED}&fix=still_failing&fix_delay=0`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openFixSheet(page, /The firewall is off/, /^Turn on/);
    await page.getByRole("dialog").getByRole("button", { name: /^Turn on/ }).click();
    await page.getByText(/the check still fails/).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-passphrase" }, async () => {
    await goto(LICENSED);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openFixSheet(page, /An SSH key has no passphrase/, /./);
    await page.getByLabel("New passphrase").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-watching" }, async () => {
    await goto(LICENSED);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /Your disk is not encrypted/);
    await page.locator(".fix-action-row").getByRole("button", { name: "Open System Settings" }).click();
    await page.getByText(/Watching for the change/).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "fix-passed" }, async () => {
    await goto(`${LICENSED}&poll_after=1`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /Your disk is not encrypted/);
    await page.locator(".fix-action-row").getByRole("button", { name: "Open System Settings" }).click();
    await page.locator(".status-strip-passed").waitFor({ timeout: STEP_TIMEOUT });
  });

  // Iteration 5, watch side: the two new in-app rows (032 fails on the dev machine; 034 is forced), the code blocks, and the Full Disk Access lines of a test build.
  await visit({ name: "finding-032-fix" }, async () => {
    await goto(LICENSED);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /AirDrop is open to everyone/);
    await heading(page, "How to fix it", 2);
    await page.locator(".fix-action-row").getByRole("button", { name: "Turn it off", exact: true }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-034-fix" }, async () => {
    await goto(`${LICENSED}&fail=034`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /Internet Sharing is on/);
    await heading(page, "How to fix it", 2);
    // The admin row's primary carries the password ellipsis.
    await page.locator(".fix-action-row").getByRole("button", { name: /^Turn it off…$/ }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-ssh-keys" }, async () => {
    await goto(LICENSED);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /An SSH key has no passphrase/);
    const fold = page.locator("details.fix-manual");
    await fold.locator("summary").click();
    await fold.locator("figure.code-block").first().waitFor({ timeout: STEP_TIMEOUT });
    await assertCodeBlocks(fold, 2, true);
    await fold.locator(".code-block-caption").filter({ hasText: "Asks you to type" }).first().waitFor({ timeout: STEP_TIMEOUT });
    await fold.locator(".code-block-caption").filter({ hasText: "keeps the .pem format" }).first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-sip" }, async () => {
    await goto(`${LICENSED}&fail=005`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openCard(page, /System protection \(SIP\) is off/);
    const card = page.locator("section.fix-card");
    await card.locator("figure.code-block").first().waitFor({ timeout: STEP_TIMEOUT });
    await assertCodeBlocks(card, 1, true);
    if ((await card.locator("details.fix-manual").count()) > 0) throw new Error("a manual fix shows its block without a fold");
    if ((await card.locator(".code-block-caption").count()) > 0) throw new Error("csrutil enable is a user line with no caption");
  });
  await visit({ name: "fix-sheet-what-will-run" }, async () => {
    await goto(`${LICENSED}&dev=1`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await openFixSheet(page, /The firewall is off/, /^Turn on/);
    const plan = page.getByRole("dialog").locator("details.fix-plan");
    if ((await plan.getAttribute("open")) === null) throw new Error("Developer mode opens the What will run disclosure");
    await assertCodeBlocks(plan, 1, false);
    await plan.locator(".code-block-caption").filter({ hasText: "Needs your password" }).first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "settings-permissions-dev" }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0&bundled=0");
    await nav(page, "Settings");
    await heading(page, "Settings");
    await page.getByText("Not granted").first().waitFor({ timeout: STEP_TIMEOUT });
    await page.getByText("This is a test build, so it is not listed.").waitFor({ timeout: STEP_TIMEOUT });
    await page.getByText(/pnpm desktop:app/).waitFor({ timeout: STEP_TIMEOUT });
  });

  // Permissions, on the fixture where nothing could be read.
  await visit({ name: "permission-watching" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0");
    await runCheckUp(page);
    await page.getByRole("button", { name: "Open Full Disk Access" }).click();
    await page.locator("[data-permission-state='watching']").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "permission-granted" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0&fda_after=1");
    await runCheckUp(page);
    await page.getByRole("button", { name: "Open Full Disk Access" }).click();
    await page.locator("[data-permission-state='granted']").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "permission-reopen" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0");
    await runCheckUp(page);
    await page.getByRole("button", { name: "Open Full Disk Access" }).click();
    await page.locator("[data-permission-state='reopen_needed']").waitFor({ timeout: 25_000 });
  });
  await visit({ name: "permission-prompting" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0&automation=not_determined");
    await runCheckUp(page);
    await page.getByRole("button", { name: "Allow" }).click();
    await page.locator("[data-permission-state='prompting']").waitFor({ timeout: STEP_TIMEOUT });
  });

  // Scanning pacing. Reached afresh for every capture.
  await visit({ name: "scanning-paced-2s", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true });
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await heading(page, "Checking your Mac");
    await page.locator(".scanning-subline").filter({ hasText: /^[4-7] of 17 areas$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertAboveFold(page.getByRole("button", { name: "Cancel" }), "the Cancel button");
  });
  await visit({ name: "scanning-paced-5s", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true });
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await page.locator(".scanning-subline").filter({ hasText: /^1[4-7] of 17 areas$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.getByText(/^\d+ found so far/).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "scanning-preparing", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true });
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await page.getByText("Preparing your report").first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "overview-transition", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true });
    await heading(page, "Overview");
    await pacedCheckUp(page, 6000);
    await sleep(100);
  });
  await visit({ name: "scanning-prompting", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0&automation=not_determined", { paced: true });
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await page.getByText("macOS is asking whether Talos Labs may read your login items").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "scanning-reduced-motion", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true, reducedMotion: true });
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await page.locator(".scanning-subline").filter({ hasText: /^[6-9] of 17 areas$/ }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "overview-after-reduced-motion" }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true, reducedMotion: true });
    await heading(page, "Overview");
    await pacedCheckUp(page, 4500);
  });

  // Other fixtures.
  await visit({ name: "overview-all-unavailable" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1");
    await runCheckUp(page);
    await heading(page, "Nothing could be checked", 2);
    await heading(page, "Couldn't check", 2);
  });
  await visit({ name: "findings-all-unavailable" }, async () => {
    await nav(page, "Findings");
    await heading(page, "All checks");
    await page.locator("section[aria-labelledby='group-couldn-t-check'] article.finding-card").first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-unknown-all-unavailable" }, async () => {
    await page.locator("section[aria-labelledby='group-couldn-t-check'] article.finding-card a.finding-card-title").first().click();
    await heading(page, /^Couldn't check whether/);
  });
  await visit({ name: "overview-hardened" }, async () => {
    await goto("reset=1&fixture=hardened&onboarded=1");
    await runCheckUp(page);
    await heading(page, "Nothing needs fixing", 2);
  });
  await visit({ name: "overview-fresh-install" }, async () => {
    await goto("reset=1&fixture=fresh-install&onboarded=1");
    await runCheckUp(page);
  });
  await visit({ name: "overview-windows-minimal" }, async () => {
    await goto("reset=1&fixture=windows-minimal&onboarded=1");
    await runCheckUp(page);
  });
  await visit({ name: "findings-windows-minimal" }, async () => {
    await nav(page, "Findings");
    await heading(page, "All checks");
    await page.getByText(/checks do not apply to this Mac\.$/).waitFor({ timeout: STEP_TIMEOUT });
  });
  /* Wide window (iteration 5): the Findings list, a finding, Settings and the Overview fill the width past the sidebar; the Overview again at 1800x1000. */
  await visit({ name: "expert-wide", size: WIDE, schemes: ["light"] }, async () => {
    await page.setViewportSize(WIDE);
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0");
    await runCheckUp(page);
    await nav(page, "Findings");
    await heading(page, "All checks");
    await assertWide(page, WIDE.width, "expert");
    await openCard(page, /The firewall is off/);
    await heading(page, "How to fix it", 2);
    await assertWide(page, WIDE.width, "expert");
    await nav(page, "Settings");
    await heading(page, "Settings");
    await assertWide(page, WIDE.width, "expert");
    await nav(page, "Overview");
    await heading(page, "Overview");
    await assertWide(page, WIDE.width, "expert");
    await page.setViewportSize(WIDE_END);
    await assertWide(page, WIDE_END.width, "expert");
    await page.setViewportSize(WIDE);
    await assertWide(page, WIDE.width, "expert");
  });
  await page.setViewportSize(SIZES[0] ?? WIDE);
}

/** Lets the scrolling content column grow so a full-page screenshot shows the whole screen, and keeps the shell at least one window tall. */
const UNROLL_CSS =
  "html, body, #root { height: auto !important; } #root, .shell { min-height: 100vh; } .shell { height: auto !important; } .content { overflow: visible !important; } .findings-aside { position: static !important; max-height: none !important; } *, *::before, *::after { transition: none !important; animation: none !important; }";

export async function unrollPage(page: Page): Promise<void> {
  await page.evaluate((css) => {
    if (document.getElementById("qa-unroll") !== null) return;
    const style = document.createElement("style");
    style.id = "qa-unroll";
    style.textContent = css;
    document.head.appendChild(style);
  }, UNROLL_CSS);
}

/** Two animation frames, so the compositor has painted after a resize or a colour-scheme change. */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

/**
 * Captures the whole screen as a plain viewport screenshot: the viewport is grown to the document
 * height first. Chromium's beyond-viewport capture (fullPage: true) sometimes paints a stale band
 * of the page top at the bottom of the image; this path never uses it.
 */
export async function captureWholeScreen(page: Page, size: { width: number; height: number }, scheme: Scheme, file: string, options: { fixed?: boolean } = {}): Promise<void> {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: scheme });
  // Park the pointer so the row under the last click is not captured in its hover state.
  await page.mouse.move(0, 0);
  await unrollPage(page);
  await settle(page);
  // A fixed window (the watch) is captured at its own size, clipping and all. The app grows the viewport until the
  // document fits: the guided top padding steps up past 700 px tall, so one resize can leave the foot 30 px short.
  if (options.fixed !== true) {
    let height = size.height;
    for (let pass = 0; pass < 3; pass += 1) {
      const wanted = await page.evaluate(() => document.documentElement.scrollHeight);
      if (wanted <= height) break;
      height = wanted;
      await page.setViewportSize({ width: size.width, height });
      await settle(page);
    }
  }
  await page.screenshot({ path: file, fullPage: false });
}

export type Scheme = "light" | "dark";
export const SCHEMES: readonly Scheme[] = ["light", "dark"];
export const SIZES: readonly { width: number; height: number }[] = [
  { width: 1100, height: 760 },
  { width: 900, height: 600 },
];
/** The smallest window the app allows (tauri.conf.json minHeight). */
const MIN_HEIGHT = 600;

/** The pasted demo key, for the paywall step. */
const GUIDED_KEY = DEMO_LICENSE_KEY_PASTED;
/** copy.ts PAYWALL.body: the one sentence the free version reads about the watch on the guided path. */
const PAYWALL_BODY = "The full version does them all and keeps an eye on your Mac from the menu bar.";
/** Settings.tsx FREE_LINE and PAID_LINE: the Licence section's two lines while unlicensed. */
const SETTINGS_FREE_LINE = "Free: the check-up, your AI and the three most valuable fixes";
const SETTINGS_PAID_LINE = "A licence adds every fix, Check again and the menu bar watch.";
const DEV = "reset=1&fixture=dev-machine&onboarded=1&delay=0";
const DEV_LICENSED = `${DEV}&licensed=1`;

/** A synthetic blur pauses the guide's auto-advance and stale timers, so a done line can be captured. */
async function blur(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
}
async function focus(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

/** Every guided shot: exactly one primary and at most one link, both above the 600 px fold at 900x600. The end screens keep "Check again" under the groups, so `foldLink: false` lets it scroll. */
export async function assertGuidedScreen(page: Page, options: { primaries?: number; foldLink?: boolean; fold?: boolean } = {}): Promise<void> {
  const want = options.primaries ?? 1;
  const primaries = await page.locator(".guided .button-primary").count();
  if (primaries !== want) throw new Error(`expected ${want} primary button(s), found ${primaries}`);
  const links = await page.locator(".guided .guided-link").count();
  if (links > 1) throw new Error(`expected at most one guided link, found ${links}`);
  const size = page.viewportSize();
  if (options.fold !== false && size !== null && size.height <= MIN_HEIGHT) {
    if (primaries > 0) await assertAboveFold(page.locator(".guided .button-primary").first(), "the primary button");
    if (links > 0 && options.foldLink !== false) await assertAboveFold(page.locator(".guided .guided-link").first(), "the link");
  }
}

/** The app-started checkup calls in order, less the day's paragraph (DESIGN-DAILY section 4), which is queued behind the plan brief and never before it. */
async function assertCheckupCalls(page: Page, expected: readonly string[]): Promise<void> {
  const calls = (await demoCalls(page)).filter((c) => c.kind === "checkup").map((c) => String(c.arg));
  const others = calls.filter((c) => c !== "daily");
  if (others.join(",") !== expected.join(",")) throw new Error(`expected the checkup calls ${expected.join(",")}, recorded ${calls.join(",")}`);
  const daily = calls.indexOf("daily");
  if (daily !== -1 && daily < calls.indexOf("plan")) throw new Error(`the daily call ran before the plan brief: ${calls.join(",")}`);
  if (calls.filter((c) => c === "daily").length > 1) throw new Error(`the daily call ran more than once: ${calls.join(",")}`);
}

/** The model's own names (MODEL_MARK_NAMES in src/app/labels.ts, pinned by GuidedModelBlock.test.tsx): the hidden mark in every model block. */
const MODEL_MARK_NAMES = ["Apple Intelligence", "ChatGPT", "Claude", "a local model"];

/**
 * No model text carries a provider badge (owner decision, 2026-10-18; DESIGN-ITERATION-5 section 6), and every `div.guided-model` holds a
 * visually hidden span whose text is the model's name. The watch window's reason line joins this assert after its own pass.
 */
async function assertModelMark(page: Page): Promise<void> {
  if ((await page.locator(".chat-badge, .ai-card-foot, .guided-model-badge").count()) !== 0) throw new Error("a model text carries a badge");
  if (/Not verified\./.test((await page.locator("body").textContent()) ?? "")) throw new Error("a Not verified label is on the screen");
  const marks = await page.locator("div.guided-model").evaluateAll((blocks) => blocks.map((b) => b.querySelector(":scope > span.visually-hidden")?.textContent ?? null));
  for (const mark of marks) if (mark === null || !MODEL_MARK_NAMES.includes(mark)) throw new Error(`a model block lacks its hidden provider mark: ${JSON.stringify(mark)}`);
}

/** AI presence: one model block from `provider` (its data-provider attribute), no badge, in the DOM after the primary and the link (DESIGN-AI-PRESENCE section 1, "Below the controls"). */
async function assertModelBelowLink(page: Page, selector: string, provider: string): Promise<void> {
  const block = page.locator(`.guided ${selector}`);
  await block.waitFor({ timeout: STEP_TIMEOUT });
  if ((await page.locator(".guided .guided-model").count()) !== 1) throw new Error("the screen draws more than one model block");
  const text = ((await block.locator(".model-text").textContent()) ?? "").trim();
  if (text.length === 0) throw new Error("the model block is empty");
  if ((await block.getAttribute("data-provider")) !== provider) throw new Error(`the model block is not from ${provider}`);
  await assertModelMark(page);
  if ((await block.locator("button, a").count()) !== 0) throw new Error("the model block holds a control");
  const placed = await page.evaluate((sel) => {
    const model = document.querySelector(`.guided ${sel}`);
    if (model === null) return "missing";
    const controls = [document.querySelector(".guided .button-primary"), document.querySelector(".guided .guided-link")].filter((el): el is Element => el !== null);
    return controls.every((el) => (el.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) ? "ok" : "above";
  }, selector);
  if (placed !== "ok") throw new Error(`the model block is ${placed}: it belongs below the primary and the link`);
}

/** The end screen's "Do this next" card: the one primary, the cue class, and the spiral and horizon bands around it. */
async function assertEndScreen(page: Page, next: { label: string; cue: "critical" | "high" | null } | null): Promise<void> {
  await assertGuidedScreen(page, { primaries: next === null ? 0 : 1, foldLink: false });
  // The bands are asked for in an effect, so they land a frame after the headline.
  await page.locator(".guided-content > .hero-spiral").waitFor({ timeout: STEP_TIMEOUT });
  await page.locator(".guided-content > .hero-horizon").waitFor({ timeout: STEP_TIMEOUT });
  const cards = await page.locator(".guided-next-card").count();
  if (next === null) {
    if (cards !== 0) throw new Error("the end screen shows a next card with nothing to do");
    return;
  }
  if (cards !== 1) throw new Error(`expected one next card, found ${cards}`);
  const label = (await page.locator(".guided-next-card .button-primary").textContent())?.trim();
  if (label !== next.label) throw new Error(`the next button reads "${label}", expected "${next.label}"`);
  const className = (await page.locator(".guided-next-card").getAttribute("class")) ?? "";
  const cue = className.includes("guided-next-critical") ? "critical" : className.includes("guided-next-high") ? "high" : null;
  if (cue !== next.cue) throw new Error(`the next card cue is ${cue}, expected ${next.cue}`);
  const rows = page.locator(".guided-end-row");
  if ((await rows.count()) > 0) {
    const box = await rows.first().boundingBox();
    if (box !== null && box.height < 40) throw new Error(`the first end row is ${box.height} px tall, under 44`);
  }
}

async function guidedTitle(page: Page, name: string | RegExp): Promise<void> {
  await page.locator(".guided h1").filter({ hasText: name }).first().waitFor({ timeout: STEP_TIMEOUT });
}

async function primary(page: Page, name: string | RegExp): Promise<void> {
  await page.locator(".guided .button-primary").filter({ hasText: name }).first().click();
}

async function link(page: Page, name: string | RegExp): Promise<void> {
  await page.locator(".guided .guided-link").filter({ hasText: name }).first().click();
}

async function progressTotal(page: Page): Promise<number> {
  const text = await page.locator(".guided-progress .guided-meta").first().textContent();
  const match = /of (\d+)/.exec(text ?? "");
  return match === null ? 0 : Number(match[1]);
}

/** The guided screens, light and dark, both sizes. */
export async function walkGuided(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  // The progress total may only grow within one walk; every goto starts a new one.
  let lastTotal = 0;
  const goto = async (query: string, options: { paced?: boolean; reducedMotion?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: options.reducedMotion === true ? "reduce" : "no-preference" });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
    lastTotal = 0;
  };
  const totalNeverDrops = async () => {
    const total = await progressTotal(page);
    if (total < lastTotal) throw new Error(`the progress total went down from ${lastTotal} to ${total}`);
    lastTotal = total;
  };

  await visit({ name: "guided-welcome" }, async () => {
    await goto("reset=1&fixture=dev-machine&delay=0");
    await guidedTitle(page, "Let's check your Mac.");
    await page.locator(".guided-content > .hero-spiral").waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page);
    if ((await page.getByRole("button", { name: "Skip" }).count()) !== 0) throw new Error("the guided welcome has no Skip");
  });
  await visit({ name: "welcome-no-sidebar", size: { width: 900, height: MIN_HEIGHT } }, async () => {
    // Before onboarding the welcome keeps the strip only: no sidebar, no Back, one primary and nothing dead.
    await goto("reset=1&fixture=dev-machine&delay=0");
    await guidedTitle(page, "Let's check your Mac.");
    if ((await page.locator("aside.sidebar").count()) !== 0) throw new Error("the pre-onboarding welcome draws a sidebar");
    if ((await page.locator("header.title-strip").count()) !== 1) throw new Error("the welcome draws more than one strip");
    if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the welcome draws Back");
    if ((await page.locator(".shell-bare").count()) !== 1) throw new Error("the welcome shell is not the bare one");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-scanning", volatile: true }, async () => {
    await goto("reset=1&fixture=dev-machine&delay=0", { paced: true });
    await primary(page, "Start");
    await page.locator(".guided-strip-title").filter({ hasText: "Checking your Mac" }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".scanning-subline").filter({ hasText: /of 17 areas$/ }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "guided-stopped" }, async () => {
    await page.getByRole("button", { name: "Cancel" }).click();
    await guidedTitle(page, "I stopped before finishing.");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-plan" }, async () => {
    const started = Date.now();
    await goto(DEV, { paced: true });
    await guidedTitle(page, "I found 3 things to fix.");
    await page.locator(".guided-urgent").filter({ hasText: "One of these is urgent." }).waitFor({ timeout: STEP_TIMEOUT });
    const took = Date.now() - started;
    if (took < 6000) throw new Error(`the plan was reached after ${took} ms, before the 6000 ms floor`);
    await assertGuidedScreen(page);
    lastTotal = 0;
    await totalNeverDrops();
  });
  await visit({ name: "guided-plan-list" }, async () => {
    await link(page, "Show me the list");
    await page.locator(".guided-list").waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page);
  });
  /* AI presence region (DESIGN-AI-PRESENCE section 7): the plan reading and the step lines; brief=canned opts the demo's checkup in. */
  const BRIEF = `${DEV}&provider=chatgpt&ai=available&brief=canned`;
  const BRIEF_LICENSED = `${DEV_LICENSED}&provider=chatgpt&ai=available&brief=canned`;
  await visit({ name: "guided-plan-brief" }, async () => {
    await goto(BRIEF);
    await guidedTitle(page, "I found 3 things to fix.");
    await assertModelBelowLink(page, ".guided-plan-brief", "chatgpt");
    await assertGuidedScreen(page);
    await assertCheckupCalls(page, ["plan"]);
  });
  await visit({ name: "guided-plan-brief-none" }, async () => {
    await goto(`${DEV}&provider=chatgpt&ai=available`);
    await guidedTitle(page, "I found 3 things to fix.");
    await page.waitForTimeout(300);
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a model block is drawn with the brief refused");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-plan-brief-apple" }, async () => {
    await goto(`${DEV}&brief=canned`);
    await guidedTitle(page, "I found 3 things to fix.");
    await assertModelBelowLink(page, ".guided-plan-brief", "apple");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-fix-step-line" }, async () => {
    await goto(BRIEF);
    await guidedTitle(page, "I found 3 things to fix.");
    await page.locator(".guided-plan-brief").waitFor({ timeout: STEP_TIMEOUT });
    await primary(page, "Let's go");
    await guidedTitle(page, "The firewall is off");
    await assertModelBelowLink(page, ".guided-step-line", "chatgpt");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-show-step-line" }, async () => {
    await link(page, "Do this later");
    await guidedTitle(page, "Your disk is not locked");
    await assertModelBelowLink(page, ".guided-step-line", "chatgpt");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-batch-step-line" }, async () => {
    await goto(`${BRIEF_LICENSED}&fix_delay=0`);
    await guidedTitle(page, /^I found \d+ things to fix\.$/);
    await page.locator(".guided-plan-brief").waitFor({ timeout: STEP_TIMEOUT });
    await primary(page, "Let's go");
    await guidedTitle(page, /^I can fix \d+ things for you now\.$/);
    await assertModelBelowLink(page, ".guided-step-line", "chatgpt");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-since" }, async () => {
    await goto(`${DEV}&since=1`);
    await guidedTitle(page, "Since last time.");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-batch-confirm" }, async () => {
    await goto(`${DEV_LICENSED}&fix_delay=0`);
    await guidedTitle(page, "I found 8 things to fix.");
    await primary(page, "Let's go");
    await guidedTitle(page, "I can fix 4 things for you now.");
    // The four names carry no circle, as the chat's batch card draws them.
    if ((await page.locator(".guided-step .guided-list .guided-bullet").count()) !== 0) throw new Error("the batch confirm rows draw bullets");
    await assertGuidedScreen(page);
    await totalNeverDrops();
  });
  await visit({ name: "guided-batch-working", volatile: true }, async () => {
    await goto(`${DEV_LICENSED}&fix_delay=4000`);
    await primary(page, "Let's go");
    await blur(page);
    await primary(page, "Fix these for me");
    // One idea while it runs: the password sentence is headline and body, the activity rows name the password step, the list is gone.
    await guidedTitle(page, "Your Mac is asking for your password.");
    await page.locator(".guided .guided-activity .activity-word").filter({ hasText: "your password" }).first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided .guided-list").count()) !== 0) throw new Error("the working batch shows no list");
    await assertGuidedScreen(page, { primaries: 0 });
    if ((await page.locator(".guided .guided-link").count()) !== 0) throw new Error("the batch exposes no cancel while it runs");
  });
  await visit({ name: "guided-batch-done" }, async () => {
    await goto(`${DEV_LICENSED}&batch=ok&fix_delay=0`);
    await primary(page, "Let's go");
    await blur(page);
    await primary(page, "Fix these for me");
    await guidedTitle(page, "Done. 4 things fixed.");
    await page.locator(".guided [role='status']").filter({ hasText: "Done. 4 things fixed." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page, { primaries: 0 });
    const calls = await demoCalls(page);
    const preview = calls.find((c) => c.kind === "fixPreviewBatch");
    if (preview === undefined || JSON.stringify(preview.arg) !== JSON.stringify(["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"])) throw new Error(`no fixPreviewBatch for the four rules: ${JSON.stringify(calls)}`);
    if (calls.filter((c) => c.kind === "fixApplyBatch").length !== 1) throw new Error(`expected one fixApplyBatch: ${JSON.stringify(calls)}`);
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "guided-batch-partial" }, async () => {
    await goto(`${DEV_LICENSED}&batch=partial&fix_delay=0`);
    await primary(page, "Let's go");
    const before = await progressTotal(page);
    await blur(page);
    await primary(page, "Fix these for me");
    await guidedTitle(page, "2 of 4 fixed.");
    await assertGuidedScreen(page);
    const after = await progressTotal(page);
    if (after < before) throw new Error(`the total went from ${before} to ${after} on a partial batch`);
  });
  for (const outcome of ["cancelled", "wrong_password"] as const) {
    await visit({ name: `guided-batch-${outcome.replace(/_/g, "-")}` }, async () => {
      await goto(`${DEV_LICENSED}&batch=${outcome}&fix_delay=0`);
      await primary(page, "Let's go");
      await primary(page, "Fix these for me");
      await guidedTitle(page, outcome === "cancelled" ? "You closed the password box." : "That password did not work.");
      await assertGuidedScreen(page);
    });
  }
  await visit({ name: "guided-fix-single" }, async () => {
    await goto(`${DEV}&fix_delay=0`);
    await primary(page, "Let's go");
    await guidedTitle(page, "The firewall is off");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-fix-done" }, async () => {
    await blur(page);
    await primary(page, "Turn it on");
    await guidedTitle(page, "Done. The firewall is on.");
    await assertGuidedScreen(page, { primaries: 0 });
    const calls = await demoCalls(page);
    if (calls.filter((c) => c.kind === "fixPreview").length !== 1 || calls.filter((c) => c.kind === "fixApply").length !== 1) throw new Error(`expected one fixPreview and one fixApply: ${JSON.stringify(calls)}`);
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "guided-fix-failed" }, async () => {
    await goto(`${DEV}&fix=command_failed&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "That did not work.");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-fix-still-failing" }, async () => {
    await goto(`${DEV}&fix=still_failing&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "It ran, but the setting has not changed yet.");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-show" }, async () => {
    await goto(DEV);
    await primary(page, "Let's go");
    await link(page, "Do this later");
    await guidedTitle(page, "Your disk is not locked");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-show-watching" }, async () => {
    await blur(page);
    await primary(page, "Show me where");
    await guidedTitle(page, "I've opened the right page.");
    await page.locator(".guided-watch").waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page, { primaries: 0 });
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "guided-show-stale" }, async () => {
    await focus(page);
    await guidedTitle(page, "It doesn't look changed yet.");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-show-passed" }, async () => {
    await goto(`${DEV}&poll_after=1`);
    await primary(page, "Let's go");
    await link(page, "Do this later");
    await blur(page);
    await primary(page, "Show me where");
    await guidedTitle(page, "Done. Your disk is locked.");
    await assertGuidedScreen(page, { primaries: 0 });
  });
  await visit({ name: "guided-later-notice" }, async () => {
    await goto(`${DEV}&memory=${encodeURIComponent(JSON.stringify({ version: 1, snoozed: {}, laterCount: {}, waiting: {}, pendingRestart: [], paywallSnoozedUntil: null, permissionAskedAt: {} }))}`);
    await primary(page, "Let's go");
    await link(page, "Do this later");
    await guidedTitle(page, "Your disk is not locked");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-question-backup" }, async () => {
    await goto(`${DEV_LICENSED}&batch=ok&fix=ok&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Fix these for me");
    await guidedTitle(page, "A shared folder has no password");
    await primary(page, "Stop sharing it");
    await guidedTitle(page, "Your Mac has no backup");
    await page.getByText("Do you have a disk for backups?").waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-permission" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0");
    await primary(page, "Let's go");
    await guidedTitle(page, "Can I check your web browser too?");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-permission-watching" }, async () => {
    await blur(page);
    await primary(page, "Show me where");
    await guidedTitle(page, "I've opened the right page.");
    await assertGuidedScreen(page, { primaries: 0 });
    const note = await page.evaluate(() => localStorage.getItem("talos.continue"));
    if (note !== JSON.stringify({ kind: "guided" })) throw new Error(`talos.continue was not written before the pane opened: ${note}`);
  });
  await visit({ name: "guided-permission-reopen" }, async () => {
    await focus(page);
    await guidedTitle(page, "Nearly there.");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-paywall" }, async () => {
    await goto(DEV);
    await primary(page, "Let's go");
    for (let i = 0; i < 3; i += 1) await link(page, "Do this later");
    await link(page, "Not now");
    await guidedTitle(page, "There are 5 more things to fix.");
    await assertGuidedScreen(page);
    await totalNeverDrops();
  });
  await visit({ name: "guided-paywall-pasted", volatile: true }, async () => {
    await goto(DEV);
    await primary(page, "Let's go");
    for (let i = 0; i < 3; i += 1) await link(page, "Do this later");
    await link(page, "Not now");
    await guidedTitle(page, "There are 5 more things to fix.");
    await page.getByPlaceholder("Paste your licence key").fill(GUIDED_KEY);
    await page.locator(".licence-valid").waitFor({ timeout: STEP_TIMEOUT });
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "guided-explain", volatile: true }, async () => {
    await goto(`${DEV_LICENSED}&fix_delay=0`);
    await primary(page, "Let's go");
    await page.locator(".guided-explain summary").click();
    await page.locator(".guided-explain-body").waitFor({ timeout: STEP_TIMEOUT });
    // The fold check covers the streamed state, so wait for the "Writing" line to go.
    await page.locator(".guided-explain-body [role='status']").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-failed" }, async () => {
    await goto(`${DEV}&scan_error=collector_crashed`);
    await guidedTitle(page, "I couldn't finish checking.");
    await assertGuidedScreen(page);
    await primary(page, "Try again");
    await guidedTitle(page, "I found 3 things to fix.");
  });
  await visit({ name: "guided-end-all-done" }, async () => {
    await goto(`${DEV_LICENSED}&batch=ok&fix=ok&poll_after=1&fda_after=1&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Fix these for me");
    await guidedTitle(page, "A shared folder has no password");
    await primary(page, "Stop sharing it");
    await guidedTitle(page, "Your Mac has no backup");
    await primary(page, "Yes, show me where");
    // TL-MAC-032 (AirDrop to everyone) is in the batch since catalogue 0.3.1, so no step of its own follows the backup.
    await guidedTitle(page, "Your disk is not locked");
    await primary(page, "Show me where");
    // The batch's recheck of the updates area clears 010 on this fixture, so the update step may already be gone.
    await guidedTitle(page, /An update is waiting|Can I check your web browser too\?/);
    if ((await page.locator(".guided h1").filter({ hasText: "An update is waiting" }).count()) > 0) {
      await primary(page, "Show me where");
      await guidedTitle(page, "Can I check your web browser too?");
    }
    await primary(page, "Show me where");
    await guidedTitle(page, "Your Mac is in good shape.");
    // 014 (automatic login, low) is left alone on this fixture; a low rule left alone is not raised again.
    await assertEndScreen(page, null);
  });
  await visit({ name: "guided-end-partial" }, async () => {
    await goto(`${DEV}&fix=ok&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "Your disk is not locked");
    await link(page, "Do this later");
    await link(page, "Do this later");
    await link(page, "Not now");
    await link(page, "Not now");
    await guidedTitle(page, "Your Mac is safer than it was.");
    await page.getByText(/^Your disk is not locked\. That is the biggest risk left\.$/).waitFor({ timeout: STEP_TIMEOUT });
    await assertEndScreen(page, { label: "Show me where", cue: "critical" });
  });
  /* AI presence region (DESIGN-AI-PRESENCE moment 3): the close under the next card, only after a fix. */
  await visit({ name: "guided-end-brief" }, async () => {
    await goto(`${BRIEF}&fix=ok&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "Your disk is not locked");
    await link(page, "Do this later");
    await link(page, "Do this later");
    await link(page, "Not now");
    await link(page, "Not now");
    await guidedTitle(page, "Your Mac is safer than it was.");
    const block = page.locator(".guided-summary .guided-end-brief");
    await block.waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 1) throw new Error("the end screen draws more than one model block");
    if ((await block.getAttribute("data-provider")) !== "chatgpt") throw new Error("the end reading is not from ChatGPT");
    await assertModelMark(page);
    const order = await page.evaluate(() => {
      const card = document.querySelector(".guided-next-card");
      const model = document.querySelector(".guided-summary .guided-end-brief");
      const group = document.querySelector(".guided-end-group:not(.guided-next)");
      if (card === null || model === null) return "missing";
      const below = (card.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      const above = group === null || (model.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      return below && above ? "ok" : "misplaced";
    });
    if (order !== "ok") throw new Error(`the end reading is ${order}: it belongs under the next card and above the groups`);
    await assertEndScreen(page, { label: "Show me where", cue: "critical" });
    await assertCheckupCalls(page, ["plan", "end"]);
  });
  await visit({ name: "guided-end-brief-none" }, async () => {
    await goto(`${DEV}&provider=chatgpt&ai=available&fix=ok&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "Your disk is not locked");
    await link(page, "Do this later");
    await link(page, "Do this later");
    await link(page, "Not now");
    await link(page, "Not now");
    await guidedTitle(page, "Your Mac is safer than it was.");
    await page.waitForTimeout(300);
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a model block is drawn with the brief refused");
    await assertEndScreen(page, { label: "Show me where", cue: "critical" });
  });
  await visit({ name: "guided-end-nothing" }, async () => {
    await goto("reset=1&fixture=hardened&onboarded=1&delay=0");
    await guidedTitle(page, "Nothing needs fixing.");
    await assertEndScreen(page, null);
  });
  await visit({ name: "guided-end-unreadable" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0");
    await primary(page, "Let's go");
    await link(page, "Not now");
    await guidedTitle(page, "I couldn't check your Mac.");
    await page.getByText(/^I couldn't check \d+ areas\./).waitFor({ timeout: STEP_TIMEOUT });
    await assertEndScreen(page, null);
  });
  await visit({ name: "guided-reduced-motion" }, async () => {
    const started = Date.now();
    await goto(DEV, { paced: true, reducedMotion: true });
    await guidedTitle(page, "I found 3 things to fix.");
    const took = Date.now() - started;
    if (took < 4500) throw new Error(`the plan was reached after ${took} ms, before the 4500 ms reduced-motion floor`);
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-dev-what-will-run", volatile: true }, async () => {
    await goto(`${DEV_LICENSED}&dev=1&fix_delay=4000`);
    await primary(page, "Let's go");
    await blur(page);
    await primary(page, "Fix these for me");
    await page.locator(".guided-dev").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "overview-with-checkup-row" }, async () => {
    await goto(DEV);
    await guidedTitle(page, "I found 3 things to fix.");
    await nav(page, "Overview");
    await heading(page, "Overview");
    await page.locator("aside.sidebar").getByRole("button", { name: "Check-up", exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    // A row is a root: nothing sits under the Overview, so the strip draws no Back and no right-hand link.
    if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the Overview reached from a row draws Back");
    if ((await page.locator(".top-actions, .titlebar-link").count()) !== 0) throw new Error("the expert strip still holds right-hand links");
  });
  await visit({ name: "finding-back-from-overview" }, async () => {
    // A finding opened from the Overview: the strip's Back names the Overview and returns focus to the card it came from.
    await goto(DEV);
    await guidedTitle(page, "I found 3 things to fix.");
    await nav(page, "Overview");
    await heading(page, "Overview");
    await openCard(page, /Your disk is not encrypted/);
    const label = await page.locator("header.title-strip button.toolbar-back").getAttribute("aria-label");
    if (label !== "Back to Overview") throw new Error(`the finding's Back reads "${label}"`);
    if ((await page.locator("main .toolbar-back").count()) !== 0) throw new Error("the finding draws a Back of its own in the page head");
    await back(page);
    await heading(page, "Overview");
    const focused = await page.evaluate(() => ({ cls: document.activeElement?.className ?? "", tag: document.activeElement?.tagName ?? "" }));
    if (focused.tag !== "A" || !focused.cls.includes("finding-card-title")) throw new Error(`focus after Back is on ${focused.tag}.${focused.cls}, not the card's title`);
  });
  await visit({ name: "guided-sidebar-900", size: { width: 900, height: MIN_HEIGHT }, schemes: ["light"] }, async () => {
    // The minimum window: the column fits beside the 220 px sidebar with the 28 px padding guided.css sets under 960 px, and nothing scrolls sideways.
    // The size is set here, not by the runner, so the axe pass measures the same window as the shot.
    await page.setViewportSize({ width: 900, height: MIN_HEIGHT });
    await goto(DEV);
    await guidedTitle(page, "I found 3 things to fix.");
    await settle(page);
    const sidebar = await page.locator("aside.sidebar").boundingBox();
    const column = await page.locator("main.guided").boundingBox();
    if (sidebar === null || column === null) throw new Error("no sidebar or column at 900 px wide");
    if (Math.abs(sidebar.width - 220) > 1) throw new Error(`the sidebar is ${sidebar.width} px wide`);
    if (column.x < 262 - 2 || column.x + column.width > 858 + 2) throw new Error(`the column spans ${column.x} to ${column.x + column.width} px beside the sidebar`);
    const docWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    if (docWidth > 900) throw new Error(`the document scrolls sideways: ${docWidth} px`);
    const overflow = await page.locator(".content").first().evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    if (overflow.scroll > overflow.client + 1) throw new Error(`.content scrolls sideways: ${overflow.scroll} px against ${overflow.client} px`);
    await assertGuidedScreen(page);
  });
  await visit({ name: "settings-checkup" }, async () => {
    await nav(page, "Settings");
    await heading(page, "Settings");
    await page.getByRole("switch", { name: "Start on the guided check-up" }).waitFor({ timeout: STEP_TIMEOUT });
  });
  /* Wide window (iteration 5): the column centred and no sideways scroll on the welcome, plan, step and end screens; the end screens again at 1800x1000. */
  await visit({ name: "guided-wide", size: WIDE, schemes: ["light"] }, async () => {
    await page.setViewportSize(WIDE);
    await goto("reset=1&fixture=dev-machine&delay=0");
    await guidedTitle(page, "Let's check your Mac.");
    await assertWide(page, WIDE.width, "guided");
    await goto(`${DEV}&fix=ok&fix_delay=0`);
    await guidedTitle(page, "I found 3 things to fix.");
    await assertWide(page, WIDE.width, "guided");
    await primary(page, "Let's go");
    await guidedTitle(page, "The firewall is off");
    await assertWide(page, WIDE.width, "guided");
    await goto(`${DEV_LICENSED}&batch=ok&fix=ok&poll_after=1&fda_after=1&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Fix these for me");
    // Each step's primary moves on, whatever the batch holds, until the end screen; twelve taps is the guard.
    const END_TITLE = /Your Mac is (in good shape|safer than it was)\./;
    for (let i = 0; i < 12; i += 1) {
      await page.waitForFunction(() => document.querySelector(".guided .button-primary") !== null || /Your Mac is (in good shape|safer than it was)\./.test(document.querySelector(".guided h1")?.textContent ?? ""), undefined, { timeout: STEP_TIMEOUT });
      const title = (await page.locator(".guided h1").first().textContent()) ?? "";
      if (END_TITLE.test(title)) break;
      await page.locator(".guided .button-primary").first().click();
      await page.locator(".guided h1").filter({ hasNotText: title }).first().waitFor({ timeout: STEP_TIMEOUT });
      await settle(page);
    }
    await guidedTitle(page, END_TITLE);
    await assertWide(page, WIDE.width, "guided");
    await page.setViewportSize(WIDE_END);
    await assertWide(page, WIDE_END.width, "guided");
    await page.setViewportSize(WIDE);
    await goto(`${DEV}&fix=ok&fix_delay=0`);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "Your disk is not locked");
    await link(page, "Do this later");
    await link(page, "Do this later");
    await link(page, "Not now");
    await link(page, "Not now");
    await guidedTitle(page, "Your Mac is safer than it was.");
    await assertWide(page, WIDE.width, "guided");
    await page.setViewportSize(WIDE_END);
    await assertWide(page, WIDE_END.width, "guided");
    await page.setViewportSize(WIDE);
    await assertWide(page, WIDE.width, "guided");
    await assertGuidedScreen(page);
  });
  await page.setViewportSize(SIZES[0] ?? WIDE);
  await walkDaily(page, baseUrl, visit);
}

/** The Settings pill and the Disconnect button per seeded ChatGPT state (DESIGN-AI.md section 5). */
const SETTINGS_AI_STATES = [
  { name: "connected", ai: "available", pill: "Connected", disconnect: true },
  { name: "not-connected", ai: "not_connected", pill: "Not connected", disconnect: false },
  { name: "needs-sign-in", ai: "needs_sign_in", pill: "Needs sign-in", disconnect: true },
  { name: "limit-reached", ai: "limit_reached", pill: "Limit reached", disconnect: true },
  { name: "not-offered", ai: "not_offered", pill: "Not available yet", disconnect: false },
] as const;

/** The Overview card line and action per provider state (DESIGN-AI.md section 4, "Overview AiCard"), ChatGPT seeded. */
const OVERVIEW_AI_STATES = [
  { ai: "not_connected", text: "Get the order explained by the AI you already use.", action: "Connect my AI" },
  { ai: "connecting", text: "Waiting for you to sign in to ChatGPT in your browser.", action: "Cancel" },
  { ai: "needs_sign_in", text: "ChatGPT signed me out.", action: "Sign in again" },
  { ai: "limit_reached", text: /^Your ChatGPT allowance is used up for now\. It comes back at \d{2}:\d{2}\.$/, action: null },
  { ai: "plan_not_eligible", text: "That ChatGPT account's plan doesn't include this. Plus or Pro is needed.", action: "Choose another" },
  { ai: "provider_unavailable", text: "ChatGPT didn't answer.", action: "Try again" },
  { ai: "not_offered", text: "ChatGPT isn't available in this version yet.", action: "Choose another" },
] as const;

/** The connect failures: the demo outcome, the headline and sentence, the primary (DESIGN-AI.md section 4, "Connect failures"). */
const CONNECT_FAILURES = [
  { name: "closed", connect: "closed", provider: "chatgpt", title: "You stopped before signing in.", body: "Nothing was connected.", primary: "Try again" },
  { name: "plan", connect: "plan_not_eligible", provider: "chatgpt", title: "That account's plan doesn't include this.", body: "ChatGPT Plus or Pro is needed.", primary: "Choose another" },
  { name: "unavailable", connect: "unavailable", provider: "chatgpt", title: "ChatGPT didn't answer.", body: "Nothing was connected. Try again in a little while.", primary: "Try again" },
  { name: "timeout", connect: "timeout", provider: "chatgpt", title: "I stopped waiting.", body: "Nothing was connected.", primary: "Try again" },
  { name: "fetch", connect: "fetch_failed", provider: "claude_plan", title: "I couldn't fetch Claude's helper.", body: "Check your internet connection and try again.", primary: "Try again" },
] as const;

/** Today at 18:00 local time, the `until` of a limit_reached shot; the card prints it as "It comes back at 18:00." */
function limitUntil(): string {
  const date = new Date();
  date.setHours(18, 0, 0, 0);
  return date.toISOString();
}

/** The AI-layer shots (DESIGN-AI.md section 11): the Connect screen, the Explain disclosure, the end-screen row, Settings, Ask and the Overview card. */
export async function walkAi(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  // Base G: a dev-machine check-up with the Welcome skipped and every timer collapsed; the provider is seeded as not connected.
  const G = "reset=1&onboarded=1&delay=0";
  const CHATGPT = `${G}&provider=chatgpt&ai=not_connected`;
  const CLAUDE = `${G}&provider=claude_plan&ai=not_connected`;
  const EXPERT = `${G}&guided=0&provider=chatgpt`;
  const AI_UNTIL = encodeURIComponent(limitUntil());
  let lastTotal = 0;
  // pace=0 collapses the guided timers; the done tick needs a pace so it stays long enough to capture.
  const goto = async (query: string, options: { pace?: number } = {}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}&pace=${options.pace ?? 0}`);
    lastTotal = 0;
  };
  const totalNeverDrops = async () => {
    const total = await progressTotal(page);
    if (total < lastTotal) throw new Error(`the progress total went down from ${lastTotal} to ${total}`);
    lastTotal = total;
  };
  const radio = (value: "chatgpt" | "claude_plan" | "apple") => page.locator(`.guided-choice input[name='ai-provider'][value='${value}']`);

  /** The first fix step with its disclosure open on the not-connected body. */
  const openExplainNotConnected = async (query: string, options: { pace?: number } = {}) => {
    await goto(query, options);
    await primary(page, "Let's go");
    await guidedTitle(page, "The firewall is off");
    await page.locator(".guided-explain summary").click();
    await page.locator(".guided-explain-connect").waitFor({ timeout: STEP_TIMEOUT });
    await totalNeverDrops();
  };
  /** The Connect screen, reached from the disclosure's "Connect my AI". */
  const openConnect = async (query: string, options: { pace?: number } = {}) => {
    await openExplainNotConnected(query, options);
    await page.locator(".guided-explain-connect").getByRole("button", { name: "Connect my AI" }).click();
    await guidedTitle(page, "Which AI do you use?");
    await page.getByRole("radiogroup", { name: "Which AI do you use?" }).waitFor({ timeout: STEP_TIMEOUT });
  };
  /** A connecting screen: no primary, a live status line, and Cancel as the one link on the browser screen (none on the Claude fetch). */
  const assertConnecting = async ({ cancel = true }: { cancel?: boolean } = {}) => {
    await assertGuidedScreen(page, { primaries: 0 });
    const links = page.locator(".guided .guided-link");
    if (cancel) {
      if ((await links.count()) !== 1 || (await links.first().textContent())?.trim() !== "Cancel") throw new Error("Cancel is the only link while connecting");
    } else if ((await links.count()) !== 0) throw new Error("the fetch screen has no link");
    await page.locator(".guided-connect-status[role='status']").waitFor({ timeout: STEP_TIMEOUT });
  };
  /** The demo recorded the start for `provider` and, as everywhere, never a URL. */
  const assertConnectStarted = async (provider: "chatgpt" | "claude_plan") => {
    const calls = await demoCalls(page);
    if (!calls.some((c) => c.kind === "aiConnectStart" && c.arg === provider)) throw new Error(`no aiConnectStart for ${provider}: ${JSON.stringify(calls)}`);
    await assertNoUrlRecorded(page);
  };
  const primaryLabel = async (): Promise<string> => ((await page.locator(".guided .button-primary").first().textContent()) ?? "").trim();

  await visit({ name: "guided-explain-not-connected" }, async () => {
    await openExplainNotConnected(CHATGPT);
    const body = page.locator(".guided-explain-connect");
    await body.getByText(/^Connect ChatGPT(, Claude or Apple Intelligence| or Claude) and I'll explain each of these\. Nothing to install\.$/).waitFor({ timeout: STEP_TIMEOUT });
    await body.getByRole("button", { name: "Connect my AI" }).waitFor({ timeout: STEP_TIMEOUT });
    await body.getByRole("button", { name: "Not now" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-connect" }, async () => {
    await page.locator(".guided-explain-connect").getByRole("button", { name: "Connect my AI" }).click();
    await guidedTitle(page, "Which AI do you use?");
    await page.getByRole("radiogroup", { name: "Which AI do you use?" }).waitFor({ timeout: STEP_TIMEOUT });
    // The rows are native radios; the demo offers all three, ChatGPT first and selected.
    if ((await page.locator(".guided-choice input[type='radio'][name='ai-provider']").count()) !== 3) throw new Error("the Connect screen lists three radios");
    if (!(await radio("chatgpt").isChecked())) throw new Error("ChatGPT is the default row");
    if ((await primaryLabel()) !== "Connect ChatGPT") throw new Error(`the primary reads "${await primaryLabel()}", expected "Connect ChatGPT"`);
    // No progress line: the screen is not a step.
    if ((await page.locator(".guided-progress").count()) !== 0) throw new Error("the Connect screen shows no progress line");
    await page.locator(".guided .guided-link").filter({ hasText: "Not now" }).waitFor({ timeout: STEP_TIMEOUT });
    // The connect-time disclaimer (DESIGN-ITERATION-5 section 6): one p under the rows, above the primary, no control in it, above the fold.
    const note = page.locator("p.guided-meta.guided-connect-note");
    await note.waitFor({ timeout: STEP_TIMEOUT });
    if (((await note.textContent()) ?? "").trim() !== "No key to paste: it runs on the AI you pick, and I don't check what it writes.") throw new Error("the connect note is not the disclaimer");
    if ((await note.locator("button, a, input").count()) !== 0) throw new Error("the connect note holds a control");
    const placed = await page.evaluate(() => {
      const el = document.querySelector("p.guided-connect-note");
      const rows = document.querySelector(".guided-choice");
      const primary = document.querySelector(".guided .button-primary");
      if (el === null || rows === null || primary === null) return "missing";
      return (rows.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && (el.compareDocumentPosition(primary) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ? "ok" : "misplaced";
    });
    if (placed !== "ok") throw new Error(`the connect note is ${placed}`);
    const size = page.viewportSize();
    if (size !== null && size.height <= MIN_HEIGHT) await assertAboveFold(page.locator(".guided .guided-link").filter({ hasText: "Not now" }), "the Connect screen's Not now link");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-connect-claude-selected" }, async () => {
    await radio("claude_plan").check();
    if ((await primaryLabel()) !== "Connect Claude") throw new Error(`the primary reads "${await primaryLabel()}", expected "Connect Claude"`);
    await radio("apple").check();
    if ((await primaryLabel()) !== "Use this Mac") throw new Error(`the primary reads "${await primaryLabel()}", expected "Use this Mac"`);
    await radio("claude_plan").check();
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-connect-not-offered" }, async () => {
    await openConnect(`${G}&provider=chatgpt&ai=not_offered`);
    if (!(await radio("chatgpt").isDisabled())) throw new Error("the ChatGPT row is disabled when the build cannot offer it");
    const row = page.locator(".guided-choice-row[aria-disabled='true']");
    if ((await row.count()) !== 1) throw new Error("one row is marked aria-disabled");
    await row.getByText("Not available yet").waitFor({ timeout: STEP_TIMEOUT });
    if ((await primaryLabel()) !== "Connect Claude") throw new Error(`the primary reads "${await primaryLabel()}", expected "Connect Claude"`);
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-connect-chatgpt-waiting", volatile: true }, async () => {
    await openConnect(`${CHATGPT}&connect=ok&connect_delay=60000`);
    await primary(page, "Connect ChatGPT");
    await guidedTitle(page, "I've opened ChatGPT in your browser.");
    await page.getByText("Sign in there and say yes when it asks. Then come back here.").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-connect-status").filter({ hasText: "I'll notice when you're done." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertConnecting();
    await assertConnectStarted("chatgpt");
  });
  await visit({ name: "guided-connect-cancelled" }, async () => {
    await link(page, "Cancel");
    await guidedTitle(page, "You stopped before signing in.");
    await page.getByText("Nothing was connected.").waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page);
    const calls = await demoCalls(page);
    if (!calls.some((c) => c.kind === "aiConnectCancel" && c.arg === "chatgpt")) throw new Error(`no aiConnectCancel recorded: ${JSON.stringify(calls)}`);
  });
  await visit({ name: "guided-connect-claude-fetching", volatile: true }, async () => {
    await openConnect(`${CLAUDE}&claude_fetch=1&connect_delay=60000`);
    await radio("claude_plan").check();
    await primary(page, "Connect Claude");
    await guidedTitle(page, "Getting Claude ready.");
    await page.getByText("I'm fetching Claude's own helper from Anthropic. This happens once.").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-connect-status").filter({ hasText: "About a minute." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertConnecting({ cancel: false });
    await assertConnectStarted("claude_plan");
  });
  await visit({ name: "guided-connect-claude-waiting", volatile: true }, async () => {
    await openConnect(`${CLAUDE}&connect=ok&connect_delay=60000`);
    await radio("claude_plan").check();
    await primary(page, "Connect Claude");
    await guidedTitle(page, "I've opened Claude in your browser.");
    await assertConnecting();
  });
  // The tick shows for paced(1400) ms; pace=2 keeps it 2800 ms so the capture lands on it.
  await visit({ name: "guided-connect-done", volatile: true }, async () => {
    await openConnect(`${CHATGPT}&connect=ok&connect_delay=0`, { pace: 2 });
    await primary(page, "Connect ChatGPT");
    await guidedTitle(page, "Done. ChatGPT is connected.");
    await page.locator(".guided-step[data-guided-done='true']").waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page, { primaries: 0 });
    if ((await page.locator(".guided .guided-link").count()) !== 0) throw new Error("the done screen has no link");
    await assertConnectStarted("chatgpt");
  });
  await visit({ name: "guided-explain-after-connect" }, async () => {
    // Back on the step: the disclosure that asked to connect is open and the explanation streams, then stands with no badge.
    await guidedTitle(page, "The firewall is off");
    await page.locator(".guided-explain[open] .guided-explain-body").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-explain-body [role='status']").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
    await page.locator(".guided-explain-body .model-text").filter({ hasText: /\S/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-explain-badge").count()) !== 0) throw new Error("the explanation carries a badge");
    await assertModelMark(page);
    await assertGuidedScreen(page);
    await totalNeverDrops();
  });
  for (const failure of CONNECT_FAILURES) {
    await visit({ name: `guided-connect-failed-${failure.name}` }, async () => {
      const seeded = failure.provider === "claude_plan" ? `${CLAUDE}&claude_fetch=1` : CHATGPT;
      await openConnect(`${seeded}&connect=${failure.connect}&connect_delay=0`);
      await radio(failure.provider).check();
      await primary(page, failure.provider === "claude_plan" ? "Connect Claude" : "Connect ChatGPT");
      await guidedTitle(page, failure.title);
      await page.locator(".guided-step").getByText(failure.body, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
      if ((await primaryLabel()) !== failure.primary) throw new Error(`the primary reads "${await primaryLabel()}", expected "${failure.primary}"`);
      await page.locator(".guided .guided-link").filter({ hasText: "Not now" }).waitFor({ timeout: STEP_TIMEOUT });
      await assertGuidedScreen(page);
      await assertConnectStarted(failure.provider);
    });
  }
  await visit({ name: "guided-connect-choose-another" }, async () => {
    // "Choose another" returns to the rows with the failed one still selectable.
    await openConnect(`${CHATGPT}&connect=plan_not_eligible&connect_delay=0`);
    await primary(page, "Connect ChatGPT");
    await guidedTitle(page, "That account's plan doesn't include this.");
    await primary(page, "Choose another");
    await guidedTitle(page, "Which AI do you use?");
    if (await radio("chatgpt").isDisabled()) throw new Error("the failed row stays selectable");
    if (!(await radio("chatgpt").isChecked())) throw new Error("the failed row is still selected");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-connect-not-now" }, async () => {
    // "Not now" goes back to the step with the disclosure closed and writes aiAskedAt.
    await link(page, "Not now");
    await guidedTitle(page, "The firewall is off");
    if ((await page.locator(".guided-explain[open]").count()) !== 0) throw new Error("the disclosure is closed after Not now");
    const memory = await page.evaluate(() => localStorage.getItem("talos.guided"));
    if (!/"aiAskedAt":"\d{4}-/.test(memory ?? "")) throw new Error(`aiAskedAt was not written: ${memory}`);
    await assertGuidedScreen(page);
    await totalNeverDrops();
  });

  const walkToPartialEnd = async (query: string) => {
    await goto(query);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "Your disk is not locked");
    await link(page, "Do this later");
    await link(page, "Do this later");
    await link(page, "Not now");
    await link(page, "Not now");
    await guidedTitle(page, "Your Mac is safer than it was.");
  };
  await visit({ name: "guided-end-connect-row" }, async () => {
    await walkToPartialEnd(`${CHATGPT}&fix=ok&fix_delay=0`);
    const row = page.locator(".guided-end-row-connect");
    await row.waitFor({ timeout: STEP_TIMEOUT });
    if ((await row.count()) !== 1) throw new Error("one connect row on the end screen");
    if ((await row.getAttribute("aria-label")) !== "Get things explained. Connect the AI you already use") throw new Error(`the row's aria-label is ${await row.getAttribute("aria-label")}`);
    const text = (await row.textContent()) ?? "";
    if (/[·›]/.test(text)) throw new Error(`the row carries a literal separator: ${text}`);
    if (!text.includes("Get things explained") || !text.includes("Connect the AI you already use")) throw new Error(`the row text is "${text}"`);
    const box = await row.boundingBox();
    if (box === null || box.height < 44) throw new Error(`the connect row is ${box?.height} px tall, under 44`);
    if ((await page.locator(".guided-next-card .guided-end-row-connect").count()) !== 0) throw new Error("the connect row is never the next card");
    await assertEndScreen(page, { label: "Show me where", cue: "critical" });
  });
  await visit({ name: "guided-connect-from-end" }, async () => {
    await page.locator(".guided-end-row-connect").click();
    await guidedTitle(page, "Which AI do you use?");
    await assertGuidedScreen(page);
  });
  await visit({ name: "guided-end-after-not-now" }, async () => {
    // Not now returns to the end screen; the row is gone for 14 days.
    await link(page, "Not now");
    await guidedTitle(page, "Your Mac is safer than it was.");
    await page.locator(".guided-next-card").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-end-row-connect").count()) !== 0) throw new Error("the row is gone after Not now");
    await assertEndScreen(page, { label: "Show me where", cue: "critical" });
  });
  await visit({ name: "guided-end-connect-row-asked" }, async () => {
    const memory = encodeURIComponent(JSON.stringify({ version: 1, aiAskedAt: new Date().toISOString() }));
    await walkToPartialEnd(`${CHATGPT}&fix=ok&fix_delay=0&memory=${memory}`);
    await page.locator(".guided-next-card").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-end-row-connect").count()) !== 0) throw new Error("the connect row is skipped for 14 days after Not now");
    await assertEndScreen(page, { label: "Show me where", cue: "critical" });
  });
  await visit({ name: "guided-paywall-yearly" }, async () => {
    await goto(CHATGPT);
    await primary(page, "Let's go");
    for (let i = 0; i < 3; i += 1) await link(page, "Do this later");
    await link(page, "Not now");
    await guidedTitle(page, "There are 5 more things to fix.");
    await page.getByText(PAYWALL_BODY, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await primaryLabel()) !== "Buy the full version, €24 a year") throw new Error(`the buy button reads "${await primaryLabel()}"`);
    if ((await page.getByText("One payment, yours to keep.").count()) !== 0) throw new Error("the one-payment sentence is gone under the yearly price");
    await assertGuidedScreen(page);
  });
  // The paywall with the AI connected: the sentence names the watch, not the AI; one primary, one link.
  await visit({ name: "paywall-with-watch" }, async () => {
    await goto(`${CHATGPT.replace("ai=not_connected", "ai=available")}`);
    await primary(page, "Let's go");
    for (let i = 0; i < 3; i += 1) await link(page, "Do this later");
    await link(page, "Not now");
    await guidedTitle(page, "There are 5 more things to fix.");
    await page.getByText(PAYWALL_BODY, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    const body = (await page.locator(".guided-body").textContent()) ?? "";
    if (/\bAI\b|ChatGPT|Claude|explain/i.test(body)) throw new Error(`the paywall body mentions the AI: ${body}`);
    if ((await page.locator(".button-primary").count()) !== 1 || (await primaryLabel()) !== "Buy the full version, €24 a year") throw new Error("one primary, the buy button");
    const links = page.locator(".guided-link");
    if ((await links.count()) !== 1 || (await links.first().textContent())?.trim() !== "Not now") throw new Error("one link, Not now");
    await assertGuidedScreen(page);
  });

  // Expert shell: Settings, Ask and the Overview card, ChatGPT seeded in each state.
  for (const row of SETTINGS_AI_STATES) {
    await visit({ name: `settings-your-ai-${row.name}` }, async () => {
      await goto(`${EXPERT}&ai=${row.ai}${row.ai === "limit_reached" ? `&ai_until=${AI_UNTIL}` : ""}`);
      await nav(page, "Settings");
      await heading(page, "Settings");
      await heading(page, "Your AI", 2);
      const section = page.locator("section[aria-labelledby='ai-heading']");
      await section.locator(".your-ai-name").filter({ hasText: "ChatGPT" }).waitFor({ timeout: STEP_TIMEOUT });
      await section.locator(".your-ai-pill").filter({ hasText: row.pill }).waitFor({ timeout: STEP_TIMEOUT });
      await section.getByRole("button", { name: "Change" }).waitFor({ timeout: STEP_TIMEOUT });
      const disconnect = await section.getByRole("button", { name: "Disconnect" }).count();
      if (disconnect !== (row.disconnect ? 1 : 0)) throw new Error(`Disconnect ${row.disconnect ? "missing" : "shown"} for ${row.ai}`);
      await section.getByRole("switch", { name: "Explain things with my AI" }).waitFor({ timeout: STEP_TIMEOUT });
      await section.getByText("Your AI gets a short summary of the results and how you use your Mac. Never file names, passwords or your Mac's name.").waitFor({ timeout: STEP_TIMEOUT });
      // No password or key field outside Developer mode.
      if ((await page.locator("input[type='password']").count()) !== 0) throw new Error("a password field is drawn outside Developer mode");
    });
  }
  await visit({ name: "settings-your-ai-disconnected" }, async () => {
    await goto(`${EXPERT}&ai=available`);
    await nav(page, "Settings");
    await heading(page, "Your AI", 2);
    const section = page.locator("section[aria-labelledby='ai-heading']");
    await section.getByRole("button", { name: "Disconnect" }).click();
    await section.locator(".your-ai-pill").filter({ hasText: "Not connected" }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await section.getByRole("button", { name: "Disconnect" }).count()) !== 0) throw new Error("Disconnect is gone once nothing is connected");
    const calls = await demoCalls(page);
    if (!calls.some((c) => c.kind === "aiDisconnect" && c.arg === "chatgpt")) throw new Error(`no aiDisconnect recorded: ${JSON.stringify(calls)}`);
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "connect-from-settings" }, async () => {
    // Change opens the Connect screen in the guided shell; Not now returns to Settings.
    await page.locator("section[aria-labelledby='ai-heading']").getByRole("button", { name: "Change" }).click();
    await guidedTitle(page, "Which AI do you use?");
    await assertGuidedScreen(page);
    await link(page, "Not now");
    await heading(page, "Settings");
    await page.locator("section[aria-labelledby='ai-heading']").getByRole("button", { name: "Change" }).click();
    await guidedTitle(page, "Which AI do you use?");
  });
  await visit({ name: "chat-expert-not-connected" }, async () => {
    // ChatGPT chosen but not connected: the sidebar row is there and opens Connect; the Check-up row stays lit under it, and no chat opens.
    await goto(`${EXPERT}&ai=not_connected`);
    await runCheckUp(page);
    await nav(page, "Chat");
    await guidedTitle(page, "Which AI do you use?");
    await page.locator("aside.sidebar").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator("aside.sidebar button.nav-row[aria-current='page']").filter({ hasText: /^Check-up$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat").count()) !== 0) throw new Error("the chat opened without a connected AI");
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "chat-expert-connected" }, async () => {
    await goto(`${EXPERT}&ai=available&licensed=1`);
    await runCheckUp(page);
    await nav(page, "Chat");
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat-headline").filter({ hasText: /I found \d+ things to fix\./ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the opening draws a model block with no brief on disk");
    await page.locator(".chat-composer").waitFor({ timeout: STEP_TIMEOUT });
    await assertNoUrlRecorded(page);
  });
  for (const row of OVERVIEW_AI_STATES) {
    await visit({ name: `overview-ai-${row.ai.replace(/_/g, "-")}` }, async () => {
      await goto(`${EXPERT}&ai=${row.ai}${row.ai === "limit_reached" ? `&ai_until=${AI_UNTIL}` : ""}`);
      await runCheckUp(page);
      const card = page.locator(`.ai-card[data-ai-state="${row.ai}"]`);
      await card.waitFor({ timeout: STEP_TIMEOUT });
      await card.locator(".ai-card-head p").filter({ hasText: row.text }).waitFor({ timeout: STEP_TIMEOUT });
      const buttons = card.locator(".ai-card-head button");
      if (row.action === null) {
        if ((await buttons.count()) !== 0) throw new Error(`the ${row.ai} card has no action`);
      } else {
        if ((await buttons.count()) !== 1) throw new Error(`the ${row.ai} card has one action`);
        await buttons.filter({ hasText: row.action }).waitFor({ timeout: STEP_TIMEOUT });
      }
      if (row.ai === "limit_reached") await card.locator(".ai-card-until").waitFor({ timeout: STEP_TIMEOUT });
      if (row.ai === "not_connected") {
        // Connect my AI opens the Connect screen and returns to the Overview.
        await buttons.first().click();
        await guidedTitle(page, "Which AI do you use?");
        await link(page, "Not now");
        await heading(page, "Overview");
        await card.waitFor({ timeout: STEP_TIMEOUT });
        await settleScore(page);
      }
    });
  }
  await visit({ name: "overview-ai-connected" }, async () => {
    await goto(`${EXPERT}&ai=available&licensed=1`);
    await runCheckUp(page);
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='ready']").waitFor({ timeout: STEP_TIMEOUT });
    await assertModelMark(page);
    await assertNoUrlRecorded(page);
  });
  // The same card without a licence: the order is free once the AI is connected.
  await visit({ name: "overview-ai-free" }, async () => {
    await goto(`${EXPERT}&ai=available`);
    await runCheckUp(page);
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 0) throw new Error("the Overview card draws a licence field");
    await page.locator(".ai-card[data-ai-state='available_idle']").waitFor({ timeout: STEP_TIMEOUT });
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='ready']").waitFor({ timeout: STEP_TIMEOUT });
    await assertModelMark(page);
    await assertNoUrlRecorded(page);
  });
}

/** The watch window is 320 px wide and at most 420 px tall (DESIGN-WATCH-WINDOW.md section 2, "Heights"). */
export const WATCH_WINDOW_SIZE = { width: 320, height: 420 } as const;

/**
 * The sixteen window shots (DESIGN-WATCH-WINDOW.md section 7, DESIGN-THREATS-V2.md section 9, DESIGN-AGENT.md section 4): the demo query, the height the
 * sum rule gives the state (src/watch/height.ts, pinned to the shared fixture), the status word and the one primary or none.
 */
const WATCH_WINDOW_SHOTS = [
  { name: "watch-window-calm", query: "watch=calm&watchAi=chatgpt&watchReason=0", height: 280, status: "Nothing changed", primary: null },
  { name: "watch-window-closer-hour", query: "watch=calm&watchAi=chatgpt&watchReason=0&closeWatch=60", height: 280, status: "Nothing changed", primary: null },
  { name: "watch-window-calm-reason", query: "watch=calm&watchAi=chatgpt", height: 332, status: "Nothing changed", primary: null },
  { name: "watch-window-calm-apple", query: "watch=calm&watchAi=apple", height: 280, status: "Nothing changed", primary: null },
  { name: "watch-window-calm-no-ai", query: "watch=calm&watchAi=off", height: 228, status: "Nothing changed", primary: null },
  { name: "watch-window-calm-not-connected", query: "watch=not-connected", height: 288, status: "Nothing changed", primary: null },
  { name: "watch-window-calm-unreadable", query: "watch=unreadable&watchAi=chatgpt", height: 400, status: "Nothing changed", primary: null },
  { name: "watch-window-calm-no-report", query: "watch=no-report&watchAi=chatgpt&watchReason=0", height: 252, status: "Nothing changed", primary: null },
  { name: "watch-window-look", query: "watch=look&watchAi=chatgpt&watchReason=0", height: 316, status: "One thing to look at", primary: "Show me" },
  { name: "watch-window-look-reason", query: "watch=look&watchAi=chatgpt", height: 396, status: "One thing to look at", primary: "Show me" },
  { name: "watch-window-look-empty", query: "watch=look-empty&watchAi=chatgpt", height: 324, status: "Something to look at", primary: "Show me" },
  { name: "watch-window-look-app", query: "watch=look&fishy=app&watchAi=chatgpt&watchReason=0", height: 316, status: "One thing to look at", primary: "Show me" },
  { name: "watch-window-act", query: "watch=act&watchAi=chatgpt&watchReason=0", height: 324, status: "Act now", primary: "See what to do" },
  { name: "watch-window-act-reason", query: "watch=act&watchAi=chatgpt", height: 404, status: "Act now", primary: "See what to do" },
  { name: "watch-window-first-run", query: "watch=first-run", height: 170, status: null, primary: null },
  { name: "watch-window-paused", query: "watch=paused", height: 152, status: "Paused until", primary: null },
] as const;

/** The shots whose query leaves the judge's line on (contract J: the -reason shots, and the unreadable and look-empty states, whose heights carry the 72 px row); every other shot draws none. */
const WATCH_REASON_SHOTS: readonly string[] = ["watch-window-calm-reason", "watch-window-calm-unreadable", "watch-window-look-reason", "watch-window-look-empty", "watch-window-act-reason"];
/** The calm shots with an AI: the ask field is present on these and on no other shot. */
const WATCH_FIELD_SHOTS: readonly string[] = ["watch-window-calm", "watch-window-closer-hour", "watch-window-calm-reason", "watch-window-calm-apple", "watch-window-calm-unreadable", "watch-window-calm-no-report"];

/** Screen 1's headline per kind (DESIGN-WATCH.md section 6). */
const FISHY_HEADLINES = {
  persistence: "A new program started running on its own",
  listener: "A new program is waiting for calls from the network",
  guard: "A built-in safety guard was switched off",
  remote: "Remote access to your Mac was turned on",
  admin: "A new admin account was added",
  dns: "The way your Mac finds websites changed",
  backup: "Your backups were switched off",
  app: "A new app skipped the usual safety checks",
  shell: "A hidden file that runs at start-up changed",
  exposure: "Your Mac is sharing more than before",
} as const;

/** The why line under the app headline (DESIGN-THREATS-V2.md section 4b). */
const APP_WHY = "Apps that skip the checks are how bad software gets in.";
/** The "What I watch" strings the coverage shots read (DESIGN-THREATS-V2.md section 4a). */
const COVERAGE_TITLE = "What I watch";
const COVERAGE_GROUPS = ["Firewalls", "Secure settings", "Who can get in", "Malware protection", "Updates, backups and health"];
const COVERAGE_CANNOT = "What I can't see";
const COVERAGE_INTRO_OFF = "The watch is off. I look at these when you open me.";
const COVERAGE_INTRO_UNLICENSED = "I look at these each time you open me.";
const COVERAGE_TURN_ON = "Turn the watch on";

const NOT_ANTIVIRUS = "I'm not antivirus. I read your Mac's settings and the list of programs that start on their own, then tell you when something changed. I never read your files. macOS's own virus checks do that part.";
const EVIDENCE = "I have not deleted anything. The file is still there for an expert to look at.";
const NOTICED_SOURCE = "SANS calls this identification, the step after preparation.";
const ADMIN_PASSWORD_LINE = "Your Mac will ask for your password.";

/** Layout facts the walk reports without stopping; snap and axe print them, and the QA report lists them. */
export const WARNINGS: string[] = [];

function warn(message: string): void {
  WARNINGS.push(message);
  console.error(`[qa] warning: ${message}`);
}

/** The recorded calls of one kind. */
async function callsOf(page: Page, kind: string): Promise<DemoCall[]> {
  return (await demoCalls(page)).filter((c) => c.kind === kind);
}

/** The demo recorded `kind`, with `arg` when given. */
async function assertRecorded(page: Page, kind: string, arg?: string | boolean | number): Promise<void> {
  const calls = await demoCalls(page);
  if (!calls.some((c) => c.kind === kind && (arg === undefined || c.arg === arg))) throw new Error(`no ${kind}${arg === undefined ? "" : ` with ${String(arg)}`} recorded: ${JSON.stringify(calls)}`);
}

/** The demo never recorded `kind`: the permission alert is asked for only after a button press. */
async function assertNotRecorded(page: Page, kind: string): Promise<void> {
  if ((await callsOf(page, kind)).length !== 0) throw new Error(`${kind} was recorded: ${JSON.stringify(await demoCalls(page))}`);
}

/** The watch memory in localStorage, parsed; null when nothing was written. */
async function watchMemory(page: Page): Promise<Record<string, unknown> | null> {
  const raw = await page.evaluate(() => localStorage.getItem("talos.watch"));
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

/**
 * Every fishy screen: one primary with the given label, the one link or none, no progress line,
 * the given number of source lines, Details closed unless asked, and never a password field.
 */
async function assertFishyScreen(page: Page, want: { primary: string; link: string | null; sources: number; detailsOpen?: boolean; fold?: boolean }): Promise<void> {
  // The 600 px fold rule is checked here as a collected warning, so the whole walk still runs and snap exits 2 at the end.
  // Screen 5 is a list whose "Done" closes it, like the end screen's "Check again", so it passes fold: false.
  await assertGuidedScreen(page, { primaries: 1, fold: false });
  const size = page.viewportSize();
  if (want.fold !== false && size !== null && size.height <= MIN_HEIGHT) {
    const where = `${want.detailsOpen === true ? "with Details open " : ""}at ${size.width}x${size.height}`;
    const primaryBox = await page.locator(".guided .button-primary").first().boundingBox();
    if (primaryBox !== null && primaryBox.y + primaryBox.height > MIN_HEIGHT) warn(`${where}, the primary "${want.primary}" ends ${Math.round(primaryBox.y + primaryBox.height - MIN_HEIGHT)} px under the fold`);
    if (want.link !== null) {
      const box = await page.locator(".guided .guided-link").first().boundingBox();
      if (box !== null && box.y + box.height > MIN_HEIGHT) warn(`${where}, the link "${want.link}" ends ${Math.round(box.y + box.height - MIN_HEIGHT)} px under the fold`);
    }
  }
  const primary = (await page.locator(".guided .button-primary").first().textContent())?.trim();
  if (primary !== want.primary) throw new Error(`the primary reads "${primary}", expected "${want.primary}"`);
  const links = page.locator(".guided .guided-link");
  const linkCount = await links.count();
  if (want.link === null) {
    if (linkCount !== 0) throw new Error(`expected no link, found ${linkCount}`);
  } else {
    const label = (await links.first().textContent())?.trim();
    if (linkCount !== 1 || label !== want.link) throw new Error(`the link reads "${label}" (${linkCount} links), expected "${want.link}"`);
  }
  if ((await page.locator(".guided-progress").count()) !== 0) throw new Error("a fishy screen shows no progress line");
  const sources = await page.locator(".guided .guided-source").count();
  if (sources !== want.sources) throw new Error(`expected ${want.sources} source line(s), found ${sources}`);
  const open = await page.locator(".guided .fishy-details[open]").count();
  if (open !== (want.detailsOpen === true ? 1 : 0)) throw new Error(`expected Details ${want.detailsOpen === true ? "open" : "closed"}, found ${open} open`);
  if ((await page.locator("input[type='password']").count()) !== 0) throw new Error("a fishy screen never draws a password field");
}

/** The source rows of an open Details: the phase line and the source button that opens the URL from Rust by action id. */
async function assertDetailsSource(page: Page, step: RegExp): Promise<void> {
  const details = page.locator(".guided .fishy-details[open]").first();
  await details.locator(".fishy-phase").waitFor({ timeout: STEP_TIMEOUT });
  const button = details.locator("button.fishy-source-button");
  await button.waitFor({ timeout: STEP_TIMEOUT });
  const text = (await button.textContent()) ?? "";
  if (!step.test(text)) throw new Error(`the source button reads "${text}", expected ${step}`);
  if ((await details.locator("a").count()) !== 0) throw new Error("Details carries no inline link; the URL opens from Rust");
}

/** The watch window and the "something seems fishy" flow (DESIGN-WATCH.md section 9). */
export async function walkWatch(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  // Base G: a hardened check-up, which lands on the end screen at once; the watch's act-now card sits there.
  // The watch is part of the full version, so G carries the demo licence; G_FREE is the same Mac without it.
  const G_FREE = "reset=1&fixture=hardened&onboarded=1&delay=0";
  const G = `${G_FREE}&licensed=1`;
  const goto = async (query: string) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}&pace=0`);
  };
  const actNowCard = () => page.locator(".guided-next-card.guided-next-watch");
  /** The end screen with the act-now card (its title is the watch's "Act now"), then its one primary into the flow. */
  const openFishy = async (query: string) => {
    await goto(`${G}&${query}`);
    await guidedTitle(page, "Act now");
    await actNowCard().locator(".button-primary").click();
  };
  /** The main expert list's rows; the Lockdown row under "More experts suggest" is a second list. */
  const expertRows = () => page.locator(".guided-fishy-experts .guided-end-list").first().locator(":scope > li > button.guided-end-row");
  /** Runs the screen's catalogue row and waits for the next screen; the demo records the preview and the apply. */
  const runPrimary = async (label: string, actionId: string, nextTitle: string | RegExp) => {
    await primary(page, label);
    await guidedTitle(page, nextTitle);
    await assertRecorded(page, "watch_action_preview", actionId);
    await assertRecorded(page, "watch_action_apply", actionId);
    await assertNoUrlRecorded(page);
  };

  // The 320 px window, one shot per state, at the height the sum rule gives that state.
  for (const row of WATCH_WINDOW_SHOTS) {
    const size = { width: WATCH_WINDOW_SIZE.width, height: row.height };
    const calmShot = row.name.startsWith("watch-window-calm") || row.name === "watch-window-closer-hour";
    await visit({ name: row.name, size }, async () => {
      await page.setViewportSize(size);
      await page.goto(`${baseUrl}/watch.html?${row.query}&pace=0`);
      const main = page.locator("main.watch:not([aria-busy])");
      await main.waitFor({ timeout: STEP_TIMEOUT });
      await assertNotRecorded(page, "watch_request_notify_permission");
      const box = await main.boundingBox();
      if (box === null || Math.round(box.width) !== WATCH_WINDOW_SIZE.width) throw new Error(`the window is ${box?.width} px wide, expected ${WATCH_WINDOW_SIZE.width}`);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      if (scrollWidth > WATCH_WINDOW_SIZE.width) throw new Error(`the window overflows sideways: ${scrollWidth} px`);
      // Rust sizes the window by the same sum rule (tray.rs window_height), so content taller than that height is clipped; the shot shows it as the window does.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      if (height > size.height) warn(`the ${row.name} content is ${height} px tall, over the ${size.height} px window; the bottom ${height - size.height} px is clipped`);
      // One primary or none, no hover title anywhere, never the evidence sentence, and a badge on every model line.
      const primaries = page.locator(".watch .button-primary");
      if ((await primaries.count()) > 1) throw new Error(`${row.name} shows ${await primaries.count()} primary buttons`);
      if ((await primaries.count()) !== (row.primary === null ? 0 : 1)) throw new Error(`${row.name} shows ${await primaries.count()} primary button(s)`);
      if (row.primary !== null) await primaries.filter({ hasText: row.primary }).waitFor({ timeout: STEP_TIMEOUT });
      if ((await page.locator("main.watch [title]").count()) !== 0) throw new Error(`${row.name} carries a hover title`);
      if ((await page.locator(".watch-item-evidence").count()) !== 0) throw new Error(`${row.name} draws the evidence sentence`);
      const modelLines = page.locator(".watch .guided-model-line");
      const modelCount = await modelLines.count();
      for (let i = 0; i < modelCount; i += 1) {
        const badge = modelLines.nth(i).locator(".guided-model-badge");
        if ((await badge.count()) !== 1 || !(await badge.isVisible())) throw new Error(`${row.name}: a model line has no visible badge`);
        if (!/not verified$/.test(((await badge.textContent()) ?? "").trim())) throw new Error(`${row.name}: the badge reads "${await badge.textContent()}"`);
      }
      const wantReason = WATCH_REASON_SHOTS.includes(row.name);
      if ((modelCount !== 0) !== wantReason) throw new Error(`${row.name} draws ${modelCount} model line(s), expected ${wantReason ? 1 : 0}`);
      // The status word and the meta line.
      if (row.status === null) {
        if ((await page.locator(".watch-status").count()) !== 0) throw new Error("the first-run window has no status line");
        await page.locator(".watch-first-run-text").filter({ hasText: "I'll check your settings on a timer and tell you when something changed." }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator(".watch-first-run .watch-link").filter({ hasText: "Start me when you log in" }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.locator(".watch-meta").count()) !== 0) throw new Error("the first-run window has no checked line before the first tick");
      } else {
        await page.locator(".watch-status[role='status']").filter({ hasText: row.status }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.locator(".watch-status .watch-status-icon").count()) !== 1) throw new Error("the status line carries its icon");
        await page.locator(".watch-meta-checked").filter({ hasText: /^Checked (just now|\d+ minutes ago|\d+ hours ago)$/ }).waitFor({ timeout: STEP_TIMEOUT });
      }
      // The two footer links.
      const footer = page.locator(".watch-footer .watch-link");
      if ((await footer.count()) !== 2) throw new Error("the footer holds two links");
      await footer.filter({ hasText: "Open Talos Labs" }).waitFor({ timeout: STEP_TIMEOUT });
      await footer.filter({ hasText: "Check now" }).waitFor({ timeout: STEP_TIMEOUT });
      // The ask field: calm with an AI only. The Connect line: not-connected only.
      const field = page.locator(".watch-ask-input");
      if ((await field.count()) !== (WATCH_FIELD_SHOTS.includes(row.name) ? 1 : 0)) throw new Error(`${row.name} shows ${await field.count()} ask field(s)`);
      const connect = page.locator(".watch-connect");
      if ((await connect.count()) !== (row.name === "watch-window-calm-not-connected" ? 1 : 0)) throw new Error(`${row.name} shows ${await connect.count()} Connect line(s)`);
      if (calmShot) {
        if ((await page.locator(".watch-item").count()) !== 0) throw new Error(`${row.name} lists no item`);
        await page.locator(".watch-meta-next").filter({ hasText: /^(Next check (in \d+ minutes|in about an hour|in \d+ hours|soon)|Checking every 15 minutes until)/ }).waitFor({ timeout: STEP_TIMEOUT });
        const upNext = page.locator(".watch-up-next");
        if (row.name === "watch-window-calm-no-report") {
          await page.locator(".watch-checkup-score").filter({ hasText: "Waiting for your first check-up." }).waitFor({ timeout: STEP_TIMEOUT });
          if ((await upNext.count()) !== 0) throw new Error("no Up next without a report");
        } else {
          await page.locator(".watch-checkup-score").filter({ hasText: "Last check-up: 72, Fair." }).waitFor({ timeout: STEP_TIMEOUT });
        }
        if (row.name === "watch-window-calm-reason") {
          await upNext.filter({ hasText: "Up next: Your disk is not locked" }).waitFor({ timeout: STEP_TIMEOUT });
          if ((await upNext.locator("span[aria-hidden='true']").count()) !== 1) throw new Error("the Up next chevron is aria-hidden");
        }
        if (row.name === "watch-window-calm-apple") {
          await page.locator(".watch-calm-line").filter({ hasText: "No change in 3 days." }).waitFor({ timeout: STEP_TIMEOUT });
        }
        if (row.name === "watch-window-calm-unreadable") {
          const line = page.locator(".watch-unreadable");
          await line.waitFor({ timeout: STEP_TIMEOUT });
          const text = (await line.textContent()) ?? "";
          if (!/Not available in this build/.test(text) || !/network services/.test(text)) throw new Error(`the unreadable row names the areas and the reason: "${text}"`);
          if ((await page.locator(".watch-meta-unavailable").count()) !== 0) throw new Error("calm carries the unreadable row, not the count");
        } else if ((await page.locator(".watch-unreadable").count()) !== 0) throw new Error(`${row.name} reads nothing as unavailable`);
        if (row.name === "watch-window-calm-not-connected") {
          await connect.filter({ hasText: "Connect your AI to ask me things from here." }).waitFor({ timeout: STEP_TIMEOUT });
          await connect.locator("button.watch-link").filter({ hasText: "Connect my AI" }).waitFor({ timeout: STEP_TIMEOUT });
        }
        // A closer watch (DESIGN-AGENT.md): the meta line reads the 15-minute line with the hour's end, in place of "Next check"; nothing else moves.
        const nextLine = page.locator(".watch-meta-next");
        if (row.name === "watch-window-closer-hour") {
          await nextLine.filter({ hasText: /^Checking every 15 minutes until \d\d:\d\d$/ }).waitFor({ timeout: STEP_TIMEOUT });
          if ((await page.locator(".watch-calm-line").filter({ hasText: /^No change in 3 days\.$/ }).count()) !== 1) throw new Error("the closer watch keeps the calm line");
        } else if ((await nextLine.filter({ hasText: /^Checking every 15 minutes/ }).count()) !== 0) throw new Error(`${row.name} reads the closer line without a closer watch`);
      }
      if (row.name === "watch-window-calm") {
        // Enter in the field opens the main window on the chat with the draft; the demo records the screen, never the text.
        await field.fill("What changed?");
        await field.press("Enter");
        await assertRecorded(page, "watch_open_main", "chat");
        if ((await field.inputValue()) !== "") throw new Error("the field is cleared after Enter");
        if (JSON.stringify(await demoCalls(page)).includes("What changed")) throw new Error("the question was recorded");
      }
      // Per state.
      if (row.name.startsWith("watch-window-act")) {
        await page.locator(".watch-status-act").waitFor({ timeout: STEP_TIMEOUT });
        await page.locator(".watch-item-headline").filter({ hasText: FISHY_HEADLINES.persistence }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator(".watch-item-source").filter({ hasText: "Experts would cut it off first. CISA's ransomware checklist, step 1." }).waitFor({ timeout: STEP_TIMEOUT });
        await assertRecorded(page, "watch:notified", "sig.persistence_new");
        if ((await page.locator(".watch-ask-why").count()) !== 0) throw new Error("act now has no ask link");
      } else {
        await assertNotRecorded(page, "watch:notified");
        if ((await page.locator(".watch-item-source").count()) !== 0) throw new Error("only act now carries the source line");
      }
      if (row.name === "watch-window-act-reason") {
        // The reason line sits under the primary, outside the item.
        if ((await page.locator(".watch-item .guided-model-line").count()) !== 0) throw new Error("the act-now reason line sits under the primary, not in the item");
        const primaryBox = await primaries.first().boundingBox();
        const reasonBox = await modelLines.first().boundingBox();
        if (primaryBox === null || reasonBox === null || reasonBox.y < primaryBox.y + primaryBox.height) throw new Error("the act-now reason line is above the primary");
      }
      if (row.name === "watch-window-look" || row.name === "watch-window-look-reason") {
        await page.locator(".watch-item-headline").filter({ hasText: FISHY_HEADLINES.persistence }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator(".watch-item-why").filter({ hasText: "Bad software often starts this way." }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator("button.watch-ask-why").filter({ hasText: "Ask why this matters" }).waitFor({ timeout: STEP_TIMEOUT });
      }
      if (row.name === "watch-window-look-app") {
        // The app kind's headline and why line, taken by kind as every other kind's are; the ask link reads the headline.
        await page.locator(".watch-item-headline").filter({ hasText: FISHY_HEADLINES.app }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator(".watch-item-why").filter({ hasText: APP_WHY }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator("button.watch-ask-why").filter({ hasText: "Ask why this matters" }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.locator(".watch-item-more").count()) !== 0) throw new Error("look keeps the kind's own signal alone, so there is no more line");
      }
      if (row.name === "watch-window-look-reason") {
        if ((await page.locator(".watch-item .guided-model-line").count()) !== 1) throw new Error("the look reason line sits inside the item, under the why");
        await page.locator("button.watch-ask-why").click();
        await assertRecorded(page, "watch_open_main", "chat");
        if (JSON.stringify(await demoCalls(page)).includes("Why does")) throw new Error("the question was recorded");
      }
      if (row.name === "watch-window-look") {
        // "Check now" runs a demo tick: the spinner line, then "Checked just now".
        await footer.filter({ hasText: "Check now" }).click();
        await page.locator(".watch-meta-checking").filter({ hasText: "Checking now" }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator(".watch-meta-checking").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
        await page.locator(".watch-meta-checked").filter({ hasText: "Checked just now" }).waitFor({ timeout: STEP_TIMEOUT });
        await assertRecorded(page, "watch_check_now");
      }
      if (row.name === "watch-window-look-empty") {
        if ((await page.locator(".watch-item").count()) !== 0) throw new Error("look-empty lists no item");
        await page.locator(".watch-look-empty").filter({ hasText: "At your last check-up, 1 new thing to fix." }).waitFor({ timeout: STEP_TIMEOUT });
        // No item, so no "this" to ask why about: the link reads "Ask what changed" and carries that draft.
        await page.locator("button.watch-ask-why").filter({ hasText: "Ask what changed" }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.locator("button.watch-ask-why").filter({ hasText: "Ask why this matters" }).count()) !== 0) throw new Error("look-empty never reads Ask why this matters");
      }
      if (row.name === "watch-window-paused") {
        await page.locator(".watch-status-word").filter({ hasText: /^Paused until \d\d:\d\d$/ }).waitFor({ timeout: STEP_TIMEOUT });
        await page.locator(".watch-paused-line").filter({ hasText: "I'll check again when the hour is up." }).waitFor({ timeout: STEP_TIMEOUT });
        for (const selector of [".watch-item", ".watch-checkup", ".watch-calm-line", ".watch-ask", ".watch-meta-next"]) {
          if ((await page.locator(selector).count()) !== 0) throw new Error(`a paused window draws no ${selector}`);
        }
      }
      await assertNoUrlRecorded(page);
      await page.setViewportSize(SIZES[0] ?? WATCH_WINDOW_SIZE);
    });
  }

  // The main window's end screen: the act-now card holds the one primary, and nothing above it reads calm.
  await visit({ name: "guided-end-act-now" }, async () => {
    await goto(`${G}&watch=act`);
    await guidedTitle(page, "Act now");
    await page.locator(".guided-body").getByText(`${FISHY_HEADLINES.persistence}.`, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided h1").filter({ hasText: "Nothing needs fixing." }).count()) !== 0) throw new Error("the calm title sits above the act-now card");
    if ((await page.getByText("I'll keep checking from the menu bar.", { exact: true }).count()) !== 0) throw new Error("the calm sentence sits above the act-now card");
    const card = actNowCard();
    await card.waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-next-card").count()) !== 1) throw new Error("one next card, the watch's");
    if (!((await card.getAttribute("class")) ?? "").includes("guided-next-critical")) throw new Error("the act-now card carries the critical cue");
    await card.locator(".guided-next-headline").filter({ hasText: FISHY_HEADLINES.persistence }).waitFor({ timeout: STEP_TIMEOUT });
    await card.locator(".guided-next-why").filter({ hasText: EVIDENCE }).waitFor({ timeout: STEP_TIMEOUT });
    await card.locator(".button-primary").filter({ hasText: "See what to do" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page, { primaries: 1, foldLink: false });
    await assertRecorded(page, "watch:notified", "sig.persistence_new");
    await assertNotRecorded(page, "watch_request_notify_permission");
    await assertRecorded(page, "watch_set_profile", true);
  });

  // The same Mac without a licence: the webview pushes licensed false, the demo settles like Rust does, and the end screen is calm.
  await visit({ name: "guided-end-unlicensed-watch" }, async () => {
    await goto(`${G_FREE}&watch=act`);
    await page.locator(".guided h1").filter({ hasText: "Nothing needs fixing." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertRecorded(page, "watch_set_profile", false);
    if ((await callsOf(page, "watch_set_profile")).some((c) => c.arg === true)) throw new Error("an unlicensed Mac pushed licensed true");
    if ((await actNowCard().count()) !== 0) throw new Error("the act-now card is drawn for an unlicensed person");
    if ((await page.locator(".guided-next-card").count()) !== 0) throw new Error("a next card is drawn on the calm hardened end screen");
    if ((await page.getByText("I'll keep checking from the menu bar.", { exact: true }).count()) !== 0) throw new Error("the watch's calm sentence is drawn while the watch is locked");
    await page.getByText("I'll check again next time you open me.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNotRecorded(page, "watch_request_notify_permission");
    // An unlicensed demo starts without the licence, so no act-now transition ever notified.
    await assertNotRecorded(page, "watch:notified");
    await assertGuidedScreen(page, { primaries: 0, foldLink: false });
    await assertNoUrlRecorded(page);
  });

  // Screen 0, the gate. A gated flip never notifies.
  await visit({ name: "guided-fishy-gate" }, async () => {
    await openFishy("watch=act&fishy=remote&fishyGate=1");
    await guidedTitle(page, "Did you just change this?");
    await page.locator(".guided-body").getByText(/^Remote access to your Mac was turned on at \d{2}:\d{2}\.$/).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "No, I didn't", link: "Yes, that was me", sources: 0 });
    await assertNotRecorded(page, "watch:notified");
  });
  // The exposure gate: a sharing setting switched on, asked about before anything else; it never notifies.
  await visit({ name: "guided-fishy-gate-exposure" }, async () => {
    await openFishy("watch=act&fishy=exposure&fishyGate=1");
    await guidedTitle(page, "Did you just change this?");
    await page.locator(".guided-body").getByText(/^A sharing setting was switched on at \d{2}:\d{2}\.$/).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "No, I didn't", link: "Yes, that was me", sources: 0 });
    await assertGuidedScreen(page, { primaries: 1, fold: false });
    await assertNotRecorded(page, "watch:notified");
  });
  // Screen 1, one per headline. remote and exposure are reached through the gate's "No, I didn't".
  const GATED_SIGNAL = { remote: "sig.remote_access_on", exposure: "sig.internet_sharing_on" } as const;
  for (const kind of Object.keys(FISHY_HEADLINES) as (keyof typeof FISHY_HEADLINES)[]) {
    await visit({ name: `guided-fishy-noticed-${kind}` }, async () => {
      if (kind === "remote" || kind === "exposure") {
        await openFishy(`watch=act&fishy=${kind}&fishyGate=1`);
        await guidedTitle(page, "Did you just change this?");
        await primary(page, "No, I didn't");
        await assertRecorded(page, "watch_answer_gate", GATED_SIGNAL[kind]);
      } else {
        await openFishy(`watch=act&fishy=${kind}`);
        await assertRecorded(page, "watch:notified");
      }
      await guidedTitle(page, FISHY_HEADLINES[kind]);
      await page.locator(".guided-body").getByText(/^I noticed this at \d{2}:\d{2}\. It was not there at the last check\. I have not deleted anything\.$/).waitFor({ timeout: STEP_TIMEOUT });
      await page.locator(".guided-source").filter({ hasText: NOTICED_SOURCE }).waitFor({ timeout: STEP_TIMEOUT });
      await assertFishyScreen(page, { primary: "See what to do", link: "This is fine, I know it", sources: 1 });
      await assertGuidedScreen(page, { primaries: 1, fold: false });
      // The program's name and folder sit under Details only, so the headline never carries them.
      const h1 = (await page.locator(".guided h1").first().textContent()) ?? "";
      if (/[/.]/.test(h1)) throw new Error(`the headline carries machine text: ${h1}`);
      if (kind === "shell" || kind === "app") {
        // The new kinds' Details: the changed file with its time, or the bundle with its signature in words and Reveal.
        await page.locator(".fishy-details > summary").click();
        const lines = page.locator(".fishy-details[open] .fishy-detail-lines li");
        if (kind === "shell") {
          if ((await lines.count()) !== 1) throw new Error(`shell Details lists the file: ${await lines.count()} lines`);
          await page.locator(".fishy-details[open] .fishy-changed-at").filter({ hasText: /^changed at \d{2}:\d{2}$/ }).waitFor({ timeout: STEP_TIMEOUT });
          if ((await page.locator(".fishy-details[open] .fishy-reveal").count()) !== 0) throw new Error("a changed file has nothing to reveal");
        } else {
          if ((await lines.count()) !== 3) throw new Error(`app Details lists the name, the bundle and the signature: ${await lines.count()} lines`);
          await lines.filter({ hasText: "not signed" }).waitFor({ timeout: STEP_TIMEOUT });
          await page.locator(".fishy-details[open] .fishy-reveal").waitFor({ timeout: STEP_TIMEOUT });
          if ((await page.locator(".fishy-details[open] .fishy-changed-at").count()) !== 0) throw new Error("an app row carries no changed-at line");
        }
        await assertFishyScreen(page, { primary: "See what to do", link: "This is fine, I know it", sources: 1, detailsOpen: true });
      }
    });
  }
  // The app kind: no start-up entry and no listener, so the flow goes from disconnect straight to the experts, with the base seven rows.
  await visit({ name: "guided-fishy-experts-app" }, async () => {
    await openFishy("watch=act&fishy=app");
    await guidedTitle(page, FISHY_HEADLINES.app);
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await runPrimary("Turn Wi-Fi off", "watch.wifi_off", "What experts do next");
    if ((await page.locator(".guided h1").filter({ hasText: /Stop the program|Keep it from starting again/ }).count()) !== 0) throw new Error("an app item visits neither the stop nor the eradicate screen");
    if ((await expertRows().count()) !== 7) throw new Error(`expected 7 expert rows for an app item, found ${await expertRows().count()}`);
    await assertFishyScreen(page, { primary: "Done", link: null, sources: 0, fold: false });
    await assertGuidedScreen(page, { primaries: 1, fold: false });
  });
  await visit({ name: "guided-fishy-noticed-details" }, async () => {
    await openFishy("watch=act&fishy=persistence");
    await guidedTitle(page, FISHY_HEADLINES.persistence);
    await page.locator(".fishy-details > summary").click();
    const lines = page.locator(".fishy-details[open] .fishy-detail-lines li");
    if ((await lines.count()) !== 3) throw new Error(`Details lists the label, the file and the program: ${await lines.count()} lines`);
    await page.locator(".fishy-details[open] .fishy-evidence").filter({ hasText: EVIDENCE }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".fishy-details[open] .fishy-ransom input[type='checkbox']").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".fishy-details[open] .fishy-reveal").waitFor({ timeout: STEP_TIMEOUT });
    await assertDetailsSource(page, /^NIST SP 800-61/);
    await page.locator(".fishy-details[open] button.fishy-source-button").click();
    await assertRecorded(page, "watch_open_source", "act.note_what_you_saw");
    await assertNoUrlRecorded(page);
    await assertFishyScreen(page, { primary: "See what to do", link: "This is fine, I know it", sources: 1, detailsOpen: true });
  });
  await visit({ name: "guided-end-after-fine" }, async () => {
    // "This is fine, I know it" re-baselines the top signal and goes back; the memory holds the id and the date.
    // The demo's act state carries a second, corroborating signal, so its card stays for that one (demo-watch.test.ts pins it).
    await link(page, "This is fine, I know it");
    await guidedTitle(page, "Nothing needs fixing.");
    await assertRecorded(page, "watch_acknowledge", "sig.persistence_new");
    const memory = await watchMemory(page);
    const normal = (memory?.["normalForMe"] ?? {}) as Record<string, string>;
    if (!/^\d{4}-/.test(normal["sig.persistence_new"] ?? "")) throw new Error(`normalForMe was not written: ${JSON.stringify(memory)}`);
    if ((memory?.["acknowledgeCount"] as Record<string, number> | undefined)?.["sig.persistence_new"] !== 1) throw new Error(`acknowledgeCount was not written: ${JSON.stringify(memory)}`);
    await assertGuidedScreen(page, { primaries: (await actNowCard().count()) === 0 ? 0 : 1, foldLink: false });
  });

  // Screens 2 to 6 on the persistence item: disconnect, stop, keep it from starting again, experts, back to normal.
  await visit({ name: "guided-fishy-disconnect" }, async () => {
    await openFishy("watch=act&fishy=persistence");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await page.locator(".guided-body").getByText("I'll turn Wi-Fi off. Nothing else changes, and you can turn it back on from here. This may not stop everything, but experts say do it first and do not wait.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "CISA's ransomware checklist, step 1. NIST SP 800-61 (2012 edition), section 3.3.1." }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-body").getByText("Do not switch the Mac off. Experts keep it running so the trace is not lost.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "CISA's ransomware checklist, step 2." }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-meta-line").filter({ hasText: ADMIN_PASSWORD_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Turn Wi-Fi off", link: "Not now", sources: 2 });
    await assertNotRecorded(page, "watch_action_preview");
  });
  await visit({ name: "guided-fishy-stop" }, async () => {
    await runPrimary("Turn Wi-Fi off", "watch.wifi_off", "Stop the program");
    await page.locator(".guided-body").getByText("I'll stop it from running. I won't delete anything, so an expert can still look at it.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "CISA's ransomware checklist, step 11. NIST SP 800-61 (2012 edition), section 3.3.2." }).waitFor({ timeout: STEP_TIMEOUT });
    // A user-level row: no password line.
    if ((await page.locator(".guided-meta-line").filter({ hasText: ADMIN_PASSWORD_LINE }).count()) !== 0) throw new Error("stopping a user agent needs no password");
    await assertFishyScreen(page, { primary: "Stop it", link: "Not now", sources: 1 });
  });
  await visit({ name: "guided-fishy-eradicate" }, async () => {
    await runPrimary("Stop it", "watch.stop_user_agent", "Keep it from starting again");
    await page.locator(".guided-body").getByText('Under "Allow in the Background", switch off the item you do not recognise. I\'ll show you which one.', { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "NIST SP 800-61 (2025), RS.MI-02. Apple's Personal Safety checklist, step 6." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Show me where", link: "I'll do it later", sources: 1 });
  });
  await visit({ name: "guided-fishy-experts" }, async () => {
    await primary(page, "Show me where");
    await guidedTitle(page, "What experts do next");
    await assertRecorded(page, "openSettingsPane", "login_items");
    await assertRecorded(page, "watch_check_now");
    await assertNoUrlRecorded(page);
    await assertFishyScreen(page, { primary: "Done", link: null, sources: 0, fold: false });
    // Seven rows for a person who handles no client data; Lockdown Mode waits under the disclosure; no inline link or button beyond the rows.
    const rows = expertRows();
    if ((await rows.count()) !== 7) throw new Error(`expected 7 expert rows, found ${await rows.count()}`);
    if ((await page.locator(".guided-fishy-experts .guided-end-list a").count()) !== 0) throw new Error("the expert list holds no inline link");
    const buttons = page.locator(".guided-fishy-experts .guided-end-list button");
    for (let i = 0; i < (await buttons.count()); i += 1) {
      const className = (await buttons.nth(i).getAttribute("class")) ?? "";
      if (!className.includes("guided-end-row")) throw new Error(`an inline button sits in the expert list: ${className}`);
    }
    if ((await rows.filter({ hasText: "If a message asks for money, do not pay." }).count()) !== 0) throw new Error("the do-not-pay row waits for the ransom box");
    await page.locator(".fishy-more > summary").filter({ hasText: "More experts suggest" }).waitFor({ timeout: STEP_TIMEOUT });
    // The shared end-row component: the same 40 px floor assertEndScreen applies.
    for (const row of await rows.all()) {
      const box = await row.boundingBox();
      if (box !== null && box.height < 40) throw new Error(`an expert row is ${box.height} px tall, under 40`);
    }
  });
  await visit({ name: "guided-fishy-experts-details" }, async () => {
    // A row opens its Details under itself: the source line, the badge, and the source button; the URL opens from Rust by id.
    const first = expertRows().first();
    await first.click();
    if ((await first.getAttribute("aria-expanded")) !== "true") throw new Error("the row reports aria-expanded");
    const details = page.locator(".guided-fishy-experts .fishy-details[open]");
    await details.getByText("CISA's ransomware checklist, step 17, and Apple's Apple Account guidance. Doing it from another device is our advice, not a quote.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await details.locator(".guided-explain-badge").filter({ hasText: "Decided by the app itself" }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await details.locator(".fishy-model").count()) !== 0) throw new Error("no model sentence with AI off");
    await assertDetailsSource(page, /^CISA #StopRansomware v3\.0, Part 2, step 17$/);
    await details.locator("button.fishy-source-button").click();
    await assertRecorded(page, "watch_open_source", "act.change_passwords");
    await assertNoUrlRecorded(page);
    await assertFishyScreen(page, { primary: "Done", link: null, sources: 0, detailsOpen: true, fold: false });
  });
  await visit({ name: "guided-fishy-recover" }, async () => {
    await primary(page, "Done");
    await guidedTitle(page, "When you're done, turn Wi-Fi back on");
    await page.locator(".guided-body").getByText("I'll keep watching more closely for a day.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "NIST SP 800-61 (2025), RC.RP-04. SANS says the same." }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-meta-line").filter({ hasText: ADMIN_PASSWORD_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Turn Wi-Fi on", link: "Not now", sources: 1 });
  });
  await visit({ name: "guided-end-after-fishy" }, async () => {
    // Wi-Fi back on ends the flow: the memory records that it ran, and the end screen is back. The
    // demo's item is still there (no step removed it), so the screen still reads "Act now" above the card.
    await runPrimary("Turn Wi-Fi on", "watch.wifi_on", "Act now");
    const memory = await watchMemory(page);
    if (!/^\d{4}-/.test(String(memory?.["fishyRanAt"] ?? ""))) throw new Error(`fishyRanAt was not written: ${JSON.stringify(memory)}`);
    await assertGuidedScreen(page, { primaries: 1, foldLink: false });
  });

  // The variants: a wired Mac, a listener with no start-up entry, the ransom row, a model sentence, "Not now".
  await visit({ name: "guided-fishy-disconnect-wired" }, async () => {
    await openFishy("watch=act&fishy=persistence&fishyWired=1");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await page.locator(".guided-body").getByText("Unplug the network cable. Then I'll block all incoming connections. Some things you use may stop working until you allow them again.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Block incoming connections", link: "Not now", sources: 2 });
  });
  await visit({ name: "guided-fishy-recover-wired" }, async () => {
    await runPrimary("Block incoming connections", "watch.block_incoming", "Stop the program");
    await runPrimary("Stop it", "watch.stop_user_agent", "Keep it from starting again");
    await primary(page, "Show me where");
    await guidedTitle(page, "What experts do next");
    await primary(page, "Done");
    await guidedTitle(page, "When you're done, turn Wi-Fi back on");
    await assertFishyScreen(page, { primary: "Allow incoming again", link: "Not now", sources: 1 });
  });
  await visit({ name: "guided-fishy-stop-no-entry" }, async () => {
    await openFishy("watch=act&fishy=listener");
    await guidedTitle(page, FISHY_HEADLINES.listener);
    await page.locator(".fishy-details > summary").click();
    const lines = page.locator(".fishy-details[open] .fishy-detail-lines li");
    if ((await lines.count()) !== 2) throw new Error(`Details lists the port and the process: ${await lines.count()} lines`);
    await lines.filter({ hasText: /^Port \d+$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".fishy-details[open] .fishy-reveal").count()) !== 0) throw new Error("no start-up entry, so nothing to reveal");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await runPrimary("Turn Wi-Fi off", "watch.wifi_off", "Stop the program");
    await page.locator(".guided-body").getByText("Quit the program named in Details. I can't stop it for you, because it has no start-up entry I can switch off.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Block incoming connections", link: "Not now", sources: 1 });
  });
  await visit({ name: "guided-fishy-experts-ransom" }, async () => {
    // A flip with no start-up entry goes straight from disconnect to the experts; the ransom box adds the do-not-pay row.
    await openFishy("watch=act&fishy=dns&ransomNote=1");
    await guidedTitle(page, FISHY_HEADLINES.dns);
    await page.locator(".fishy-details > summary").click();
    if (!(await page.locator(".fishy-details[open] .fishy-ransom input[type='checkbox']").isChecked())) throw new Error("ransomNote=1 ticks the box");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await runPrimary("Turn Wi-Fi off", "watch.wifi_off", "What experts do next");
    const rows = expertRows();
    if ((await rows.count()) !== 8) throw new Error(`expected 8 expert rows with the ransom row, found ${await rows.count()}`);
    await rows.filter({ hasText: "If a message asks for money, do not pay." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Done", link: null, sources: 0, fold: false });
  });
  await visit({ name: "guided-fishy-experts-model" }, async () => {
    // With ChatGPT connected the chosen Advise row carries the model's sentence under its badge; the sentence is never above a fix button.
    await openFishy("watch=act&fishy=dns&watchAi=chatgpt");
    await primary(page, "See what to do");
    await runPrimary("Turn Wi-Fi off", "watch.wifi_off", "What experts do next");
    await expertRows().first().click();
    const details = page.locator(".guided-fishy-experts .fishy-details[open]");
    await details.locator(".fishy-model").waitFor({ timeout: STEP_TIMEOUT });
    await details.locator(".guided-explain-badge").filter({ hasText: "Written by ChatGPT. Not verified." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Done", link: null, sources: 0, detailsOpen: true, fold: false });
  });
  await visit({ name: "guided-end-after-fishy-not-now" }, async () => {
    // "Not now" on the disconnect screen snoozes the item for 14 days: the state drops to look and the card goes.
    await openFishy("watch=act&fishy=persistence");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await link(page, "Not now");
    await guidedTitle(page, "Nothing needs fixing.");
    await assertRecorded(page, "watch_snooze", "sig.persistence_new");
    await assertNotRecorded(page, "watch_action_preview");
    const memory = await watchMemory(page);
    const notNow = (memory?.["actionNotNow"] ?? {}) as Record<string, string>;
    if (!/^\d{4}-/.test(notNow["act.disconnect_network"] ?? "")) throw new Error(`actionNotNow was not written: ${JSON.stringify(memory)}`);
    const snoozed = (memory?.["snoozedSignals"] ?? {}) as Record<string, string>;
    if (!/^\d{4}-/.test(snoozed["sig.persistence_new"] ?? "")) throw new Error(`snoozedSignals was not written: ${JSON.stringify(memory)}`);
    // DESIGN-WATCH section 5: no act-now state survives a "Not now". The demo's act state holds a second item, which the controller snoozes with the first.
    await assertRecorded(page, "watch_snooze", "sig.listener_new_ports");
    if (!/^\d{4}-/.test(snoozed["sig.listener_new_ports"] ?? "")) throw new Error(`the second act-now item was not snoozed: ${JSON.stringify(memory)}`);
    if ((await actNowCard().count()) !== 0) throw new Error('after "Not now", the act-now card is still on the end screen');
    await assertGuidedScreen(page, { primaries: 0, foldLink: false });
  });

  // Settings without a licence: no Watch section, no lock card; the Licence section names the watch in one line.
  await visit({ name: "settings-watch-locked" }, async () => {
    await goto(`${G_FREE}&guided=0`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    await assertRecorded(page, "watch_set_profile", false);
    await assertNotRecorded(page, "watch_request_notify_permission");
    if ((await page.locator("section[aria-labelledby='watch-heading']").count()) !== 0) throw new Error("the Watch section is drawn without a licence");
    if ((await page.getByRole("switch", { name: "Keep an eye on my Mac from the menu bar" }).count()) !== 0) throw new Error("the watch switch is drawn without a licence");
    // DESIGN-SIMPLE section 5: six sections, Your AI first; no Check-up, Permissions or chosen section.
    const ids = await page.locator(".settings section.settings-section").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-labelledby")));
    if (ids.join("|") !== "ai-heading|licence-heading|privacy-heading|developer-heading|about-heading") throw new Error(`the unlicensed sections read ${JSON.stringify(ids)}`);
    const licence = page.locator("section[aria-labelledby='licence-heading']");
    await licence.getByText(SETTINGS_FREE_LINE, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await licence.getByText(SETTINGS_PAID_LINE, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await licence.getByPlaceholder("Paste your licence key").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 1) throw new Error("one licence field in Settings");
    if ((await page.getByText(/part of the full version/).count()) !== 0) throw new Error("a lock card is drawn in Settings");
  });
  // Pasting a key swaps the sections live: the Watch section appears first with its defaults, and the paste asks for the permission once.
  await visit({ name: "settings-watch-unlock" }, async () => {
    await goto(`${G_FREE}&guided=0`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    await assertRecorded(page, "watch_set_profile", false);
    await page.getByPlaceholder("Paste your licence key").fill(GUIDED_KEY);
    await page.locator("section[aria-labelledby='watch-heading']").waitFor({ timeout: STEP_TIMEOUT });
    // The Watch section mounts second, after Your AI (DESIGN-SIMPLE section 5).
    const ids = await page.locator(".settings section.settings-section").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-labelledby")));
    if (ids.join("|") !== "ai-heading|watch-heading|licence-heading|privacy-heading|developer-heading|about-heading") throw new Error(`the licensed sections read ${JSON.stringify(ids)}`);
    const section = page.locator("section[aria-labelledby='watch-heading']");
    if (!(await section.getByRole("switch", { name: "Keep an eye on my Mac from the menu bar" }).isChecked())) throw new Error("the watch is on once licensed");
    if ((await section.getByRole("switch", { name: "Start when I log in" }).count()) !== 0) throw new Error("the login switch is gone; the login item follows the watch switch");
    if ((await section.getByRole("switch").count()) !== 2) throw new Error("the Watch section holds two switches");
    if (!(await section.getByRole("radio", { name: "Every hour" }).isChecked())) throw new Error("every hour is the default interval");
    if (!(await section.getByRole("switch", { name: "Tell me when something needs a look" }).isChecked())) throw new Error("notify is on by default");
    await assertRecorded(page, "watch_set_profile", true);
    await page.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls ?? []).filter((c) => c.kind === "watch_request_notify_permission").length === 1, undefined, { timeout: STEP_TIMEOUT });
    if ((await callsOf(page, "watch_request_notify_permission")).length !== 1) throw new Error("the paste that activates the watch asks for the permission exactly once");
    await assertNotRecorded(page, "autostart_enable");
    const memory = await watchMemory(page);
    if (typeof memory?.["notifyAskedAt"] !== "string") throw new Error("the paste records notifyAskedAt in talos.watch");
    await assertNoUrlRecorded(page);
  });

  // Settings: the Watch section first, two switches, the interval radios, the notify switch, the not-antivirus sentence.
  await visit({ name: "settings-watch" }, async () => {
    await goto(`${G}&guided=0`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    await assertNotRecorded(page, "watch_request_notify_permission");
    await assertRecorded(page, "watch_set_profile", true);
    // DESIGN-SIMPLE section 5: the Watch section sits second, after Your AI, with two switches and no login switch.
    const ids = await page.locator(".settings section.settings-section").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-labelledby")));
    if (ids.join("|") !== "ai-heading|watch-heading|licence-heading|privacy-heading|developer-heading|about-heading") throw new Error(`the licensed sections read ${JSON.stringify(ids)}`);
    const section = page.locator("section[aria-labelledby='watch-heading']");
    await section.getByRole("heading", { name: "Watch", level: 2 }).waitFor({ timeout: STEP_TIMEOUT });
    const enabled = section.getByRole("switch", { name: "Keep an eye on my Mac from the menu bar" });
    const notify = section.getByRole("switch", { name: "Tell me when something needs a look" });
    if (!(await enabled.isChecked())) throw new Error("the watch is on by default");
    if ((await section.getByRole("switch", { name: "Start when I log in" }).count()) !== 0) throw new Error("the login switch is gone; the login item follows the watch switch");
    if ((await section.getByRole("switch").count()) !== 2) throw new Error("the Watch section holds two switches");
    if (!(await notify.isChecked())) throw new Error("notify is on by default");
    await section.getByText("It starts when you log in. With this off, I only check when you open me.").waitFor({ timeout: STEP_TIMEOUT });
    if ((await section.getByText(/Allow in the Background/).count()) !== 0) throw new Error("the login switch's description is gone");
    await section.getByText("One quiet note a day when something is worth a look, and at once when something needs doing now. Never about the full version or AI.").waitFor({ timeout: STEP_TIMEOUT });
    const radios = section.getByRole("radio");
    if ((await radios.count()) !== 3) throw new Error("three interval radios");
    for (const label of ["Every 15 minutes", "Every hour", "Every 4 hours"]) await section.getByRole("radio", { name: label }).waitFor({ timeout: STEP_TIMEOUT });
    if (!(await section.getByRole("radio", { name: "Every hour" }).isChecked())) throw new Error("every hour is the default interval");
    await section.getByText(NOT_ANTIVIRUS, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("input[type='password']").count()) !== 0) throw new Error("a password field is drawn in Settings");
    // The switches reach the port: the watch off records watch_set_enabled false alone, on records it then autostart_enable; notify off and on again (the on asks for the permission once).
    await enabled.uncheck();
    await assertRecorded(page, "watch_set_enabled", false);
    await assertNotRecorded(page, "autostart_disable");
    await assertNotRecorded(page, "autostart_enable");
    await enabled.check();
    await assertRecorded(page, "watch_set_enabled", true);
    await assertRecorded(page, "autostart_enable");
    const order = (await demoCalls(page)).map((c) => c.kind);
    if (order.indexOf("autostart_enable") < order.lastIndexOf("watch_set_enabled")) throw new Error(`autostart_enable follows watch_set_enabled true, found ${JSON.stringify(order)}`);
    await notify.uncheck();
    await assertRecorded(page, "watch_set_notify", false);
    await assertNotRecorded(page, "watch_request_notify_permission");
    await notify.check();
    await assertRecorded(page, "watch_set_notify", true);
    if ((await callsOf(page, "watch_request_notify_permission")).length !== 1) throw new Error("the permission is asked for once, when the notify switch turns on");
    await section.getByRole("radio", { name: "Every 15 minutes" }).check();
    await assertRecorded(page, "watch_set_interval", 15);
    await section.getByRole("radio", { name: "Every hour" }).check();
    await assertRecorded(page, "watch_set_interval", 60);
    await assertNoUrlRecorded(page);
  });

  // "What I watch" (DESIGN-THREATS-V2.md section 4a): every probe label once in five groups, the reason in brackets, the gaps, no primary, no link.
  const coverageScreen = () => page.locator(".guided .coverage");
  const openCoverage = async (query: string) => {
    await goto(`${query}&guided=0`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    await page.locator("section[aria-labelledby='watch-heading'] button.guided-link").filter({ hasText: COVERAGE_TITLE }).click();
    await page.locator(".guided-strip-title").filter({ hasText: COVERAGE_TITLE }).waitFor({ timeout: STEP_TIMEOUT });
    await coverageScreen().waitFor({ timeout: STEP_TIMEOUT });
  };
  const assertCoverage = async (want: { gaps: number; link: string | null; bracket: boolean; back?: string }) => {
    const groups = page.locator(".guided .coverage-group");
    if ((await groups.count()) !== 5) throw new Error(`expected five groups, found ${await groups.count()}`);
    const h2s = await page.locator(".guided .coverage-group h2").allTextContents();
    if (h2s.join("|") !== COVERAGE_GROUPS.join("|")) throw new Error(`the group headings read ${JSON.stringify(h2s)}`);
    await page.locator(".guided .coverage-cannot h2").filter({ hasText: COVERAGE_CANNOT }).waitFor({ timeout: STEP_TIMEOUT });
    const gaps = await page.locator(".guided p.coverage-gap").count();
    if (gaps !== want.gaps) throw new Error(`expected ${want.gaps} gap rows, found ${gaps}`);
    const rows = await page.locator(".guided .coverage-row").allTextContents();
    const network = rows.find((row) => row.startsWith("network services"));
    if (network === undefined) throw new Error("the network services row is missing");
    if (want.bracket ? network !== "network services (needs a signed build)" : network !== "network services") throw new Error(`the network services row reads "${network}"`);
    if (!rows.includes("login items (a few times a day)")) throw new Error("the login items row is missing");
    if (!rows.includes("apps hidden in your library (a few times a day)")) throw new Error("the library apps row is missing");
    if (new Set(rows).size !== rows.length) throw new Error("a row is listed twice");
    await page.locator(".guided details.coverage-experts > summary").filter({ hasText: "Experts call these" }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided .coverage-experts.guided-explain").count()) !== 0) throw new Error("the experts disclosure is never the AI's shell");
    if ((await page.locator(".guided .button-primary").count()) !== 0) throw new Error("What I watch has no primary");
    const links = page.locator(".guided .guided-link");
    if (want.link === null) {
      if ((await links.count()) !== 0) throw new Error(`What I watch has no link, found ${await links.count()}`);
    } else {
      if ((await links.count()) !== 1 || ((await links.first().textContent())?.trim() ?? "") !== want.link) throw new Error(`expected the one link "${want.link}"`);
    }
    if ((await page.locator(".guided a").count()) !== 0) throw new Error("What I watch holds no inline link");
    // The one control is the strip's Back, named after Settings, above the fold at every size.
    const backButton = page.locator("header.guided-strip button.toolbar-back");
    await backButton.waitFor({ timeout: STEP_TIMEOUT });
    if ((await backButton.getAttribute("aria-label")) !== (want.back ?? "Back to Settings")) throw new Error(`the coverage Back reads "${await backButton.getAttribute("aria-label")}"`);
    if ((await page.locator(".guided-strip-link").count()) !== 0) throw new Error("the strip still holds a link");
    await assertAboveFold(backButton, "the Back button");
    await assertNoUrlRecorded(page);
  };
  await visit({ name: "coverage" }, async () => {
    await openCoverage(`${G}&coverage=unsigned`);
    await page.locator(".guided .coverage-intro").filter({ hasText: /^I look at these every hour, from the menu bar\./ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertCoverage({ gaps: 5, link: null, bracket: true });
  });
  await visit({ name: "coverage-signed" }, async () => {
    // Back from the previous shot first: the shot is taken after the visit, so the pop is checked here.
    await back(page);
    await heading(page, "Settings");
    if ((await coverageScreen().count()) !== 0) throw new Error("Back leaves What I watch");
    await openCoverage(`${G}&coverage=signed`);
    await assertCoverage({ gaps: 4, link: null, bracket: false });
    if ((await page.getByText("Needs a signed build.", { exact: true }).count()) !== 0) throw new Error("a signed build has no socket gap");
  });
  await visit({ name: "coverage-off" }, async () => {
    await openCoverage(`${G}&coverage=off`);
    await page.locator(".guided .coverage-intro").filter({ hasText: COVERAGE_INTRO_OFF }).waitFor({ timeout: STEP_TIMEOUT });
    // No unsigned_build row is the signed-build flag (spec 4a row 4), so the sockets gap is gone here too.
    await assertCoverage({ gaps: 4, link: COVERAGE_TURN_ON, bracket: false });
  });
  // Unlicensed: Settings has no Watch section, so the screen is reached by the window's own open event, replayed by the demo.
  await visit({ name: "coverage-unlicensed" }, async () => {
    await goto(`${G_FREE}&coverage=unlicensed&watch_open=coverage`);
    await page.locator(".guided-strip-title").filter({ hasText: COVERAGE_TITLE }).waitFor({ timeout: STEP_TIMEOUT });
    await coverageScreen().waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided .coverage-intro").filter({ hasText: COVERAGE_INTRO_UNLICENSED }).waitFor({ timeout: STEP_TIMEOUT });
    // Opened over the guided home by the replayed event, so Back names the check-up.
    await assertCoverage({ gaps: 4, link: null, bracket: false, back: "Back to Check-up" });
    if ((await page.getByText(/full version/).count()) !== 0) throw new Error("What I watch never points at the full version");
    await assertRecorded(page, "watch_set_profile", false);
  });
  // Settings with a licence: the link sits under the Watch section, after the not-antivirus sentence, and lands on the title.
  await visit({ name: "settings-watch-coverage-link" }, async () => {
    await goto(`${G}&guided=0`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    const section = page.locator("section[aria-labelledby='watch-heading']");
    const coverageLink = section.locator("button.guided-link").filter({ hasText: COVERAGE_TITLE });
    await coverageLink.waitFor({ timeout: STEP_TIMEOUT });
    if ((await section.locator("button.guided-link").count()) !== 1) throw new Error("the Watch section holds one link");
    const sentence = await section.getByText(NOT_ANTIVIRUS, { exact: true }).boundingBox();
    const linkBox = await coverageLink.boundingBox();
    if (sentence === null || linkBox === null || linkBox.y < sentence.y + sentence.height) throw new Error("the link sits after the not-antivirus sentence");
    await coverageLink.click();
    await page.locator(".guided-strip-title").filter({ hasText: COVERAGE_TITLE }).waitFor({ timeout: STEP_TIMEOUT });
    await coverageScreen().waitFor({ timeout: STEP_TIMEOUT });
    await assertNoUrlRecorded(page);
  });
  // DESIGN-SIMPLE section 5: "About you" is a disclosure inside Your AI, closed by default, holding the one profile form; nothing of it under Developer mode.
  await visit({ name: "settings-your-ai-about-you" }, async () => {
    await goto(`${G}&guided=0`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    const ai = page.locator("section[aria-labelledby='ai-heading']");
    const disclosure = ai.locator(".settings-group > details.settings-disclosure");
    await disclosure.waitFor({ timeout: STEP_TIMEOUT });
    if ((await disclosure.count()) !== 1) throw new Error("one About you disclosure in Your AI");
    if (await disclosure.evaluate((node) => (node as HTMLDetailsElement).open)) throw new Error("About you starts closed");
    if (!(await disclosure.evaluate((node) => node.nextElementSibling === null))) throw new Error("About you is the last row of Your AI");
    const summary = disclosure.locator("> summary");
    await summary.locator("strong").filter({ hasText: /^About you$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await summary.locator("small").filter({ hasText: /technical/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("section[aria-labelledby='profile-heading']").count()) !== 0) throw new Error("the About you section is gone");
    if ((await page.locator(".profile-form:visible").count()) !== 0) throw new Error("the profile form is hidden while the disclosure is closed");
    await summary.click();
    await disclosure.locator(".profile-form").waitFor({ state: "visible", timeout: STEP_TIMEOUT });
    if ((await page.locator(".profile-form").count()) !== 1) throw new Error("one profile form on the page");
    if ((await page.locator("section[aria-labelledby='developer-heading'] .profile-form").count()) !== 0) throw new Error("no profile form under Developer mode");
    if ((await disclosure.getByRole("radio", { name: "As a freelancer" }).count()) !== 1) throw new Error("the role question is drawn in the disclosure");
    if ((await page.locator("input[type='password']").count()) !== 0) throw new Error("a password field is drawn in Settings");
    await assertNoUrlRecorded(page);
  });
  /* JOURNAL region (DESIGN-JOURNAL section 8): the Privacy section between Licence and Developer mode, the export, the clear and the Developer line. */
  const privacySection = () => page.locator("section[aria-labelledby='privacy-heading']");
  const openPrivacy = async (query: string) => {
    await goto(`${G}&guided=0&journal=week${query}`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    const section = privacySection();
    await section.waitFor({ timeout: STEP_TIMEOUT });
    const ids = await page.locator(".settings section.settings-section").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-labelledby")));
    const at = ids.indexOf("privacy-heading");
    // DESIGN-SIMPLE section 5: Privacy sits after Licence and holds the permission rows; there is no Permissions section.
    if (ids[at - 1] !== "licence-heading" || ids[at + 1] !== "developer-heading" || ids.includes("permissions-heading")) throw new Error(`Privacy sits between Licence and Developer mode, found ${JSON.stringify(ids)}`);
    await section.getByRole("heading", { name: PRIVACY_TITLE, level: 2 }).waitFor({ timeout: STEP_TIMEOUT });
    const lists = section.locator(".settings-reads");
    if ((await lists.count()) !== 2) throw new Error("two read lists in Privacy");
    const listTitles = await lists.locator("strong").allTextContents();
    if (listTitles.join("|") !== "What I read|What I never read") throw new Error(`the list titles read ${JSON.stringify(listTitles)}`);
    for (let i = 0; i < 2; i += 1) if ((await lists.nth(i).locator("li").count()) !== 4) throw new Error(`read list ${i} holds four rows`);
    const permissionRows = section.locator(".settings-permission-rows > li");
    if ((await permissionRows.count()) !== 2) throw new Error("two permission rows in Privacy");
    const permissionTitles = await permissionRows.locator("strong").allTextContents();
    if (permissionTitles.join("|") !== "Full Disk Access|Automation") throw new Error(`the permission rows read ${JSON.stringify(permissionTitles)}`);
    if ((await permissionRows.locator("small[data-status]").count()) !== 2) throw new Error("each permission row carries a status word");
    await section.getByText(PRIVACY_HOLDS).waitFor({ timeout: STEP_TIMEOUT });
    if ((await section.getByRole("button", { name: PRIVACY_EXPORT_BUTTON, exact: true }).count()) !== 1) throw new Error("one Export button");
    if ((await section.locator("button.guided-link").filter({ hasText: PRIVACY_CLEAR }).count()) !== 1) throw new Error("one Clear the log link");
    if ((await section.locator("a").count()) !== 0) throw new Error("the Privacy section holds no inline link");
    if ((await page.locator("input[type='password']").count()) !== 0) throw new Error("a password field is drawn in Settings");
    await assertNotRecorded(page, "journal_export");
    await assertNotRecorded(page, "journal_clear");
  };
  /** A journal record carries a kind word, a number or nothing: never a line's body, a rule id or a path. */
  const assertJournalRecordsClean = async () => {
    const calls = (await demoCalls(page)).filter((c) => c.kind.startsWith("journal_"));
    const text = JSON.stringify(calls);
    if (/TL-MAC-|sig\.|probe\.|\//.test(text)) throw new Error(`a journal record carries a body: ${text}`);
    for (const call of calls) if ("prompt" in call) throw new Error(`a journal record carries text: ${text}`);
    await assertNoUrlRecorded(page);
  };
  await visit({ name: "settings-privacy" }, async () => {
    await openPrivacy("");
    if ((await privacySection().getByText(PRIVACY_SAVED, { exact: true }).count()) !== 0) throw new Error("Saved. is drawn before any export");
    if ((await privacySection().getByText(/lines, \d+ KB$/).count()) !== 0) throw new Error("the Developer line is drawn without Developer mode");
    await assertJournalRecordsClean();
  });
  await visit({ name: "settings-privacy-exported", volatile: true }, async () => {
    await openPrivacy("&journal_export=saved");
    await privacySection().getByRole("button", { name: PRIVACY_EXPORT_BUTTON, exact: true }).click();
    await privacySection().getByText(PRIVACY_SAVED, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    const exports = await callsOf(page, "journal_export");
    if (exports.length !== 1) throw new Error(`journal_export recorded ${exports.length} times`);
    if (typeof exports[0]?.arg !== "number" || exports[0].arg <= 0) throw new Error(`journal_export carries a byte count, found ${JSON.stringify(exports[0])}`);
    await assertNotRecorded(page, "journal_clear");
    await assertJournalRecordsClean();
  });
  await visit({ name: "settings-privacy-cleared", volatile: true }, async () => {
    await openPrivacy("");
    await privacySection().locator("button.guided-link").filter({ hasText: PRIVACY_CLEAR }).click();
    await privacySection().getByText(PRIVACY_CLEARED, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await callsOf(page, "journal_clear")).length !== 1) throw new Error("journal_clear is recorded once");
    if ((await page.getByRole("dialog").count()) !== 0) throw new Error("Clear the log opens no sheet");
    await assertNotRecorded(page, "journal_export");
    await assertJournalRecordsClean();
  });
  await visit({ name: "settings-privacy-dev" }, async () => {
    await openPrivacy("&dev=1");
    const line = privacySection().getByText(/^\d+ lines, \d+ KB$/);
    await line.waitFor({ timeout: STEP_TIMEOUT });
    const text = (await line.textContent()) ?? "";
    if (!/^[1-9]\d* lines, \d+ KB$/.test(text)) throw new Error(`the Developer line reads "${text}"`);
    await assertJournalRecordsClean();
  });

  /* Wide window (iteration 5): What I watch is centred with no sideways scroll. */
  await visit({ name: "coverage-wide", size: WIDE, schemes: ["light"] }, async () => {
    await page.setViewportSize(WIDE);
    await openCoverage(`${G}&coverage=unsigned`);
    await assertWide(page, WIDE.width, "guided");
  });
  await page.setViewportSize(SIZES[0] ?? WIDE);

  // Welcome without a licence: nothing about the watch, the two read lists, no not-antivirus block and no permission button.
  await visit({ name: "guided-welcome-free" }, async () => {
    await goto("reset=1&fixture=dev-machine&delay=0");
    await guidedTitle(page, "Let's check your Mac.");
    await page.locator(".guided-body").getByText(/Nothing leaves your Mac\.$/).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-body").getByText(/menu bar/).count()) !== 0) throw new Error("the welcome mentions the menu bar without a licence");
    await link(page, "What do you look at?");
    await page.locator(".guided-reads").getByRole("heading", { name: "Reads", level: 2, exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-reads").getByRole("heading", { name: "Never reads", level: 2 }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".fishy-welcome-watch").count()) !== 0) throw new Error("the not-antivirus block is drawn without a licence");
    await assertNotRecorded(page, "watch_request_notify_permission");
    await assertGuidedScreen(page, { foldLink: false });
  });
  // Welcome with a licence: the one foreground button that asks for the notification permission.
  await visit({ name: "guided-welcome-watch" }, async () => {
    await goto("reset=1&fixture=dev-machine&delay=0&licensed=1");
    await guidedTitle(page, "Let's check your Mac.");
    await page.locator(".guided-body").getByText(/Nothing leaves your Mac\.$/).waitFor({ timeout: STEP_TIMEOUT });
    await assertNotRecorded(page, "watch_request_notify_permission");
    await link(page, "What do you look at?");
    const block = page.locator(".fishy-welcome-watch");
    await block.getByText(NOT_ANTIVIRUS, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await block.getByRole("button", { name: "Tell me when something needs doing now" }).click();
    await assertRecorded(page, "watch_request_notify_permission");
    await assertRecorded(page, "watch_set_notify", true);
    await assertGuidedScreen(page, { foldLink: false });
    await assertNoUrlRecorded(page);
  });
}

/* JOURNAL region: the Privacy section's strings (docs/DESIGN-JOURNAL.md section 7; PRIVACY_SETTINGS in src/app/labels.ts, pinned by labels.test.ts). */
const PRIVACY_TITLE = "Privacy";
const PRIVACY_HOLDS = /^I keep a log of what I checked and did\./;
const PRIVACY_EXPORT_BUTTON = "Export";
const PRIVACY_SAVED = "Saved.";
const PRIVACY_CLEAR = "Clear the log";
const PRIVACY_CLEARED = "Cleared.";

/** DESIGN-ACCEPT.md section 4: the strings the accept walk reads. */
const ACCEPT_TITLE = "Shall I stop asking about this?";
const ACCEPT_TITLE_MANY = "Shall I stop asking about these?";
const ACCEPT_BODY = "I've asked about this a few times. I can stop asking, but your Mac stays at risk until it's done.";
const ACCEPT_PRIMARY = "No, keep asking";
const ACCEPT_LINK = "Leave it alone, I know the risk";
const ACCEPT_LINK_MANY = "Leave them alone, I know the risks";
const ACCEPT_FLASH = "OK, I'll leave it alone.";
const ACCEPT_OFFER = "Don't want to do this? I'll stop proposing it. It still counts against the score.";
const ACCEPT_STRIP = "You chose to leave this on 10 October. It still counts against the score.";
const ACCEPT_UNDO = "Ask me again";
const ACCEPT_PILL = "Left alone";
const END_CHOSEN = "Things you chose to leave";
const END_NOTHING_LEFT = "Nothing left for me to do.";
const END_PARTIAL = "Your Mac is safer than it was.";
const END_NEXT_TIME = "I'll check again next time you open me.";
const CHOSEN_LINE_ONE = "1 thing you chose to leave still counts.";
const DISK_HEADLINE = "Your disk is not locked";
const DISK_FINDING = /Your disk is not encrypted/;
/** `memory=` with 001 left alone on 10 October. */
const ACCEPTED_001 = encodeURIComponent(JSON.stringify({ version: 1, accepted: { "TL-MAC-001": "2026-10-10T09:00:00.000Z" } }));
const FIX_CALLS = ["fixPreview", "fixApply", "fixPreviewBatch", "fixApplyBatch"];

async function guidedMemory(page: Page): Promise<Record<string, unknown> | null> {
  const raw = await page.evaluate(() => localStorage.getItem("talos.guided"));
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

/** The ask screen: the given title, one primary "No, keep asking", one link, a progress line, never the word accept. */
async function assertAskScreen(page: Page, title: string, linkLabel: string): Promise<void> {
  await guidedTitle(page, title);
  await assertGuidedScreen(page);
  const primaryLabel = (await page.locator(".guided .button-primary").textContent())?.trim();
  if (primaryLabel !== ACCEPT_PRIMARY) throw new Error(`the ask primary reads "${primaryLabel}"`);
  const linkText = (await page.locator(".guided .guided-link").textContent())?.trim();
  if (linkText !== linkLabel) throw new Error(`the ask link reads "${linkText}"`);
  await page.locator(".guided-progress .guided-meta").first().waitFor({ timeout: STEP_TIMEOUT });
  if ((await page.locator(".guided-ask-accept").count()) !== 1) throw new Error("the ask screen lacks its class");
  const text = (await page.locator(".guided").textContent()) ?? "";
  if (/accept/i.test(text)) throw new Error("the word accept reached the screen");
}

/** The end screen must never read calm over a rule the person chose to leave. */
async function assertNoCalmTitle(page: Page): Promise<void> {
  const text = (await page.locator(".guided").textContent()) ?? "";
  for (const calm of ["in good shape", "Nothing needs fixing"]) if (text.includes(calm)) throw new Error(`the end screen reads "${calm}" over a rule left alone`);
}

/** "Leave it alone, I know the risk" (DESIGN-ACCEPT.md section 7), light and dark, both sizes, axe on all. */
export async function walkAccept(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  const goto = async (query: string, options: { paced?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
  };
  const askAbout001 = async (options: { paced?: boolean } = {}) => {
    await goto(`${DEV}&memory=${encodeURIComponent(JSON.stringify({ version: 1, laterCount: { "TL-MAC-001": 2 } }))}`, options);
    await primary(page, "Let's go");
    await guidedTitle(page, "The firewall is off");
    await link(page, "Do this later");
    await guidedTitle(page, DISK_HEADLINE);
    await link(page, "Do this later");
  };

  await visit({ name: "guided-ask-accept" }, async () => {
    await askAbout001();
    await assertAskScreen(page, ACCEPT_TITLE, ACCEPT_LINK);
    await page.locator(".guided-body").getByText(ACCEPT_BODY, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided details").count()) === 0) throw new Error("the single-rule ask keeps the Explain disclosure");
    if ((await page.locator(".guided .guided-list").count()) !== 0) throw new Error("a single-rule ask lists nothing");
    const memory = await guidedMemory(page);
    const counts = (memory?.["laterCount"] ?? {}) as Record<string, number>;
    if (counts["TL-MAC-001"] !== 3) throw new Error(`the third Later wrote a count of ${counts["TL-MAC-001"]}`);
    if (((memory?.["snoozed"] ?? {}) as Record<string, string>)["TL-MAC-001"] === undefined) throw new Error("the third Later did not snooze");
  });
  await visit({ name: "guided-ask-accept-batch" }, async () => {
    await goto(`${DEV_LICENSED}&memory=${encodeURIComponent(JSON.stringify({ version: 1, laterCount: { "TL-MAC-002": 2, "TL-MAC-003": 2, "TL-MAC-011": 0 } }))}`);
    await primary(page, "Let's go");
    await guidedTitle(page, "I can fix 4 things for you now.");
    await link(page, "Do these later");
    await assertAskScreen(page, ACCEPT_TITLE_MANY, ACCEPT_LINK_MANY);
    const rows = await page.locator(".guided .guided-list .guided-row-text").allTextContents();
    const want = ["The firewall is off", "Your Mac answers strangers on the network"];
    if (JSON.stringify(rows.map((r) => r.trim())) !== JSON.stringify(want)) throw new Error(`the batch ask lists ${JSON.stringify(rows)}`);
  });
  await visit({ name: "guided-accept-flash", volatile: true }, async () => {
    await askAbout001({ paced: true });
    await guidedTitle(page, ACCEPT_TITLE);
    const before = (await demoCalls(page)).length;
    await link(page, ACCEPT_LINK);
    await guidedTitle(page, ACCEPT_FLASH);
    await assertGuidedScreen(page, { primaries: 0 });
    if ((await page.locator(".guided .guided-link").count()) !== 0) throw new Error("the flash shows a link");
    const memory = await guidedMemory(page);
    const accepted = (memory?.["accepted"] ?? {}) as Record<string, string>;
    if (accepted["TL-MAC-001"] === undefined) throw new Error("Leave it alone did not write accepted");
    if (((memory?.["snoozed"] ?? {}) as Record<string, string>)["TL-MAC-001"] !== undefined) throw new Error("the snooze survived the acceptance");
    if (((memory?.["laterCount"] ?? {}) as Record<string, number>)["TL-MAC-001"] !== undefined) throw new Error("the count survived the acceptance");
    const after = (await demoCalls(page)).slice(before);
    if (after.some((c) => FIX_CALLS.includes(c.kind))) throw new Error(`a fix call followed the acceptance: ${JSON.stringify(after)}`);
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "guided-end-chosen" }, async () => {
    await goto(`${DEV}&fix=ok&fix_delay=0&memory=${ACCEPTED_001}`);
    await primary(page, "Let's go");
    await primary(page, "Turn it on");
    await guidedTitle(page, "An update is waiting");
    await link(page, "Do this later");
    await link(page, "Not now");
    await link(page, "Not now");
    await guidedTitle(page, END_PARTIAL);
    await assertNoCalmTitle(page);
    const labels = (await page.locator(".guided-end-group:not(.guided-next) .guided-end-label").allTextContents()).map((t) => t.trim());
    const at = labels.indexOf(END_CHOSEN);
    if (at < 0) throw new Error(`no "${END_CHOSEN}" group: ${JSON.stringify(labels)}`);
    if (labels.indexOf("In the full version") > at) throw new Error(`the chosen group comes before the locked one: ${JSON.stringify(labels)}`);
    const leftAloneAt = labels.indexOf("Things I left alone");
    if (leftAloneAt >= 0 && leftAloneAt < at) throw new Error(`the chosen group comes after the left-alone one: ${JSON.stringify(labels)}`);
    const group = page.locator("section[aria-labelledby='guided-end-accepted']");
    await group.getByRole("button", { name: `${DISK_HEADLINE} Details` }).waitFor({ timeout: STEP_TIMEOUT });
    const nextHeadline = (await page.locator(".guided-next-headline").textContent())?.trim();
    if (nextHeadline === DISK_HEADLINE) throw new Error("the rule left alone became the next card");
    await assertEndScreen(page, { label: "Show me where", cue: "high" });
  });
  await visit({ name: "guided-end-nothing-left" }, async () => {
    await goto(`reset=1&fixture=hardened&fail=001&onboarded=1&delay=0&memory=${ACCEPTED_001}`);
    await guidedTitle(page, END_NOTHING_LEFT);
    await assertNoCalmTitle(page);
    await page.getByText(END_NEXT_TIME, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    const group = page.locator("section[aria-labelledby='guided-end-accepted']");
    if ((await group.locator(".guided-end-row").count()) !== 1) throw new Error("the chosen group holds one row");
    await assertEndScreen(page, null);
  });
  await visit({ name: "finding-detail-offer" }, async () => {
    await goto(`${DEV}&guided=0`);
    await runCheckUp(page);
    await openCard(page, DISK_FINDING);
    await heading(page, "How to fix it", 2);
    const offer = page.locator(".accept-offer");
    await offer.getByText(ACCEPT_OFFER, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await offer.getByRole("button", { name: ACCEPT_LINK }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".accept-strip").count()) !== 0) throw new Error("the strip is drawn before any choice");
    const fix = await page.locator("section").filter({ has: page.getByRole("heading", { name: "How to fix it" }) }).first().boundingBox();
    const box = await offer.boundingBox();
    if (fix === null || box === null || box.y < fix.y + fix.height) throw new Error("the offer sits under the fix card");
  });
  await visit({ name: "finding-detail-left-alone" }, async () => {
    await goto(`${DEV}&guided=0&memory=${ACCEPTED_001}`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await openCard(page, DISK_FINDING);
    const strip = page.locator(".accept-strip[role='status']");
    await strip.getByText(ACCEPT_STRIP, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await strip.getByRole("button", { name: ACCEPT_UNDO }).waitFor({ timeout: STEP_TIMEOUT });
    const pill = (await page.locator(".detail-meta .status-left-alone").textContent())?.trim();
    if (pill !== ACCEPT_PILL) throw new Error(`the pill reads "${pill}"`);
    if ((await page.getByRole("heading", { name: "How to fix it" }).count()) !== 0) throw new Error("the fix card is drawn while left alone");
    if ((await page.locator(".lock").count()) !== 0) throw new Error("the lock is drawn while left alone");
    await page.locator(".ai-card").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".recheck").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".accept-offer").count()) !== 0) throw new Error("the offer is drawn while left alone");
    await assertNoUrlRecorded(page);
  });
  // The shot above keeps the strip; the undo gets its own visit so the capture shows the state it asserts.
  await visit({ name: "finding-detail-ask-again" }, async () => {
    await goto(`${DEV}&guided=0&memory=${ACCEPTED_001}`);
    await runCheckUp(page);
    await nav(page, "Findings");
    await openCard(page, DISK_FINDING);
    const strip = page.locator(".accept-strip[role='status']");
    await strip.getByRole("button", { name: ACCEPT_UNDO }).click();
    await heading(page, "How to fix it", 2);
    if ((await page.locator(".accept-strip").count()) !== 0) throw new Error("the strip stayed after Ask me again");
    await page.locator(".accept-offer").waitFor({ timeout: STEP_TIMEOUT });
    const memory = await guidedMemory(page);
    if (((memory?.["accepted"] ?? {}) as Record<string, string>)["TL-MAC-001"] !== undefined) throw new Error("Ask me again did not clear the entry");
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "findings-left-alone-pill" }, async () => {
    await goto(`${DEV}&guided=0&memory=${ACCEPTED_001}`);
    await runCheckUp(page);
    const tile = (await page.locator(".grid-stats li").filter({ hasText: "Needs fixing" }).locator("b").textContent())?.trim();
    await nav(page, "Findings");
    const group = page.locator("section[aria-labelledby='group-needs-fixing']");
    await group.waitFor({ timeout: STEP_TIMEOUT });
    const cards = group.locator(".finding-card");
    const last = cards.last();
    if ((await last.getAttribute("data-rule-id")) !== "TL-MAC-001") throw new Error("the rule left alone is not last in Needs fixing");
    const pill = (await last.locator(".badge-left-alone").textContent())?.trim();
    if (pill !== ACCEPT_PILL) throw new Error(`the card pill reads "${pill}"`);
    if ((await last.locator(".badge-rank").count()) !== 0) throw new Error("the rule left alone carries an AI rank");
    const count = (await group.locator(".count-inline").textContent())?.trim();
    if (count !== String(await cards.count())) throw new Error(`the group count reads ${count} over ${await cards.count()} cards`);
    if (count !== tile) throw new Error(`Findings counts ${count} and the Overview tile ${tile}`);
    const text = (await page.locator(".findings").textContent()) ?? "";
    if (/accept/i.test(text)) throw new Error("the word accept reached the Findings screen");
  });
  await visit({ name: "overview-chosen-line" }, async () => {
    await goto(`${DEV}&guided=0&provider=chatgpt&ai=available&memory=${ACCEPTED_001}`);
    await runCheckUp(page);
    const line = (await page.locator(".score-chosen").textContent())?.trim();
    if (line !== CHOSEN_LINE_ONE) throw new Error(`the score line reads "${line}"`);
    const next = page.locator("section[aria-labelledby='next-fixes']");
    await next.waitFor({ timeout: STEP_TIMEOUT });
    if ((await next.locator('[data-rule-id="TL-MAC-001"]').count()) !== 0) throw new Error("Next three fixes proposes the rule left alone");
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='ready']").waitFor({ timeout: STEP_TIMEOUT });
    const body = page.locator(".suggested-order");
    await body.waitFor({ timeout: STEP_TIMEOUT });
    if ((await body.locator('[data-rule-id="TL-MAC-001"]').count()) !== 0) throw new Error("the suggested order lists the rule left alone");
    if ((await body.locator("[data-rule-id]").count()) === 0) throw new Error("the suggested order is empty");
    await assertNoUrlRecorded(page);
  });
}

/** The chat's class names (docs/DESIGN-CHAT-UI.md section 2); the walk reads nothing the model wrote. */
/* Wide windows (iteration 5): the guided column is centred, the expert content fills the width and nothing scrolls sideways. */
type WideKind = "guided" | "chat" | "expert";
const WIDE = { width: 1512, height: 900 } as const;
const WIDE_END = { width: 1800, height: 1000 } as const;

async function assertWide(page: Page, width: number, kind: WideKind): Promise<void> {
  // The spiral's drift ends first, so every box is at rest when it is read.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  await settle(page);
  const viewport = page.viewportSize();
  if (viewport === null || viewport.width !== width) throw new Error(`the viewport is ${viewport?.width} px wide, expected ${width}`);
  const docWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  if (docWidth > width) throw new Error(`the document scrolls sideways: ${docWidth} px against ${width} px`);
  const overflow = await page.locator(".content").first().evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  if (overflow.scroll > overflow.client + 1) throw new Error(`.content scrolls sideways: ${overflow.scroll} px against ${overflow.client} px`);
  const box = async (selector: string) => {
    const b = await page.locator(selector).first().boundingBox();
    if (b === null) throw new Error(`no ${selector} at ${width} px wide`);
    return b;
  };
  if (kind === "expert") {
    await assertWideExpert(page, width, box);
    return;
  }
  // The column centres in the area right of the 220 px sidebar (DESIGN-ITERATION-5 section 5); the pre-onboarding welcome has none, so it centres in the window.
  const guided = await box("main.guided");
  const sidebarWidth = (await page.locator("aside.sidebar").count()) === 0 ? 0 : 220;
  const want = sidebarWidth + (width - sidebarWidth - guided.width) / 2;
  if (Math.abs(guided.x - want) > 2) throw new Error(`the column's left edge is at ${guided.x} px, expected ${want} at ${width} px wide`);
  if (kind !== "chat") return;
  // The composer and the foot share the column's box, so the field never drifts from the transcript.
  for (const selector of [".chat-foot", ".chat-composer"]) {
    const b = await box(selector);
    if (Math.abs(b.x - guided.x) > 1 || Math.abs(b.width - guided.width) > 1) throw new Error(`${selector} sits at ${b.x}+${b.width} px, the column at ${guided.x}+${guided.width} px`);
  }
}

/** The expert grid and list fill the screen minus its padding; a finding's cards and the Settings sections keep the measure, the finding page centred in the area right of the sidebar. */
async function assertWideExpert(page: Page, width: number, box: (selector: string) => Promise<{ x: number; width: number }>): Promise<void> {
  const sidebar = await box("aside.sidebar");
  const screen = await box(".screen");
  const areaX = sidebar.x + sidebar.width;
  // A finding has no page head since its Back moved to the strip (iteration 5 section 7); every other expert screen's head ends at the window's edge.
  if ((await page.locator(".expert-head").count()) !== 0) {
    const head = await box(".expert-head");
    if (Math.abs(head.x + head.width - width) > 2) throw new Error(`the page head ends at ${head.x + head.width} px at ${width} px wide`);
  }
  const pad = await page.locator(".screen").first().evaluate((el) => ({ left: parseFloat(getComputedStyle(el).paddingLeft), right: parseFloat(getComputedStyle(el).paddingRight) }));
  const innerX = screen.x + pad.left;
  const innerWidth = screen.width - pad.left - pad.right;
  const measured = async (screenSelector: string, rows: string, what: string) => {
    const measure = await page.locator(screenSelector).evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue("--expert-measure")));
    if (!(measure > 0)) throw new Error(`${what} has no --expert-measure`);
    const boxes = page.locator(rows);
    const count = await boxes.count();
    if (count === 0) throw new Error(`${what} has no ${rows}`);
    for (let i = 0; i < count; i += 1) {
      const b = await boxes.nth(i).boundingBox();
      if (b === null) continue;
      if (Math.abs(b.x - innerX) > 2) throw new Error(`${what}: a box starts at ${b.x} px, the screen's content at ${innerX} px`);
      if (b.width > measure + 1) throw new Error(`${what}: a box is ${b.width} px wide, over the ${measure} px measure`);
    }
  };
  if ((await page.locator(".screen.detail").count()) !== 0) {
    const want = areaX + (width - areaX - screen.width) / 2;
    if (Math.abs(screen.x - want) > 2) throw new Error(`the finding page starts at ${screen.x} px, expected ${want} centred right of the sidebar at ${width} px wide`);
    await measured(".screen.detail", ".detail > .card, .detail > .ai-card-host, .detail > .accept-strip", "the finding page");
    return;
  }
  if (Math.abs(screen.x - areaX) > 2) throw new Error(`the screen starts at ${screen.x} px, the sidebar ends at ${areaX} px`);
  if (Math.abs(screen.x + screen.width - width) > 2) throw new Error(`the screen ends at ${screen.x + screen.width} px at ${width} px wide`);
  if ((await page.locator(".screen.settings").count()) !== 0) {
    await measured(".screen.settings", ".settings-section", "Settings");
    return;
  }
  const inner = await box(".expert-grid, .findings-layout");
  if (Math.abs(inner.x - innerX) > 2 || Math.abs(inner.width - innerWidth) > 2) throw new Error(`the content box sits at ${inner.x}+${inner.width} px, the screen's content at ${innerX}+${innerWidth} px at ${width} px wide`);
}

const CHAT_PLACEHOLDER = "Ask me, or tell me what to do.";
const CHAT_GUARD = "I can't read file paths or instructions. Say it in words.";
const CHAT_COULD_NOT_USE = "I couldn't use that answer. Try asking another way.";
const CHAT_TOO_LONG = "Too much for this Mac in one go. Ask a shorter question.";
const CHAT_OUTSIDE = "That's outside what the check-up covers.";
const CHAT_STILL_WAITING = "Still waiting for ChatGPT.";
const CHAT_HOME_SWITCH = "Start with the chat when my AI is connected";
const CHAT_WATCH_PRIMARY = "See what to do";
const CHAT_WATCH_LINK = "This is fine, I know it";
/** CHAT.busyExplain as reworded for the busy pass; the regex covers the brief's and the counter's wording ("One moment, ..." or "One moment. ..."). */
const CHAT_BUSY_EXPLAIN = /^One moment[.,]/;
const LATER_FLASH = "OK, I'll remind you another day.";

/** The chat's composer field: the textarea labelled Message. */
function composer(page: Page) {
  return page.locator(".chat-composer textarea");
}

async function sendText(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await composer(page).press("Enter");
}

async function chip(page: Page, label: string): Promise<void> {
  await page.locator("button.chat-chip").filter({ hasText: new RegExp(`^${label.replace(/[?]/g, "\\?")}$`) }).click();
}

/** A card of the given kind in the transcript; the newest when several exist. */
function card(page: Page, kind?: string) {
  return page.locator(kind === undefined ? ".chat-card" : `.chat-card[data-kind="${kind}"]`).last();
}

/** No empty block inside a card: the gap after its list, before the primary or the card's bottom edge, is at most the primary's 16 px margin plus the card's 20 px padding. */
async function assertCardGaps(page: Page, selector: string): Promise<void> {
  const gaps = await page.locator(selector).last().evaluate((el) => {
    const list = el.querySelector(":scope > ul.guided-list");
    if (list === null) return null;
    const next = list.nextElementSibling;
    const listBottom = list.getBoundingClientRect().bottom;
    return { after: Math.round((next === null ? el.getBoundingClientRect().bottom : next.getBoundingClientRect().top) - listBottom), toEdge: next === null };
  });
  if (gaps === null) throw new Error(`${selector} draws no list to measure`);
  if (gaps.after > (gaps.toEdge ? 24 : 20)) throw new Error(`an empty block of ${gaps.after}px sits after the list in ${selector}`);
}

/**
 * Every chat shot: at most one primary and one link per card; exactly `primaries` primaries inside the transcript (one while a
 * card is idle, none while it works); none in the composer; every model block carries its hidden provider mark and no badge; one live region on the page, the
 * status element outside the transcript; the newest primary above the 600 px fold; activity rows each with a state word and at most
 * one running, and no spinner beside the word "your password"; a model line only inside the investigation message and with its
 * badge; a signal id only as a watch command's argument and a write-up save as a length; `calls` chat calls recorded; never a URL or a path.
 */
async function assertChatScreen(page: Page, options: { primaries?: number; calls?: number; fold?: boolean } = {}): Promise<void> {
  const cards = page.locator(".chat-card");
  for (let i = 0; i < (await cards.count()); i += 1) {
    const c = cards.nth(i);
    if ((await c.locator(".button-primary").count()) > 1) throw new Error(`card ${i} draws more than one primary`);
    if ((await c.locator(".guided-link").count()) > 1) throw new Error(`card ${i} draws more than one link`);
  }
  const want = options.primaries ?? 1;
  const primaries = await page.locator(".chat .button-primary").count();
  if (primaries !== want) throw new Error(`expected ${want} primary button(s) in the transcript, found ${primaries}`);
  if ((await page.locator(".chat-composer .button-primary").count()) !== 0) throw new Error("the composer draws a primary");
  // No model block carries a badge; each holds the hidden provider mark from its first frame (owner decision, 2026-10-18).
  await assertModelMark(page);
  // The licence key and passphrase form errors inside a card are the two assertive exceptions (DESIGN-CHAT-UI "Anatomy").
  const live = page.locator('[aria-live]:not([aria-live="off"]), [role="status"], [role="log"], [role="alert"]:not(.chat-card .notice)');
  if ((await live.count()) !== 1) throw new Error(`expected one live region, found ${await live.count()}`);
  if ((await live.first().getAttribute("class"))?.includes("chat-status") !== true) throw new Error("the one live region is not the chat status element");
  if ((await page.locator(".chat .chat-status").count()) !== 0) throw new Error("the status element sits inside the transcript");
  const size = page.viewportSize();
  if (options.fold !== false && primaries > 0 && size !== null && size.height <= MIN_HEIGHT) await assertAboveFold(page.locator(".chat .button-primary").last(), "the newest card's primary");
  const rows = page.locator(".chat-activity-row");
  if ((await rows.locator('[data-state="running"]').count()) > 1 || (await page.locator('.chat-activity-row[data-state="running"]').count()) > 1) throw new Error("more than one activity row is running");
  for (let i = 0; i < (await rows.count()); i += 1) {
    const row = rows.nth(i);
    const word = (await row.locator(".activity-word").textContent())?.trim() ?? "";
    if (word.length === 0) throw new Error(`activity row ${i} has no state word`);
    if (word === "your password" && (await row.locator(".spin").count()) !== 0) throw new Error("a spinner turns beside the word your password");
  }
  // DESIGN-AGENT 2b: the judge's grey line draws only inside the investigation message, with no badge, never inside a card.
  if ((await page.locator(".chat-card p.guided-model-line").count()) !== 0) throw new Error("a model line sits inside a card");
  const modelLines = page.locator("p.guided-model-line");
  if ((await modelLines.count()) !== (await page.locator('.chat-app[data-label="round"] p.guided-model-line').count())) throw new Error("a model line sits outside the investigation message");
  // The recorded calls: a signal id travels only as a watch command's argument, a chat prompt never carries one, and a saved write-up is a length.
  for (const c of await demoCalls(page)) {
    const prompt = (c as { prompt?: string }).prompt;
    if (c.kind === "watch_investigate" && !(typeof c.arg === "string" && c.arg.startsWith("sig."))) throw new Error(`watch_investigate recorded without a signal id: ${JSON.stringify(c)}`);
    if (c.kind === "chat" && JSON.stringify(c).includes("sig.")) throw new Error(`a chat call carries a signal id: ${JSON.stringify(c)}`);
    if (c.kind === "writeup_save" && (typeof c.arg !== "number" || prompt !== undefined)) throw new Error(`writeup_save recorded more than a length: ${JSON.stringify(c)}`);
    if (/\/Users\/|\.txt/.test(JSON.stringify(c))) throw new Error(`a path was recorded: ${JSON.stringify(c)}`);
  }
  if (options.calls !== undefined) {
    const chatCalls = (await demoCalls(page)).filter((c) => c.kind === "chat").length;
    if (chatCalls !== options.calls) throw new Error(`expected ${options.calls} chat call(s), recorded ${chatCalls}`);
  }
  await assertNoUrlRecorded(page);
}

/** The newest model block from `provider` has text and finished: no caret, no badge. */
async function modelReady(page: Page, provider: string = "chatgpt"): Promise<void> {
  await page.locator(`.guided-model[data-provider="${provider}"] .model-text`).filter({ hasText: /\S/ }).last().waitFor({ timeout: STEP_TIMEOUT });
  await page.locator(".guided-model .caret").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
  await assertModelMark(page);
}

/** What one evaluate reads right after Enter, with no waitFor (the first-paint invariants 1 and 2). */
interface FirstFrame {
  readonly persons: number;
  readonly carets: number;
  readonly writing: string | null;
  readonly stop: boolean;
  readonly dataWriting: string | null;
  readonly breathe: string;
  readonly opening: boolean;
}

async function firstFrame(page: Page): Promise<FirstFrame> {
  // Inline arrows only: tsx names a const function and the page has no __name helper.
  return page.evaluate(() => {
    const band = document.querySelector('[data-testid="hero-spiral"]');
    const svg = band?.querySelector("svg") ?? null;
    const exchange = document.querySelector(".chat .chat-exchange");
    return {
      persons: document.querySelectorAll(".chat-person").length,
      carets: document.querySelectorAll(".guided-model .caret").length,
      writing: document.querySelector(".guided-model p.chat-meta.chat-writing")?.textContent ?? null,
      stop: [...document.querySelectorAll(".chat-composer button")].some((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === "Stop"),
      dataWriting: band?.getAttribute("data-writing") ?? null,
      breathe: svg === null ? "none" : getComputedStyle(svg).animationName,
      opening: exchange?.firstElementChild?.matches('.chat-app[data-label="opening"]') === true,
    };
  });
}

/** The bubble, the block with its caret, the visible Writing line, Stop, the breath and the opening at the top, all in the same frame. */
function assertFirstFrame(frame: FirstFrame): void {
  if (frame.persons !== 1) throw new Error(`expected the person's bubble in the first frame, found ${frame.persons}`);
  if (frame.carets !== 1) throw new Error(`expected one caret in the first frame, found ${frame.carets}`);
  if (frame.writing !== "Writing") throw new Error(`the Writing line is missing in the first frame (${String(frame.writing)})`);
  if (!frame.stop) throw new Error("Stop is missing in the first frame");
  if (frame.dataWriting !== "true") throw new Error("the spiral's writing flag is not up in the first frame");
  if (frame.breathe !== "spiral-breathe") throw new Error(`the spiral does not breathe in the first frame (${frame.breathe})`);
  if (!frame.opening) throw new Error("the opening is not the first exchange");
}

/** After a detour and back mid-turn (D2): the opening first; the person turn kept, read "Stopped when you left." with "Send again"; no block, no Stop. */
async function assertRoundTrip(page: Page, question: string): Promise<void> {
  if (!(await firstFrame(page)).opening) throw new Error("the opening is not the first exchange after the round trip");
  const persons = page.locator(".chat-person");
  if ((await persons.count()) !== 1) throw new Error(`expected the one person turn after the round trip, found ${await persons.count()}`);
  if ((await persons.first().textContent())?.trim() !== question) throw new Error("the person turn lost its words over the round trip");
  if ((await page.locator(".chat-person-turn p.chat-meta.chat-person-meta").filter({ hasText: /^Stopped when you left\.$/ }).count()) !== 1) throw new Error("the turn left mid-flight does not read the detour line");
  if ((await page.locator(".chat-person-turn p.chat-meta.chat-person-meta").filter({ hasText: /^Stopped\.$/ }).count()) !== 0) throw new Error("the detour was pinned on the person as Stopped.");
  await page.locator(".chat-person-turn button.chat-chip").filter({ hasText: /^Send again$/ }).waitFor({ timeout: STEP_TIMEOUT });
  if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a model block survived the round trip");
  if ((await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).count()) !== 0) throw new Error("Stop survived the round trip");
}

/** The chat home (docs/DESIGN-CHAT.md section 8, docs/DESIGN-CHAT-UI.md section 7), light and dark, both sizes, axe on all. */
export async function walkChat(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  // Base C: ChatGPT connected and remembered as available, so the chat is the home as the paced scan lands; pace=0 collapses every timer.
  const stored = encodeURIComponent(JSON.stringify({ version: 1, aiLastAvailable: { provider: "chatgpt", at: new Date().toISOString() } }));
  const C = `reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available&memory=${stored}`;
  const C_LICENSED = `${C}&licensed=1`;
  const goto = async (query: string, options: { reducedMotion?: boolean; paced?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: options.reducedMotion === true ? "reduce" : "no-preference" });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
  };
  const opening = async (query: string, options: { reducedMotion?: boolean; paced?: boolean } = {}) => {
    await goto(query, options);
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat-headline").first().waitFor({ timeout: STEP_TIMEOUT });
  };

  await visit({ name: "chat-opening" }, async () => {
    await opening(C);
    // The dev machine has a critical step, so the opening is the urgent variant: the line, the urgent card live, three chips (iteration 5 section 2: Do it for me, the list, Write this up).
    await page.locator(".chat-headline").filter({ hasText: /I found \d+ things to fix\./ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat .guided-urgent").filter({ hasText: "One of these is urgent." }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the opening draws a model block with no brief on disk");
    if ((await page.locator("button.chat-chip").count()) !== 3) throw new Error(`expected three chips on the urgent opening, found ${await page.locator("button.chat-chip").count()}`);
    if ((await page.locator("button.chat-chip").filter({ hasText: /^Do it for me$/ }).count()) !== 1) throw new Error("the opening does not offer Do it for me");
    if ((await page.locator("button.chat-chip").filter({ hasText: "What is urgent?" }).count()) !== 0) throw new Error("the urgent opening still offers the urgent chip");
    if ((await composer(page).getAttribute("placeholder")) !== CHAT_PLACEHOLDER) throw new Error("the composer placeholder is wrong");
    // The strip holds no link and no icon control; the sidebar is the way around, and the chat home is a root, so no Back.
    if ((await page.locator(".guided-strip .guided-strip-link").count()) !== 0) throw new Error("the strip holds a link");
    if ((await page.locator(".guided-strip .icon-button").count()) !== 0) throw new Error("the strip holds an icon-only control");
    if ((await page.locator("aside.sidebar nav[aria-label='Main']").count()) !== 1) throw new Error("the chat draws no sidebar");
    if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the chat home draws Back on a root");
    // The opening is read from its headline: on the short window the log parks at the top, so the first headline sits fully inside it.
    const log = await page.locator(".chat").boundingBox();
    const headline = await page.locator(".chat-headline").first().boundingBox();
    if (log === null || headline === null || headline.y < log.y || headline.y + headline.height > log.y + log.height) throw new Error(`the opening's headline is clipped by the log: ${JSON.stringify(headline)} in ${JSON.stringify(log)}`);
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-opening-since" }, async () => {
    await opening(`${C}&since=1`);
    await page.locator(".chat").getByText("Since last time.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  /* AI presence region (DESIGN-AI-PRESENCE moment 4 as the chat carries it): the plan reading under the opening and the step line under a card's link. */
  await visit({ name: "chat-opening-brief" }, async () => {
    await opening(`${C}&brief=canned`);
    const block = page.locator('.chat-app[data-label="opening"] + .guided-model');
    await block.waitFor({ timeout: STEP_TIMEOUT });
    if ((await block.getAttribute("data-provider")) !== "chatgpt") throw new Error("the opening's reading is not from ChatGPT");
    if ((await page.locator(".guided-model").count()) !== 2) throw new Error(`expected the reading and the live card's line, found ${await page.locator(".guided-model").count()} model blocks`);
    await assertCheckupCalls(page, ["plan"]);
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-card-step-line" }, async () => {
    const line = card(page).locator(".chat-step-line");
    await line.waitFor({ timeout: STEP_TIMEOUT });
    if ((await line.getAttribute("data-provider")) !== "chatgpt") throw new Error("the step line is not from ChatGPT");
    const placed = await page.evaluate(() => {
      const c = document.querySelector('.chat-card[data-live="true"]');
      const model = c?.querySelector(".chat-step-line") ?? null;
      const primary = c?.querySelector(".chat-card-primary") ?? null;
      const link = c?.querySelector(".guided-link") ?? null;
      const explain = c?.querySelector(".guided-explain") ?? null;
      if (model === null || primary === null) return "missing";
      const afterPrimary = (primary.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      const afterLink = link === null || (link.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      const beforeExplain = explain === null || (model.compareDocumentPosition(explain) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      return afterPrimary && afterLink && beforeExplain ? "ok" : "misplaced";
    });
    if (placed !== "ok") throw new Error(`the step line is ${placed}: it belongs under the link and before the disclosure`);
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-opening-nothing" }, async () => {
    await opening(`reset=1&fixture=hardened&onboarded=1&delay=0&provider=chatgpt&ai=available&memory=${stored}`);
    await page.locator(".chat-headline").filter({ hasText: "Nothing needs fixing." }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.chat-chip").count()) !== 3) throw new Error("the empty opening offers three chips (DESIGN-JOURNAL section 5 adds \"What did you check?\")");
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-opening-free" }, async () => {
    // No licence: the composer is present and enabled; the lock concerns fixes only (owner decision 2026-10-17).
    await opening(C);
    if (await composer(page).isDisabled()) throw new Error("the free version's composer is disabled");
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 0) throw new Error("the opening draws a licence field");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-reduced-motion", volatile: true }, async () => {
    // A held turn under reduced motion: the caret does not blink and the spiral does not breathe.
    await opening(`${C}&chat_first_partial=60000`, { reducedMotion: true });
    await sendText(page, "Why does the disk matter?");
    await page.locator(".guided-model .caret").waitFor({ timeout: STEP_TIMEOUT });
    const caret = await page.locator(".guided-model .caret").evaluate((el) => getComputedStyle(el).animationName);
    if (caret !== "none") throw new Error(`the caret animates under reduced motion (${caret})`);
    const spiral = await page.locator("[data-testid=hero-spiral] svg").evaluate((el) => ({ name: getComputedStyle(el).animationName, duration: getComputedStyle(el).animationDuration }));
    if (!(spiral.name === "none" || parseFloat(spiral.duration) < 0.01)) throw new Error(`the spiral breathes under reduced motion (${spiral.name} ${spiral.duration})`);
    await assertChatScreen(page, { calls: 1 });
    await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).click();
  });
  await visit({ name: "chat-explain-open", volatile: true }, async () => {
    // The Explain disclosure open on the live card adds no live region inside the log.
    await opening(C);
    await card(page).locator(".guided-explain summary").click();
    await page.locator(".chat-card .guided-explain-body").waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-failed-then-next" }, async () => {
    // Unlicensed, so the firewall is a single free fix: a failed card loses its primary when the next card lands, one primary in the transcript.
    await opening(`${C}&fix=command_failed&fix_delay=0`);
    await chip(page, "Show me the list");
    await page.locator(".chat .guided-end-row").filter({ hasText: "The firewall is off" }).click();
    await card(page, "fix").getByRole("button", { name: "Turn it on" }).click();
    await page.locator('.chat-card[data-state="failed"]').waitFor({ timeout: STEP_TIMEOUT });
    await chip(page, "What's next?");
    await page.locator('.chat-card[data-live="true"]').waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-dev-calls" }, async () => {
    await opening(`${C}&dev=1`);
    await page.locator(".chat-foot").getByText("Calls this check-up: 0", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-strip" }, async () => {
    // The Check-up row enters the walk-through at the first undone step; the row is a root, so no Back.
    await opening(C);
    await nav(page, "Check-up");
    await page.locator(".guided-progress").waitFor({ timeout: STEP_TIMEOUT });
    await assertGuidedScreen(page);
    if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the walk reached from a row draws Back on a root");
    await page.locator("aside.sidebar button.nav-row[aria-current='page']").filter({ hasText: /^Check-up$/ }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "guided-strip-step-by-step" }, async () => {
    await nav(page, "Chat");
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    // The opening and its live card land an effect after the screen mounts.
    await page.locator(".chat-headline").first().waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat .button-primary").first().waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "finding-back-from-chat", volatile: true }, async () => {
    // A finding opened from a chat card's Details: the strip's Back names the chat, and the transcript is there on return.
    await opening(`${C}&chat_reply=cannot`);
    await sendText(page, "Why can't you switch the guard back on?");
    await modelReady(page);
    await card(page, "details").getByRole("button", { name: "Details" }).click();
    await page.locator("main.screen-host .detail").waitFor({ timeout: STEP_TIMEOUT });
    const label = await page.locator("header.title-strip button.toolbar-back").getAttribute("aria-label");
    if (label !== "Back to Chat") throw new Error(`the finding's Back reads "${label}"`);
    if ((await page.locator("main .toolbar-back").count()) !== 0) throw new Error("the finding draws a Back of its own in the page head");
    await back(page);
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    // Back lands focus on the chat's heading, never on body.
    const focusedTag = await page.evaluate(() => `${document.activeElement?.tagName ?? ""}.${document.activeElement?.className ?? ""}`);
    if (!/^H1\./.test(focusedTag)) throw new Error(`focus after Back is on ${focusedTag}, not the chat's heading`);
    if ((await page.locator(".chat-person").count()) !== 1) throw new Error("the person turn did not survive the detour");
    if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the chat home draws Back after the return");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-batch-card" }, async () => {
    await opening(C_LICENSED);
    await chip(page, "Do it for me");
    await card(page, "batch").waitFor({ timeout: STEP_TIMEOUT });
    await card(page, "batch").getByRole("button", { name: "Fix these for me" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-activity-batch", volatile: true }, async () => {
    // The admin block is one row that holds "your password" with the key icon, no spinner, until macOS answers.
    await opening(`${C_LICENSED}&fix_delay=60000`);
    await chip(page, "Do it for me");
    await card(page, "batch").getByRole("button", { name: "Fix these for me" }).click();
    // The preparing row runs for a moment first, so the wait is on the fixing row.
    const running = page.locator('.chat-activity-row[data-state="running"][data-activity="fixing"]');
    await running.waitFor({ timeout: STEP_TIMEOUT });
    const word = (await running.locator(".activity-word").textContent())?.trim();
    if (word !== "your password") throw new Error(`the running row reads "${word}"`);
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-activity-done" }, async () => {
    await opening(`${C_LICENSED}&fix_delay=0`);
    await chip(page, "Do it for me");
    await card(page, "batch").getByRole("button", { name: "Fix these for me" }).click();
    await page.locator(".chat").getByText(/Done\. \d+ things fixed\./).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-activity-row[data-state="running"]').count()) !== 0) throw new Error("a row still runs after the batch settled");
    await assertCardGaps(page, '.chat-card[data-kind="batch"]');
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-activity-failed" }, async () => {
    await opening(`${C_LICENSED}&fix_delay=0&batch=partial`);
    await chip(page, "Do it for me");
    await card(page, "batch").getByRole("button", { name: "Fix these for me" }).click();
    await page.locator(".chat").getByText(/\d+ of \d+ fixed\./).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-activity-row[data-state="running"]').count()) !== 0) throw new Error("a row still runs after the partial batch settled");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-whats-next-after-batch" }, async () => {
    // Owner report (2026-10-18): after a partial batch, "What's next?" brought the same batch card back. It offers the failed item's show step, the one the card promised, first.
    await opening(`${C_LICENSED}&fix_delay=0&batch=partial`);
    await chip(page, "Do it for me");
    const batch = card(page, "batch");
    await batch.getByRole("button", { name: "Fix these for me" }).click();
    await page.locator(".chat").getByText(/\d+ of \d+ fixed\./).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-activity-row[data-state="running"]').count()) !== 0) throw new Error("a row still runs after the partial batch settled");
    const rowsBefore = await batch.locator(".guided-row").count();
    if (rowsBefore === 0) throw new Error("the settled batch card draws no rows");
    await chip(page, "What's next?");
    const newest = card(page);
    await newest.waitFor({ timeout: STEP_TIMEOUT });
    if ((await newest.getAttribute("data-kind")) === "batch") throw new Error("What's next? offered the batch again");
    if ((await newest.getAttribute("data-kind")) !== "show") throw new Error("What's next? did not offer the failed item's show step first");
    const headline = ((await newest.locator(".chat-headline").textContent()) ?? "").trim();
    if (headline.startsWith("I can fix")) throw new Error(`What's next? offered the batch's headline again: "${headline}"`);
    if (!headline.startsWith("Anyone nearby can send you files")) throw new Error(`the show step offered is not the failed item's: "${headline}"`);
    if ((await page.locator('.chat-card[data-kind="batch"]').count()) !== 1) throw new Error("a second batch card landed");
    if ((await page.locator('.chat-card[data-kind="batch"] .guided-row').count()) !== rowsBefore) throw new Error("the settled batch card lost its rows");
    if ((await page.locator('.chat-app[data-label="end"]').count()) !== 0) throw new Error("the chat ended with steps still open");
    await assertChatScreen(page, { calls: 0 });
  });
  /* Iteration 5 section 8 (P8): the recipe card. Selectors per the P8 plan: data-recipe on the batch card, ul.guided-list.recipe-list, .chat-recipe-rest. */
  const RECIPE_CARD = '.chat-card[data-kind="batch"][data-recipe="true"]';
  const RECIPE_TITLE = "I can fix these now.";
  const RECIPE_REST = "The rest come one at a time.";
  const recipeBoxes = () => page.locator(`${RECIPE_CARD} ul.recipe-list input[type="checkbox"]`);
  const checkedCount = async () => {
    const boxes = recipeBoxes();
    let checked = 0;
    for (let i = 0; i < (await boxes.count()); i += 1) if (await boxes.nth(i).isChecked()) checked += 1;
    return checked;
  };
  await visit({ name: "chat-recipe-card" }, async () => {
    // The chip: the walk message with its progress line, then the recipe card live with every batchable row ticked; no model call and nothing previewed before the tap.
    await opening(C_LICENSED);
    if ((await page.locator("button.chat-chip").count()) !== 3) throw new Error(`expected three chips before the tap, found ${await page.locator("button.chat-chip").count()}`);
    await chip(page, "Do it for me");
    const recipe = page.locator(RECIPE_CARD).last();
    await recipe.waitFor({ timeout: STEP_TIMEOUT });
    if ((await recipe.getAttribute("data-live")) !== "true") throw new Error("the recipe card is not the live card");
    const headline = ((await recipe.locator(".chat-headline").textContent()) ?? "").trim();
    if (headline !== RECIPE_TITLE) throw new Error(`the recipe card's headline reads "${headline}"`);
    const rows = await recipe.locator("ul.recipe-list > li").count();
    if (rows === 0 || (await recipeBoxes().count()) !== rows) throw new Error(`expected one checkbox per row, found ${await recipeBoxes().count()} for ${rows} rows`);
    if ((await checkedCount()) !== rows) throw new Error("the chip's recipe does not tick every row");
    const text = (await recipe.textContent()) ?? "";
    if (/\b(policy|command)\b/i.test(text)) throw new Error("the recipe card says policy or command");
    if (text.includes("TL-MAC-")) throw new Error("the recipe card shows a rule id");
    await recipe.getByRole("button", { name: "Fix these for me" }).waitFor({ timeout: STEP_TIMEOUT });
    if (((await recipe.locator(".guided-link").textContent()) ?? "").trim() !== "Do these later") throw new Error("the recipe card's link is not Do these later");
    // 022 (a share) is undone on the licensed dev machine, so the foot line is drawn.
    if (((await recipe.locator(".chat-recipe-rest").textContent()) ?? "").trim() !== RECIPE_REST) throw new Error("the recipe card's foot line is missing or reads differently");
    await page.locator(".chat-walk-progress").filter({ hasText: /^0 of \d+ done$/ }).waitFor({ timeout: STEP_TIMEOUT });
    const fixCalls = (await demoCalls(page)).filter((c) => c.kind.startsWith("fix"));
    if (fixCalls.length !== 0) throw new Error(`a fix call was recorded before the tap: ${JSON.stringify(fixCalls)}`);
    if ((await page.locator("button.chat-chip").count()) > 4) throw new Error("more than four chips under the recipe card");
    await assertCardGaps(page, RECIPE_CARD);
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-recipe-partial" }, async () => {
    // Integrator: needs the `recipe` canned reply (demo-explainer.ts): a fix_recipe naming two of the four batch ids plus 022. Typed, so one call; the card follows the model block.
    await opening(`${C_LICENSED}&chat_reply=recipe`);
    await sendText(page, "fix everything");
    await modelReady(page);
    const recipe = page.locator(RECIPE_CARD).last();
    await recipe.waitFor({ timeout: STEP_TIMEOUT });
    const follows = await page.evaluate(() => {
      const block = document.querySelector(".guided-model");
      const c = document.querySelector('.chat-card[data-recipe="true"]');
      return block !== null && c !== null && (block.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    });
    if (!follows) throw new Error("the recipe card does not follow the model block");
    if (((await recipe.locator(".chat-headline").textContent()) ?? "").trim() !== RECIPE_TITLE) throw new Error("the model's recipe card does not carry the authored headline");
    const boxes = await recipeBoxes().count();
    const checked = await checkedCount();
    if (boxes !== 4 || checked !== 2) throw new Error(`expected two of four rows ticked, found ${checked} of ${boxes}`);
    if ((await recipe.locator(".chat-recipe-rest").count()) !== 1) throw new Error("the foot line is missing with 022 named as a later item");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-recipe-later" }, async () => {
    // The tap runs the ticked ids as one batch: one preview with exactly those ids, one apply; the walk then lands the shared folder's own card idle, with no second batch card and no single preview until its primary.
    await opening(`${C_LICENSED}&fix_delay=0`);
    await chip(page, "Do it for me");
    const recipe = page.locator(RECIPE_CARD).last();
    await recipe.waitFor({ timeout: STEP_TIMEOUT });
    const boxes = await recipeBoxes().count();
    // The second row (AirDrop) unticked: the preview carries exactly the three ticked ids, in the card's row order.
    await recipeBoxes().nth(1).click();
    if ((await checkedCount()) !== boxes - 1) throw new Error(`expected ${boxes - 1} ticked rows after one untick, found ${await checkedCount()}`);
    await recipe.getByRole("button", { name: "Fix these for me" }).click();
    await page.locator(".chat").getByText(/^Done\. 3 things fixed\.$/).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-activity-row[data-state="running"]').count()) !== 0) throw new Error("a row still runs after the recipe settled");
    const calls = await demoCalls(page);
    const previews = calls.filter((c) => c.kind === "fixPreviewBatch");
    if (previews.length !== 1) throw new Error(`expected one batch preview, recorded ${previews.length}`);
    const arg = previews[0]?.arg;
    const wanted = ["TL-MAC-002", "TL-MAC-003", "TL-MAC-011"];
    if (JSON.stringify(arg) !== JSON.stringify(wanted)) throw new Error(`the batch preview did not carry the ticked ids ${JSON.stringify(wanted)}: ${JSON.stringify(arg)}`);
    if (calls.filter((c) => c.kind === "fixApplyBatch").length !== 1) throw new Error("expected one batch apply");
    if (calls.some((c) => c.kind === "fixPreview")) throw new Error("a single fix was previewed before its own primary");
    const next = page.locator('.chat-card[data-live="true"]');
    await next.waitFor({ timeout: STEP_TIMEOUT });
    if ((await next.getAttribute("data-kind")) !== "fix") throw new Error(`the card after the recipe is ${await next.getAttribute("data-kind")}, not the shared folder's fix`);
    const headline = ((await next.locator(".chat-headline").textContent()) ?? "").trim();
    if (!headline.startsWith("A shared folder has no password")) throw new Error(`the card after the recipe is not the shared folder: "${headline}"`);
    await next.locator(".chat-card-folder").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-card[data-kind="batch"]').count()) !== 1) throw new Error("a second batch card landed after the recipe");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-recipe-stale" }, async () => {
    // A row whose id left allowed.batch leaves the recipe: the accept grammar on the firewall, its card's primary, then the recipe without that row. No call.
    await opening(C_LICENSED);
    await chip(page, "Do it for me");
    await page.locator(RECIPE_CARD).last().waitFor({ timeout: STEP_TIMEOUT });
    const before = await recipeBoxes().count();
    if (before < 2) throw new Error(`expected at least two recipe rows, found ${before}`);
    await sendText(page, "leave the firewall alone");
    const accept = card(page, "accept");
    await accept.waitFor({ timeout: STEP_TIMEOUT });
    await accept.locator(".button-primary").click();
    await page.locator('.chat-card[data-kind="accept"][data-state="resolved"]').waitFor({ timeout: STEP_TIMEOUT });
    // The accept answer demoted the idle recipe card to a row; the walk's tick promotes it back, else the row is tapped. Integrator: the narrowing must reach the promoted card.
    const recipe = page.locator(`${RECIPE_CARD}[data-live="true"]`).last();
    const promoted = await recipe.waitFor({ timeout: 3000 }).then(() => true, () => false);
    if (!promoted) await page.locator("button.chat-row").filter({ hasText: /^I can fix/ }).last().click();
    await recipe.waitFor({ timeout: STEP_TIMEOUT });
    const after = await recipeBoxes().count();
    if (after !== before - 1) throw new Error(`expected ${before - 1} recipe rows after the accept, found ${after}`);
    if ((await recipe.locator("ul.recipe-list > li").filter({ hasText: "The firewall is off" }).count()) !== 0) throw new Error("the accepted firewall is still a recipe row");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-recipe-unlicensed" }, async () => {
    // No licence: allowed.batch is empty and the free firewall fix is choice-free, so run is empty and the walk's own fix card lands; no recipe card, no checkbox.
    await opening(C);
    await chip(page, "Do it for me");
    await page.locator(".chat-walk-progress").waitFor({ timeout: STEP_TIMEOUT });
    const newest = page.locator('.chat-card[data-live="true"]');
    await newest.waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("ul.recipe-list").count()) !== 0 || (await page.locator(RECIPE_CARD).count()) !== 0) throw new Error("the free version drew a recipe card");
    if ((await newest.getAttribute("data-kind")) !== "fix") throw new Error(`the free walk's first card is ${await newest.getAttribute("data-kind")}, not the firewall fix`);
    const headline = ((await newest.locator(".chat-headline").textContent()) ?? "").trim();
    if (!headline.startsWith("The firewall is off")) throw new Error(`the free walk's first card is not the firewall: "${headline}"`);
    if ((await newest.locator(".button-primary").count()) !== 1) throw new Error("the firewall card does not draw one primary");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-activity-single-admin", volatile: true }, async () => {
    // Unlicensed: the firewall card from the list; one admin row with "your password" and no spinner.
    await opening(`${C}&fix_delay=60000`);
    await chip(page, "Show me the list");
    await page.locator(".chat .guided-end-row").filter({ hasText: "The firewall is off" }).click();
    await card(page, "fix").getByRole("button", { name: "Turn it on" }).click();
    await page.locator('.chat-activity-row[data-state="running"]').waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-lock-card" }, async () => {
    // Unlicensed, the free firewall fix done and the free disk step deferred: the lock card once, with its field and "Not now".
    await opening(`${C}&fix_delay=0`);
    await chip(page, "Show me the list");
    await page.locator(".chat .guided-end-row").filter({ hasText: "The firewall is off" }).click();
    await card(page, "fix").getByRole("button", { name: "Turn it on" }).click();
    await page.locator(".chat").getByText("Done.", { exact: false }).first().waitFor({ timeout: STEP_TIMEOUT });
    // The urgent disk card keeps its primary until it is resolved; only then may the lock card take it.
    if ((await page.locator('.chat-card[data-kind="lock"]').count()) !== 0) throw new Error("the lock card landed while the free disk step was still undone");
    // The two free show steps (the disk, then 010) are deferred in turn; the lock card follows the last one.
    for (let left = 2; left > 0 && (await page.locator('.chat-card[data-kind="lock"]').count()) === 0; left -= 1) {
      await card(page, "show").getByRole("button", { name: "Show me where" }).waitFor({ timeout: STEP_TIMEOUT });
      await card(page, "show").locator(".guided-link").filter({ hasText: "I'll do it later" }).click();
    }
    await card(page, "lock").waitFor({ timeout: STEP_TIMEOUT });
    await card(page, "lock").getByPlaceholder("Paste your licence key").waitFor({ timeout: STEP_TIMEOUT });
    await card(page, "lock").locator(".guided-link").filter({ hasText: "Not now" }).waitFor({ timeout: STEP_TIMEOUT });
    // The locked rows carry no circle (they are not choices) and no empty block sits between them and the primary.
    if ((await card(page, "lock").locator(".guided-list .guided-bullet").count()) !== 0) throw new Error("the lock card's rows draw bullets");
    await assertCardGaps(page, '.chat-card[data-kind="lock"]');
    // The transcript scrolls under the strip: at the top, the first exchange starts inside the chat box, never above a blank band.
    const cut = await page.evaluate(() => {
      const chat = document.querySelector(".chat") as HTMLElement;
      chat.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      const first = document.querySelector(".chat-exchange") as HTMLElement;
      return { chat: Math.round(chat.getBoundingClientRect().top), first: Math.round(first.getBoundingClientRect().top), strip: Math.round((document.querySelector(".guided-strip") as HTMLElement | null)?.getBoundingClientRect().bottom ?? -1) };
    });
    if (cut.first < cut.chat) throw new Error(`the transcript is cut above the chat box: ${JSON.stringify(cut)}`);
    if (cut.strip !== -1 && cut.chat > cut.strip + 1) throw new Error(`a blank band sits between the strip and the chat box: ${JSON.stringify(cut)}`);
    // Back to the foot, where the lock card landed: the fold check and the shot read the newest card.
    await page.evaluate(() => {
      const chat = document.querySelector(".chat") as HTMLElement;
      chat.scrollTo({ top: chat.scrollHeight, behavior: "instant" as ScrollBehavior });
    });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-show-card" }, async () => {
    await opening(C);
    await chip(page, "Show me the list");
    // The locked count is said once (the opening's notice); the list repeats nothing and its own chip is gone while it is open.
    if ((await page.locator(".chat").getByText(/^\d+ more in the full version\.$/).count()) !== 1) throw new Error("the locked count is not said exactly once");
    if ((await page.locator("button.chat-chip").filter({ hasText: /^Show me the list$/ }).count()) !== 0) throw new Error("the list chip is offered while the list is open");
    await page.locator(".chat .guided-end-row").filter({ hasText: "Your disk is not locked" }).click();
    await card(page, "show").getByRole("button", { name: "Show me where" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-activity-show-watching" }, async () => {
    // "Show me where" opens the pane and the card keeps a "Check again" link while one row watches.
    await card(page, "show").getByRole("button", { name: "Show me where" }).click();
    await page.locator(".chat-activity-row").filter({ hasText: "Watching for the change" }).waitFor({ timeout: STEP_TIMEOUT });
    const calls = await demoCalls(page);
    if (!calls.some((c) => c.kind === "openSettingsPane")) throw new Error("no pane was opened");
    await card(page, "show").locator(".guided-link").filter({ hasText: "Check again" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-end" }, async () => {
    // One step, snoozed: the end message with its two chips.
    await opening(`reset=1&fixture=hardened&fail=001&onboarded=1&delay=0&provider=chatgpt&ai=available&memory=${stored}`);
    await card(page).locator(".guided-link").first().click();
    await page.locator(".chat-headline").filter({ hasText: /Your Mac is safer than it was\.|Your Mac is in good shape\.|Nothing left for me to do\.|No change today\./ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.chat-chip").count()) !== 4) throw new Error("the end message offers four chips (DESIGN-AGENT 2j adds \"Write this up\", DESIGN-JOURNAL section 5 \"What did you check?\")");
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-end-brief" }, async () => {
    // One user-level fix, applied: the end message with the close under it, and the end checkup call after the plan's.
    await opening(`reset=1&fixture=hardened&fail=013&onboarded=1&delay=0&provider=chatgpt&ai=available&brief=canned&fix=ok&fix_delay=0&memory=${stored}`);
    await card(page).locator(".chat-card-primary").click();
    await page.locator(".chat-headline").filter({ hasText: /Your Mac is safer than it was\.|Your Mac is in good shape\./ }).waitFor({ timeout: STEP_TIMEOUT });
    const block = page.locator('.chat-app[data-label="end"] + .guided-model');
    await block.waitFor({ timeout: STEP_TIMEOUT });
    if ((await block.getAttribute("data-provider")) !== "chatgpt") throw new Error("the end reading is not from ChatGPT");
    await assertCheckupCalls(page, ["plan", "end"]);
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-model-waiting", volatile: true }, async () => {
    // Invariants 1 and 2, read in one evaluate right after Enter with no waitFor; no badge at all; no new card; one call.
    // Real pace: at pace=0 the still-waiting timer is 0 ms and its line would replace the Writing line before the read.
    await opening(`${C}&chat_first_partial=60000`, { paced: true });
    await sendText(page, "Why does the disk matter?");
    assertFirstFrame(await firstFrame(page));
    if ((await page.locator(".guided-model .chat-badge").count()) !== 0) throw new Error("a badge was drawn under the block");
    if ((await page.locator(".chat-card").count()) !== 1) throw new Error("a card appeared before the stream completed");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-stopped" }, async () => {
    await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).click();
    await page.locator(".chat").getByText("Stopped.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator("button.chat-chip").filter({ hasText: /^Send again$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the partial text survived Stop");
    await assertChatScreen(page);
  });
  await visit({ name: "chat-still-waiting", volatile: true }, async () => {
    await opening(`${C}&chat_first_partial=9000`);
    await sendText(page, "Why does the disk matter?");
    await page.locator(".chat").getByText(CHAT_STILL_WAITING, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-still-waiting-paced", volatile: true }, async () => {
    // Invariant 5 at the real pace: the Writing line and no still-waiting line at 7 s, the line in place of it at 8.5 s, gone once the first word lands at 9 s.
    await opening(`${C}&chat_first_partial=9000`, { paced: true });
    await sendText(page, "Why does the disk matter?");
    const sentAt = Date.now();
    const line = page.locator(".chat").getByText(CHAT_STILL_WAITING, { exact: true });
    const writing = page.locator(".guided-model p.chat-meta.chat-writing");
    await page.waitForTimeout(Math.max(0, 7000 - (Date.now() - sentAt)));
    if ((await line.count()) !== 0) throw new Error("the still-waiting line appeared before eight seconds");
    if ((await writing.count()) !== 1) throw new Error("the Writing line is missing while the first word is awaited");
    await page.waitForTimeout(Math.max(0, 8500 - (Date.now() - sentAt)));
    if ((await line.count()) !== 1) throw new Error("the still-waiting line is missing at 8.5 s");
    if ((await writing.count()) !== 0) throw new Error("the Writing line survived the still-waiting line");
    await page.waitForFunction(() => (document.querySelector(".guided-model .model-text")?.textContent ?? "").length > 0, undefined, { timeout: STEP_TIMEOUT });
    if ((await line.count()) !== 0) throw new Error("the still-waiting line survived the first partial");
    if ((await writing.count()) !== 0) throw new Error("the Writing line survived the first partial");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-check-again-opening" }, async () => {
    // Invariant 3: "Check again" rescans; the new chat opens with the opening first, no person turn and no call.
    await opening(`reset=1&fixture=hardened&onboarded=1&delay=0&provider=chatgpt&ai=available&memory=${stored}`);
    await page.locator(".guided-shell .chat").evaluate((el) => el.setAttribute("data-qa-old", "1"));
    await chip(page, "Check again");
    await page.waitForFunction(() => document.querySelector(".guided-shell .chat") !== null && !document.querySelector(".guided-shell .chat")!.hasAttribute("data-qa-old"), undefined, { timeout: STEP_TIMEOUT });
    await page.locator(".chat-headline").filter({ hasText: "Nothing needs fixing." }).waitFor({ timeout: STEP_TIMEOUT });
    if (!(await firstFrame(page)).opening) throw new Error("the opening is not the first exchange after Check again");
    if ((await page.locator(".chat-person").count()) !== 0) throw new Error("a person turn survived Check again");
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-continue-opening" }, async () => {
    // Invariant 3 on a relaunch: the opening is the first exchange and the resumed step's card follows it.
    await opening(`${C}&continue=guided`);
    if (!(await firstFrame(page)).opening) throw new Error("the opening is not the first exchange after a relaunch");
    if ((await page.locator(".chat .chat-exchange").first().locator(".chat-card").count()) < 1) throw new Error("no card follows the opening after a relaunch");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-details-round-trip", volatile: true }, async () => {
    // D2: Details mid-turn and back through the sidebar: the transcript survives, the turn reads the detour line, the one call stays recorded.
    await opening(`${C}&chat_first_partial=60000`);
    await sendText(page, "Why does the disk matter?");
    await page.locator(".guided-model .caret").waitFor({ timeout: STEP_TIMEOUT });
    await nav(page, "Overview");
    await heading(page, "Overview");
    await nav(page, "Chat");
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat-headline").first().waitFor({ timeout: STEP_TIMEOUT });
    await assertRoundTrip(page, "Why does the disk matter?");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-step-by-step-round-trip", volatile: true }, async () => {
    // D2: "Step by step" mid-turn and "Chat" back: the same survival.
    await opening(`${C}&chat_first_partial=60000`);
    await sendText(page, "Why does the disk matter?");
    await page.locator(".guided-model .caret").waitFor({ timeout: STEP_TIMEOUT });
    await nav(page, "Check-up");
    await page.locator(".guided-progress").waitFor({ timeout: STEP_TIMEOUT });
    await nav(page, "Chat");
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat-headline").first().waitFor({ timeout: STEP_TIMEOUT });
    await assertRoundTrip(page, "Why does the disk matter?");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-model-cards" }, async () => {
    // The demo streams one word every 40 ms at the real pace (pace=0 turns motion off, which coalesces partials at 400 ms): at least twelve lengths, the badge on every sample with text.
    await opening(`${C}&chat_reply=disk`, { paced: true });
    await sendText(page, "Why does the disk matter?");
    await page.locator(".guided-model .caret").waitFor({ timeout: STEP_TIMEOUT });
    // Inline arrows only: tsx names a const function and the page has no __name helper.
    const stream = await page.evaluate(
      (limit) =>
        new Promise<{ lengths: number[]; badges: number }>((done) => {
          const lengths: number[] = [];
          let badges = 0;
          const started = Date.now();
          const timer = setInterval(() => {
            const blocks = document.querySelectorAll(".guided-model");
            const block = blocks[blocks.length - 1];
            if (block === undefined) return;
            const length = block.querySelector(".model-text")?.textContent?.length ?? 0;
            lengths.push(length);
            if (block.querySelector(".chat-badge") !== null) badges += 1;
            if (block.querySelector(".caret") === null || Date.now() - started > limit) {
              clearInterval(timer);
              done({ lengths, badges });
            }
          }, 30);
        }),
      STEP_TIMEOUT,
    );
    const distinct = new Set(stream.lengths).size;
    if (distinct < 12) throw new Error(`the reply streamed through ${distinct} distinct lengths, expected at least twelve`);
    if (stream.badges !== 0) throw new Error("a badge was drawn while the reply streamed");
    await modelReady(page);
    await page.locator(".guided-model + .chat-card, .guided-model ~ .chat-card").first().waitFor({ timeout: STEP_TIMEOUT });
    // The disk reply is two paragraphs; each is its own p of text nodes.
    if ((await page.locator(".guided-model .model-text p").count()) !== 2) throw new Error("the two-paragraph reply did not render as two paragraphs");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-greeting" }, async () => {
    // "hi": two paragraphs in the model's own voice, no card, no row, no notice, one call.
    await opening(`${C}&chat_reply=greeting`);
    // The free opening ends with its "more in the full version" line; the greeting must add no notice to it.
    const notices = await page.locator(".chat-notice").count();
    await sendText(page, "hi");
    await modelReady(page);
    if ((await page.locator(".guided-model .model-text p").count()) !== 2) throw new Error("the greeting did not render as two paragraphs");
    if ((await page.locator(".chat-card").count()) !== 1) throw new Error("a card landed on a greeting");
    if ((await page.locator(".chat-row").count()) !== 0) throw new Error("a row landed on a greeting");
    if ((await page.locator(".chat-notice").count()) !== notices) throw new Error("a notice landed on a greeting");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-dropped-reply" }, async () => {
    // A reply the validator dropped: the authored line, no block, no badge, no card, Send again on the person's turn.
    await opening(`${C}&chat_fail=rejected_output`);
    await sendText(page, "hi");
    await page.locator(".chat").getByText(CHAT_COULD_NOT_USE, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a dropped reply left a model block");
    if ((await page.locator(".chat-badge").count()) !== 0) throw new Error("a dropped reply left a badge");
    if ((await page.locator(".chat-card").count()) !== 1) throw new Error("a card landed under a dropped reply");
    await page.locator(".chat-person-turn button.chat-chip").filter({ hasText: /^Send again$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-comma" }, async () => {
    // A lone comma is not a turn: Send stays disabled and Enter sends nothing.
    await opening(C);
    await composer(page).fill(",");
    if (!(await page.locator(".chat-composer button[aria-label='Send']").isDisabled())) throw new Error("Send is enabled for a lone comma");
    await composer(page).press("Enter");
    if ((await page.locator(".chat-person").count()) !== 0) throw new Error("a lone comma was sent as a turn");
    await assertChatScreen(page, { calls: 0 });
  });
  for (const [name, reply, line] of [
    ["chat-outside", "outside", CHAT_OUTSIDE],
    ["chat-app-voice", "app_voice", CHAT_COULD_NOT_USE],
  ] as const) {
    await visit({ name }, async () => {
      await opening(`${C}&chat_reply=${reply}`);
      await sendText(page, "What is the weather?");
      await page.locator(".chat").getByText(line, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
      await assertChatScreen(page, { calls: 1 });
    });
  }
  for (const [name, fail, line] of [
    ["chat-limit-notice", "limit_reached", "Your ChatGPT allowance is used up for now."],
    ["chat-signed-out-notice", "needs_sign_in", "ChatGPT signed me out."],
    ["chat-did-not-answer", "provider_unavailable", "ChatGPT didn't answer."],
    ["chat-too-long", "too_long", CHAT_TOO_LONG],
  ] as const) {
    await visit({ name }, async () => {
      await opening(`${C}&chat_fail=${fail}`);
      await sendText(page, "Why does the backup matter?");
      await page.locator(".chat").getByText(line, { exact: false }).first().waitFor({ timeout: STEP_TIMEOUT });
      if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a failed turn left a model block");
      await assertChatScreen(page, { calls: 1 });
    });
  }
  /* Busy slots and "later" (2026-10-18, the owner's report): busy never reads as "didn't answer", the later forms defer at zero calls, Explain taps queue, the show card keeps its line while watching. */
  await visit({ name: "chat-busy-explain", volatile: true }, async () => {
    // The turn goes out and comes back busy once (chat_fail_once): the app line with no chip, the turn kept, Writing and Stop, then the re-send lands the reply under the same turn. Two chat calls (meeting point 7).
    await opening(`${C}&chat_fail=busy&chat_fail_once=1`, { paced: true });
    await sendText(page, "why does the disk matter?");
    const busyBlock = page.locator(".chat-notice-block").filter({ hasText: CHAT_BUSY_EXPLAIN });
    await busyBlock.waitFor({ timeout: STEP_TIMEOUT });
    if ((await busyBlock.locator(".chat-chip").count()) !== 0) throw new Error("the busy line offers a chip");
    if ((await page.locator("p.chat-meta.chat-writing").count()) !== 1) throw new Error("the Writing line is missing while the turn waits");
    if ((await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).count()) !== 1) throw new Error("Stop is missing while the turn waits");
    if ((await page.locator(".chat-person").count()) !== 1) throw new Error("the person turn was not kept");
    await modelReady(page);
    if ((await page.locator(".chat-person").count()) !== 1) throw new Error("the re-send drew a second person turn");
    if ((await page.locator(".chat").getByText("didn't answer", { exact: false }).count()) !== 0) throw new Error("a busy slot read as didn't answer");
    if ((await page.locator("button.chat-chip").filter({ hasText: /^Try again$/ }).count()) !== 0) throw new Error("Try again was offered for a busy slot");
    await assertChatScreen(page, { calls: 2 });
  });
  await visit({ name: "chat-busy-queued", volatile: true }, async () => {
    // Explain open and still being written (explain_delay): the typed turn queues at zero calls behind the same line, then goes out once the explanation lands. One chat call.
    await opening(`${C}&explain_delay=4000`, { paced: true });
    await card(page).locator(".guided-explain summary").click();
    await page.locator(".chat-card .guided-explain-body").waitFor({ timeout: STEP_TIMEOUT });
    await sendText(page, "why does the disk matter?");
    const busyBlock = page.locator(".chat-notice-block").filter({ hasText: CHAT_BUSY_EXPLAIN });
    await busyBlock.waitFor({ timeout: STEP_TIMEOUT });
    if ((await busyBlock.locator(".chat-chip").count()) !== 0) throw new Error("the busy line offers a chip");
    if ((await page.locator(".guided-model p.chat-meta.chat-writing").count()) !== 1) throw new Error("the Writing line is missing under the queued turn");
    if ((await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).count()) !== 1) throw new Error("Stop is missing while the turn is queued");
    if ((await demoCalls(page)).filter((c) => c.kind === "chat").length !== 0) throw new Error("the queued turn went out while the explanation was still being written");
    // The explanation lands first; the turn then goes out and its reply re-lands the disk card (the canned reply names it), which closes the disclosure.
    const explainBody = page.locator(".chat-card .guided-explain-body");
    await explainBody.locator(".model-text").filter({ hasText: /\S/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await explainBody.textContent())?.includes("Another explanation") === true) throw new Error("the disclosure read the busy sentence");
    await modelReady(page);
    if ((await page.locator(".chat-person").count()) !== 1) throw new Error("the queued turn drew a second person turn");
    if ((await page.locator(".chat").getByText("didn't answer", { exact: false }).count()) !== 0) throw new Error("a busy slot read as didn't answer");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-later-typed" }, async () => {
    // The owner's case: the disk show card watching after "Show me where"; a typed "i will do this later" defers that card at once, no call, the snooze in talos.guided.
    await opening(C);
    await card(page, "show").getByRole("button", { name: "Show me where" }).click();
    await page.locator(".chat-activity-row").filter({ hasText: "Watching for the change" }).waitFor({ timeout: STEP_TIMEOUT });
    await sendText(page, "i will do this later");
    await card(page, "show").locator(".chat-result[data-outcome='resolved']").filter({ hasText: LATER_FLASH }).waitFor({ timeout: STEP_TIMEOUT });
    // The turn gets the app's short line under it, so a typed message never ends on nothing.
    await page.locator(".chat-notice").last().filter({ hasText: /^OK\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-person").count()) !== 1) throw new Error("the typed later form drew no person turn");
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the typed later form drew a model block");
    if ((await page.locator(".chat").getByText("didn't answer", { exact: false }).count()) !== 0) throw new Error("the typed later form read as didn't answer");
    const memory = await guidedMemory(page);
    if (((memory?.["snoozed"] ?? {}) as Record<string, string>)["TL-MAC-001"] === undefined) throw new Error("the typed later form wrote no snooze");
    await page.waitForTimeout(800);
    const after = await page.locator(".chat .button-primary").count();
    await assertChatScreen(page, { primaries: Math.min(after, 1), calls: 0 });
  });
  await visit({ name: "chat-later-no-card" }, async () => {
    // Nothing open to put off: the typed form answers the app's own line, no call.
    await opening(`reset=1&fixture=hardened&onboarded=1&delay=0&provider=chatgpt&ai=available&memory=${stored}`);
    await page.locator(".chat-headline").filter({ hasText: "Nothing needs fixing." }).waitFor({ timeout: STEP_TIMEOUT });
    await sendText(page, "later");
    await page.locator(".chat-notice").last().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the typed later form with no card drew a model block");
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-explain-queued", volatile: true }, async () => {
    // Two Explain targets on the recipe card: the second queues behind the first, reads its authored why with Writing, never the busy sentence, then its own text; a tap back on a written one is served from the cache.
    await opening(`${C_LICENSED}&explain_delay=2500`, { paced: true });
    await chip(page, "Do it for me");
    const batch = card(page, "batch");
    await batch.locator(".guided-explain summary").click();
    const explainBody = batch.locator(".guided-explain-body");
    await explainBody.waitFor({ timeout: STEP_TIMEOUT });
    const others = batch.locator(".guided-explain-others button");
    if ((await others.count()) < 2) throw new Error("the recipe card's disclosure lists fewer than two other rows");
    await others.nth(0).click();
    const why = explainBody.locator("p.guided-explain-why");
    await why.waitFor({ timeout: STEP_TIMEOUT });
    if (((await why.textContent())?.trim().length ?? 0) === 0) throw new Error("the queued target's authored why is empty");
    if ((await explainBody.textContent())?.includes("Another explanation") === true) throw new Error("the queued target read the busy sentence");
    await explainBody.locator("p.guided-meta").filter({ hasText: "Writing" }).waitFor({ timeout: STEP_TIMEOUT });
    await explainBody.locator(".model-text").filter({ hasText: /\S/ }).waitFor({ timeout: STEP_TIMEOUT });
    await explainBody.locator(".caret").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
    if ((await explainBody.locator("p.guided-explain-why").count()) !== 0) throw new Error("the authored why stayed after the model's text landed");
    await others.nth(1).click();
    await explainBody.locator("p.guided-meta").filter({ hasText: "Writing" }).waitFor({ timeout: STEP_TIMEOUT });
    await explainBody.locator(".model-text").filter({ hasText: /\S/ }).waitFor({ timeout: STEP_TIMEOUT });
    await explainBody.locator(".caret").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
    await others.nth(0).click();
    // Cached: the text at once, no Writing line.
    await explainBody.locator(".model-text").filter({ hasText: /\S/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await explainBody.locator("p.guided-meta").filter({ hasText: "Writing" }).count()) !== 0) throw new Error("a written explanation was asked for again");
    if ((await explainBody.textContent())?.includes("Another explanation") === true) throw new Error("the disclosure read the busy sentence");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-show-step-line" }, async () => {
    // The cached step line stays under the show card while the watcher runs: after Check again, before the disclosure (DESIGN-AI-PRESENCE moment 2, the chat's exception).
    await opening(`${C}&brief=canned`);
    const show = card(page, "show");
    await show.getByRole("button", { name: "Show me where" }).waitFor({ timeout: STEP_TIMEOUT });
    await show.locator(".chat-step-line").waitFor({ timeout: STEP_TIMEOUT });
    await show.getByRole("button", { name: "Show me where" }).click();
    await page.locator(".chat-activity-row").filter({ hasText: "Watching for the change" }).waitFor({ timeout: STEP_TIMEOUT });
    const working = page.locator('.chat-card[data-kind="show"][data-state="working"]').last();
    await working.locator(".guided-link").filter({ hasText: "Check again" }).waitFor({ timeout: STEP_TIMEOUT });
    await working.locator(".chat-step-line").waitFor({ timeout: STEP_TIMEOUT });
    const placed = await working.evaluate((c) => {
      const model = c.querySelector(".chat-step-line");
      const link = c.querySelector(".guided-link");
      const explain = c.querySelector(".guided-explain");
      if (model === null || link === null) return "missing";
      const afterLink = (link.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      const beforeExplain = explain === null || (model.compareDocumentPosition(explain) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      return afterLink && beforeExplain ? "ok" : "misplaced";
    });
    if (placed !== "ok") throw new Error(`the working show card's step line is ${placed}: it belongs after Check again and before the disclosure`);
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-guard" }, async () => {
    await opening(C);
    await sendText(page, "run /Users/alice/fix.sh");
    await page.locator(".chat").getByText(CHAT_GUARD, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    // DESIGN-CHAT "Person turns" keeps the draft in the field; the composer clears it today, so this is a warning for the ui lane, not a stop.
    if ((await composer(page).inputValue()) !== "run /Users/alice/fix.sh") warn("chat-guard: the guard cleared the draft; DESIGN-CHAT keeps it in the field");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-accept-grammar" }, async () => {
    await opening(C);
    await sendText(page, "leave the disk alone");
    await card(page, "accept").waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-accept" }, async () => {
    await card(page, "accept").locator(".button-primary").click();
    await page.locator(".chat").getByText("OK, I'll leave it alone. You can change that in Settings.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    const memory = await guidedMemory(page);
    if (((memory?.["accepted"] ?? {}) as Record<string, string>)["TL-MAC-001"] === undefined) throw new Error("accept did not write the memory");
    // The disk was the live card: either nothing is left to promote (no primary) or the next step takes its place (one).
    await page.waitForTimeout(800);
    const after = await page.locator(".chat .button-primary").count();
    await assertChatScreen(page, { primaries: Math.min(after, 1), calls: 0 });
  });
  await visit({ name: "chat-watch-act-now" }, async () => {
    // The watch's act-now item: the "Act now:" headline, "See what to do" the one primary, the link acknowledges.
    await opening(`${C_LICENSED}&watch=act`);
    await page.locator(".chat-headline").filter({ hasText: /^Act now:/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat").getByRole("button", { name: CHAT_WATCH_PRIMARY }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat").getByRole("button", { name: CHAT_WATCH_LINK }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-watch-draft" }, async () => {
    // watch:open { screen: "chat", question } lands as a draft in the field, never a send.
    await opening(`${C}&watch_open=chat&question=why`);
    await page.waitForFunction(() => (document.querySelector(".chat-composer textarea") as HTMLTextAreaElement | null)?.value === "why", undefined, { timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-divider" }, async () => {
    await opening(`${C}&chat_divider=1`);
    await chip(page, "Show me the list");
    // The ui's opening reads window.__talosDemoChat.openingAgoMs for its `at`; until it does, the divider is a warning, not a stop.
    if ((await page.locator(".chat-divider").count()) === 0) warn("chat-divider: no .chat-divider; the opening does not read window.__talosDemoChat.openingAgoMs yet");
    // The list is rows; the opening's live card stays idle above them.
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-apple-derived-row" }, async () => {
    // On this Mac answers in the ask shape: relatedRuleIds draw a "Details:" row under the block, never a live card (seamless chat pass).
    const apple = encodeURIComponent(JSON.stringify({ version: 1, aiLastAvailable: { provider: "apple", at: new Date().toISOString() } }));
    // too_many names three failing ids: the live disk card covers one, the other two land as rows; a passing id would draw nothing.
    await opening(`reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=apple&ai=available&chat_reply=too_many&memory=${apple}`);
    await sendText(page, "What else is worth doing?");
    await modelReady(page, "apple");
    await page.locator(".guided-model ~ .chat-row").filter({ hasText: /^Details: / }).first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-row").filter({ hasText: "Your disk is not locked" }).count()) !== 0) throw new Error("a row repeated the live disk card");
    if ((await page.locator(".chat-card").count()) !== 1) throw new Error("the on-device reply landed a live card from relatedRuleIds");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-composer-near-limit" }, async () => {
    await opening(C);
    await composer(page).fill("a".repeat(445));
    await page.locator(".chat-count").filter({ hasText: "55 left" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-new-pill" }, async () => {
    await opening(`${C}&chat_reply=long`);
    await sendText(page, "Tell me everything.");
    await modelReady(page);
    await page.locator(".chat").evaluate((log) => log.scrollTo({ top: 0 }));
    await chip(page, "Show me the list");
    await page.waitForTimeout(800);
    // The pill is the ui's useStickToBottom; a programmatic scroll may not count as the person's, so this is a warning.
    if ((await page.locator("button.chat-new-pill").count()) === 0) warn("chat-new-pill: no .chat-new-pill after a scroll to the top and a new message");
  });
  await visit({ name: "settings-chat-home" }, async () => {
    await goto(`${C}&guided=0`);
    await nav(page, "Settings");
    await heading(page, "Settings");
    const section = page.locator("section[aria-labelledby='checkup-heading']");
    await section.getByRole("switch", { name: CHAT_HOME_SWITCH }).waitFor({ timeout: STEP_TIMEOUT });
    await section.getByText("Off shows the step-by-step check-up first. The chat stays one tap away.").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "chat-watch-act-now-mid-chat" }, async () => {
    // The watch flips to act now while the chat is on screen: the exchange lands last, the log at the bottom, no pill, no call.
    await opening(`${C_LICENSED}&watch=calm&watch_flip=act_now&watch_flip_after=1500`);
    await chip(page, "Show me the list");
    await page.locator(".chat-headline").filter({ hasText: /^Act now:/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat").getByRole("button", { name: CHAT_WATCH_PRIMARY }).waitFor({ timeout: STEP_TIMEOUT });
    // The forced scroll is smooth: wait for the log to reach the bottom before the shot.
    await page.waitForFunction(
      () => {
        const log = document.querySelector(".chat");
        return log !== null && log.scrollHeight - log.scrollTop - log.clientHeight <= 1;
      },
      undefined,
      { timeout: STEP_TIMEOUT },
    );
    if ((await page.locator("button.chat-new-pill").count()) !== 0) throw new Error("the pill shows on the act-now exchange");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-activity-watch-check", volatile: true }, async () => {
    // "Check now" on the open_watch card: one running row "Checking your Mac" while the demo holds checking true; real pace, so the 20 s fallback stays away.
    await opening(`${C_LICENSED}&watch=calm&check_delay=60000&chat_reply=watch`, { paced: true });
    await sendText(page, "Is the watch on?");
    await modelReady(page);
    await card(page, "watch").getByRole("button", { name: "Check now" }).click();
    await page.locator('.chat-activity-row[data-state="running"]').filter({ hasText: "Checking your Mac" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { primaries: 0, calls: 1 });
  });

  /* AGENT part B region (docs/DESIGN-AGENT.md section 6): reminders, the write-up, the what-if, the walk's checklist. */
  const DISK_HEADLINE = "Your disk is not locked";
  const FIREWALL_HEADLINE = "The firewall is off";
  const reminders = async (): Promise<Record<string, string>> => {
    const stored = await page.evaluate(() => localStorage.getItem("talos.guided"));
    return (JSON.parse(stored ?? "{}") as { reminders?: Record<string, string> }).reminders ?? {};
  };
  await visit({ name: "chat-opening-reminder" }, async () => {
    // A due reminder: one lead line before the plan sentence and the reminded step's card live, ahead of the critical disk.
    await opening(`${C}&remind=due`);
    await page.locator(".chat-app-lead").filter({ hasText: `You asked me to bring this up today: ${FIREWALL_HEADLINE}.` }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-app-lead").count()) !== 1) throw new Error("the reminder lead is drawn more than once");
    const live = page.locator('.chat-card[data-live="true"] .chat-headline');
    if ((await live.textContent())?.trim() !== FIREWALL_HEADLINE) throw new Error(`the reminded card is not live: ${await live.textContent()}`);
    if (Object.keys(await reminders()).length !== 0) throw new Error("the due reminder was not cleared at landing");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-remind-tomorrow" }, async () => {
    // Do this later, then the chip: the reminder line, talos.guided gains the date, no call.
    await opening(C);
    await card(page).locator(".guided-link").first().click();
    await chip(page, "Ask again tomorrow");
    await page.locator('.chat-app[data-label="remind"]').filter({ hasText: `OK. I'll bring it up tomorrow: ${DISK_HEADLINE}.` }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await reminders())["TL-MAC-001"] === undefined) throw new Error("talos.guided has no reminder for the disk");
    // The only card was declined and nothing else is live, so no primary is on screen.
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-remind-sunday" }, async () => {
    // The live card is idle, so it collapses to the reminder line itself (2f); no second app message.
    await opening(C);
    await sendText(page, "remind me on Sunday");
    await page.locator(".chat-card").filter({ hasText: `OK. I'll bring it up on Sunday: ${DISK_HEADLINE}.` }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-app[data-label="remind"]').count()) !== 0) throw new Error("the collapsed card and a reminder message both say OK");
    const until = (await reminders())["TL-MAC-001"];
    if (until === undefined || new Date(until).getDay() !== 0) throw new Error(`the Sunday reminder is not on a Sunday: ${until}`);
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-whatif" }, async () => {
    // Zero calls: the cost line only (the why is the card's), the step's card and "Leave it alone" in the chips; no third line on a high rule.
    await opening(C);
    await sendText(page, "what if I leave the firewall alone?");
    const body = page.locator('.chat-app[data-label="what_if"] .chat-app-body');
    await body.waitFor({ timeout: STEP_TIMEOUT });
    const lines = ((await body.textContent()) ?? "").split("\n");
    if (lines.length !== 1 || !lines[0]!.startsWith("Leaving it keeps ") || !lines[0]!.endsWith(" off your score.")) throw new Error(`the what-if answer is not the cost line alone: ${JSON.stringify(lines)}`);
    await page.locator("button.chat-chip").filter({ hasText: /^Leave it alone$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-whatif-critical" }, async () => {
    await opening(C);
    await sendText(page, "what if I leave the disk alone?");
    const body = page.locator('.chat-app[data-label="what_if"] .chat-app-body');
    await body.waitFor({ timeout: STEP_TIMEOUT });
    const lines = ((await body.textContent()) ?? "").split("\n");
    if (lines.length !== 2 || lines[1] !== "This is the one that would hurt most.") throw new Error(`the critical what-if is not the cost line then its own: ${JSON.stringify(lines)}`);
    if ((await page.locator('.chat-card[data-live="true"] .chat-headline').textContent())?.trim() !== DISK_HEADLINE) throw new Error("the disk's card is not live under the what-if");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-writeup" }, async () => {
    // Authored text: no path, no "Where:", one primary ("Copy it"), one link ("Save as a file…").
    await opening(C);
    await chip(page, "Write this up");
    const pre = page.locator("pre.chat-writeup");
    await pre.waitFor({ timeout: STEP_TIMEOUT });
    const text = (await pre.textContent()) ?? "";
    if (text.includes("/") || text.includes("Where:") || text.includes("TL-MAC-")) throw new Error("the write-up carries a path, a Where: line or a rule id");
    if (!text.startsWith("Talos Labs check-up, ")) throw new Error(`the write-up does not start with its title: ${text.slice(0, 40)}`);
    const links = card(page, "write_up").locator(".guided-link");
    if ((await links.count()) !== 1 || ((await links.first().textContent()) ?? "").trim() !== "Save as a file…") throw new Error("the write-up card does not draw its one save link");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-do-them-all-list", volatile: true }, async () => {
    // The checklist: the progress line, the live row and the next two, "and N more"; the batch runs under it with no primary.
    await opening(`${C_LICENSED}&fix_delay=60000`, { paced: true });
    await chip(page, "Do it for me");
    await page.locator(".chat-walk-progress").filter({ hasText: /^0 of \d+ done$/ }).waitFor({ timeout: STEP_TIMEOUT });
    // The live batch's rows run, then the next two steps; the rest is a count.
    if ((await page.locator("button.chat-walk-row").count()) !== 2) throw new Error(`expected two pending checklist rows, found ${await page.locator("button.chat-walk-row").count()}`);
    if ((await page.locator(".chat-walk > li.guided-row-running").count()) === 0) throw new Error("no running checklist row");
    await page.locator(".chat-walk-more").filter({ hasText: /^and \d+ more$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await card(page, "batch").locator(".button-primary").click();
    await page.locator('.chat-activity-row[data-state="running"]').first().waitFor({ timeout: STEP_TIMEOUT });
    // Once started, the live row's word is "working".
    await page.locator(".chat-walk > li.guided-row-running .guided-tag").filter({ hasText: /^working$/ }).first().waitFor({ timeout: STEP_TIMEOUT });
    await assertChatScreen(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-do-them-all-promoted" }, async () => {
    // A tapped pending row steps up as the live card out of order.
    await opening(C_LICENSED);
    await chip(page, "Do it for me");
    const row = page.locator("button.chat-walk-row").last();
    await row.waitFor({ timeout: STEP_TIMEOUT });
    const text = ((await row.textContent()) ?? "").trim();
    await row.click();
    await page.locator('.chat-card[data-live="true"] .chat-headline').filter({ hasText: text }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-walk > li.guided-row-running").count()) !== 1) throw new Error("the promoted row is not the one running row");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-do-them-all-reduced" }, async () => {
    await opening(C_LICENSED, { reducedMotion: true });
    await chip(page, "Do it for me");
    await page.locator(".chat-walk > li.guided-row-running .guided-row-spinner").first().waitFor({ timeout: STEP_TIMEOUT });
    const animation = await page.locator(".chat-walk .guided-row-spinner").first().evaluate((el) => getComputedStyle(el).animationName);
    if (animation !== "none") throw new Error(`the checklist spinner animates under reduced motion: ${animation}`);
    // Every checklist row shows a word with its icon, or a chevron with none: the live row waits for the person's tap, so its tag says so; the pending rows' chevron.
    if ((await page.locator(".chat-walk > li.guided-row-running .guided-tag").filter({ hasText: /^Waiting for you$/ }).count()) === 0) throw new Error("the idle checklist row does not say Waiting for you");
    if ((await page.locator(".chat-walk .scan-dot, .chat-walk .guided-bullet").count()) !== 0) throw new Error("a checklist row draws a dot or a circle");
    if ((await page.locator("button.chat-walk-row .guided-end-row-chevron").count()) !== (await page.locator("button.chat-walk-row").count())) throw new Error("a pending checklist row lacks its chevron");
    await assertCardGaps(page, '.chat-card[data-kind="batch"]');
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  /* DESIGN-AGENT part B, chat side (section 6 "Harness"): the investigation round, the closer watch, the saved write-up. */
  const CHAT_LOOK_CHIP = "Look into this";
  const CHAT_CLOSER_CHIP = "Watch closer";
  const ROUND = '.chat-app[data-label="round"]';
  const ROUND_LEAD = "I'll re-read the areas this touches and tell you what changed.";
  const ROUND_STATE = /^(Nothing changed in what I re-read\.|Still (one thing|\d+ things) to look at\.|This needs doing now\.)$/;
  const ROUND_ACT = "This needs doing now.";
  const REFUSE_WATCH_OFF = "The menu bar watch is off, so I can't look closer from here.";
  const REFUSE_FULL_VERSION = "Looking closer from the menu bar is in the full version.";
  const REFUSE_FULL_VERSION_RECHECK = "Checking again is in the full version.";
  const REFUSE_CAP = "No more close looks today. I'll check the usual way until tomorrow.";
  const REFUSE_LIMIT = "Your AI has hit its limit for now. I'll keep checking the usual way.";
  const CLOSER_HEADLINE = "Watch this closer for an hour";
  const CLOSER_UNTIL = /^I'll check every 15 minutes until \d{2}:\d{2}\.$/;
  const CLOSER_PAUSED = "I'll start when the pause ends, then check every 15 minutes for an hour.";
  const CLOSER_ALREADY = "I check every 15 minutes as it is.";
  const DECIDED_BY_APP = "Decided by the app itself";
  const WRITEUP_SAVE = "Save as a file…";
  const WRITEUP_SAVED = "Saved.";
  const round = () => page.locator(ROUND).last();
  const roundRows = () => round().locator('li.chat-activity-row[data-activity="probe"]');
  /** Waits for the round's state line (the rows settled and the re-rate landed) and returns it. */
  const roundRated = async (): Promise<string> => {
    const line = round().locator("p.chat-round-state");
    await line.waitFor({ timeout: STEP_TIMEOUT });
    const text = ((await line.textContent()) ?? "").trim();
    if (!ROUND_STATE.test(text)) throw new Error(`the round's state line is not one of the three: ${text}`);
    return text;
  };
  /** Every probe row of the newest round is terminal and reads `word`; `count` rows in all. */
  const assertRoundRows = async (count: number, word: string): Promise<void> => {
    const rows = roundRows();
    if ((await rows.count()) !== count) throw new Error(`expected ${count} probe rows in the round, found ${await rows.count()}`);
    for (let i = 0; i < count; i += 1) {
      const state = await rows.nth(i).getAttribute("data-state");
      if (state === "running") throw new Error(`probe row ${i} is still running`);
      const got = ((await rows.nth(i).locator(".activity-word").textContent()) ?? "").trim();
      if (got !== word) throw new Error(`probe row ${i} reads "${got}", expected "${word}"`);
    }
  };
  /** One grey line under a probe row when the watch has a judge, with no badge; none otherwise. */
  const assertModelLine = async (hasLine: boolean): Promise<void> => {
    const lines = round().locator("p.guided-model-line");
    if ((await lines.count()) !== (hasLine ? 1 : 0)) throw new Error(`expected ${hasLine ? "one" : "no"} model line in the round, found ${await lines.count()}`);
    if (hasLine && ((await lines.first().textContent()) ?? "").trim().length === 0) throw new Error("the model line is empty");
    await assertModelMark(page);
  };
  /** The round's lead, its rows and the state line, then the screen rules. */
  const assertRoundDone = async (count: number, word: string, hasLine: boolean): Promise<string> => {
    await round().locator(".chat-headline").filter({ hasText: new RegExp(`^${CHAT_LOOK_CHIP}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    const state = await roundRated();
    await round().locator(".chat-app-body").filter({ hasText: ROUND_LEAD }).first().waitFor({ timeout: STEP_TIMEOUT });
    await assertRoundRows(count, word);
    await assertModelLine(hasLine);
    if ((await round().locator(".button-primary, .guided-link, button.chat-chip").count()) !== 0) throw new Error("the investigation message carries a primary, a link or a chip");
    if ((await callsOf(page, "watch_investigate")).length !== 1) throw new Error(`expected one watch_investigate, recorded ${(await callsOf(page, "watch_investigate")).length}`);
    return state;
  };
  /** A refusal line with no way out at all: no link and no chip in its block. */
  const assertRefusal = async (text: string, link: string | null): Promise<void> => {
    const block = page.locator(".chat-notice-block").filter({ has: page.locator(".chat-notice", { hasText: text }) }).last();
    await block.waitFor({ timeout: STEP_TIMEOUT });
    if ((await block.locator("button.chat-chip").count()) !== 0) throw new Error("the refusal carries a chip");
    const links = block.locator(".guided-link");
    if (link === null && (await links.count()) !== 0) throw new Error(`the refusal "${text}" carries a link`);
    if (link !== null && (await links.filter({ hasText: new RegExp(`^${link}$`) }).count()) !== 1) throw new Error(`the refusal "${text}" lacks its "${link}" link`);
  };
  /** The cap or limit line reads inside the round, above its state line, with no link and no chip; never as a notice. */
  const assertRoundRefusal = async (text: string): Promise<void> => {
    const line = round().locator("p.chat-round-refusal").filter({ hasText: text });
    await line.waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-notice").filter({ hasText: text }).count()) !== 0) throw new Error(`the refusal "${text}" is a notice outside the round`);
    const refusal = await line.boundingBox();
    const state = await round().locator("p.chat-round-state").boundingBox();
    if (refusal === null || state === null || refusal.y >= state.y) throw new Error("the round's refusal does not sit above its state line");
  };
  /** The round's first grey line near the top of the log, so the shot shows the badge. */
  const showModelLine = async (): Promise<void> => {
    await page.locator(".chat").evaluate((log) => {
      const line = log.querySelector("p.guided-model-line");
      if (line instanceof HTMLElement) log.scrollTo({ top: Math.max(0, line.offsetTop - 120), behavior: "instant" });
    });
    await settle(page);
  };
  /** The typed form with the write-up card newest (it names no rule), so the bare phrase takes the signal path and never a recheck. */
  const typedOnWriteUp = async (query: string, text: string): Promise<void> => {
    await opening(query);
    await chip(page, "Write this up");
    await page.locator("pre.chat-writeup").waitFor({ timeout: STEP_TIMEOUT });
    await sendText(page, text);
  };
  await visit({ name: "chat-investigate", volatile: true }, async () => {
    // The chip on the act card: the round's lead at the tap, one running row, no second round from a second ask while it runs.
    await opening(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=changed&fix_delay=60000`);
    await chip(page, CHAT_LOOK_CHIP);
    await round().locator(".chat-app-body").filter({ hasText: ROUND_LEAD }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(`${ROUND} li.chat-activity-row[data-state="running"]`).first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(`${ROUND} li.chat-activity-row[data-state="running"]`).count()) !== 1) throw new Error("expected one running probe row in the round");
    if ((await round().locator("p.chat-round-state").count()) !== 0) throw new Error("the state line is drawn before the rows settle");
    await sendText(page, "look into this");
    await settle(page);
    if ((await page.locator(".chat-person").count()) !== 1) throw new Error("a second ask while the round runs was echoed; it does nothing but scroll");
    if ((await composer(page).inputValue()) !== "look into this") throw new Error("a second ask while the round runs cleared the draft for nothing");
    await composer(page).fill("");
    if ((await page.locator(ROUND).count()) !== 1) throw new Error("a second ask while the round runs started a second round");
    if ((await callsOf(page, "watch_investigate")).length !== 1) throw new Error("a second ask while the round runs called watch_investigate again");
    await assertRecorded(page, "watch_investigate", "sig.persistence_new");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-done" }, async () => {
    // Typed on a look state with the write-up card newest: three rows reading changed, one grey line, the state line, the closer chip after it.
    await typedOnWriteUp(`${C_LICENSED}&watch=look&watchAi=chatgpt&investigate=changed&fix_delay=0`, "look into this");
    await assertRoundDone(3, "changed", true);
    await page.locator("button.chat-chip").filter({ hasText: new RegExp(`^${CHAT_CLOSER_CHIP}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.chat-chip").filter({ hasText: new RegExp(`^${CHAT_LOOK_CHIP}$`) }).count()) !== 0) throw new Error("the look chip is offered again right after its own round");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-apple" }, async () => {
    // The demo's apple judge does give a reason (adapters/demo-watch.ts providerFor), so the line draws and never the app's own label.
    await opening(`${C_LICENSED}&watch=act&watchAi=apple&investigate=changed&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "changed", true);
    if (((await page.locator(".chat").textContent()) ?? "").includes(DECIDED_BY_APP)) throw new Error("the round draws the app's own decided-by label");
    // The screen is asserted where the card landed (its primary above the fold); the shot then scrolls up to the grey line.
    await assertChatScreen(page, { primaries: 1, calls: 0 });
    await showModelLine();
  });
  await visit({ name: "chat-investigate-off" }, async () => {
    // AI off: the rows run on the rules, no grey line, no notice, DECIDED_BY_APP nowhere.
    await opening(`${C_LICENSED}&watch=act&watchAi=off&investigate=off&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    if ((await page.locator(".chat-notice").count()) !== 0) throw new Error("ai_off drew a notice");
    if (((await page.locator(".chat").textContent()) ?? "").includes(DECIDED_BY_APP)) throw new Error("the round draws the app's own decided-by label");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-cap" }, async () => {
    await opening(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=cap&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    await assertRoundRefusal(REFUSE_CAP);
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-limit" }, async () => {
    await opening(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=limit&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    await assertRoundRefusal(REFUSE_LIMIT);
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-noprovider" }, async () => {
    await opening(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=noprovider&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    if ((await page.locator(".chat-notice").count()) !== 0) throw new Error("no_provider drew a notice");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-watch-off" }, async () => {
    // The watch switch off while licensed: the refusal with its one way out, and the port is never asked.
    await typedOnWriteUp(`${C_LICENSED}&coverage=off`, "look into this");
    await assertRefusal(REFUSE_WATCH_OFF, "Open Settings");
    await assertNotRecorded(page, "watch_investigate");
    if ((await page.locator(ROUND).count()) !== 0) throw new Error("a round message landed with the watch off");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-free" }, async () => {
    await typedOnWriteUp(`${C}&watch=look`, "look into this");
    await assertRefusal(REFUSE_FULL_VERSION, null);
    await assertNotRecorded(page, "watch_investigate");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-check-again-free" }, async () => {
    // The bare form with a check-up card newest is a recheck of that card; unlicensed it is the honest line and no recheck runs.
    await opening(C);
    await sendText(page, "check that again");
    await assertRefusal(REFUSE_FULL_VERSION_RECHECK, null);
    for (const kind of FIX_CALLS) await assertNotRecorded(page, kind);
    if ((await page.locator(".chat-activity-row").count()) !== 0) throw new Error("a recheck drew rows on the free version");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-investigate-act" }, async () => {
    // The chip on the act card; when the demo re-rates to act the watch card is appended live after the round, one primary in all.
    await opening(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=changed&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    const state = await assertRoundDone(3, "changed", true);
    if (state === ROUND_ACT) {
      const live = await page.locator('.chat-card[data-kind="watch"][data-live="true"]').last().boundingBox();
      const top = await round().boundingBox();
      if (live === null || top === null || live.y <= top.y) warn("chat-investigate-act: the act-rated round appended no live watch card after it");
    }
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-closer-watch" }, async () => {
    // The chip after the act card: the closer message with its one ok row and the until time, watch_close_watch with 60, two chips after it.
    await opening(`${C_LICENSED}&watch=act`);
    await chip(page, CHAT_CLOSER_CHIP);
    const closer = page.locator('.chat-app[data-label="closer"]').last();
    await closer.locator(".chat-headline").filter({ hasText: new RegExp(`^${CLOSER_HEADLINE}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    const row = closer.locator("li.guided-row.guided-row-ok .guided-row-text");
    await row.waitFor({ timeout: STEP_TIMEOUT });
    const line = ((await row.textContent()) ?? "").trim();
    if (!CLOSER_UNTIL.test(line)) throw new Error(`the closer line does not read the until time: ${line}`);
    if ((await closer.locator(".button-primary, .guided-link, button.chat-chip").count()) !== 0) throw new Error("the closer message carries a primary, a link or a chip");
    await assertRecorded(page, "watch_close_watch", 60);
    if ((await callsOf(page, "watch_close_watch")).length !== 1) throw new Error("watch_close_watch was recorded more than once");
    const chips = await page.locator("button.chat-chip").allTextContents();
    if (chips.map((c) => c.trim()).join(" · ") !== "What's next? · Show me the list") throw new Error(`the chips after the closer message are ${chips.join(" · ")}`);
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-closer-paused" }, async () => {
    // A paused watch: the hour is set and the line says it starts when the pause ends.
    await opening(`${C_LICENSED}&watch=paused`);
    await sendText(page, "watch closer for an hour");
    await page.locator('.chat-app[data-label="closer"] li.guided-row-ok .guided-row-text').filter({ hasText: CLOSER_PAUSED }).waitFor({ timeout: STEP_TIMEOUT });
    await assertRecorded(page, "watch_close_watch", 60);
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-closer-already" }, async () => {
    // Already every 15 minutes: the chip is left out of the row after the act card and the typed form answers the already line with no call.
    await opening(`${C_LICENSED}&watch=act&closeWatch=60`);
    await page.locator("button.chat-chip").filter({ hasText: new RegExp(`^${CHAT_LOOK_CHIP}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.chat-chip").filter({ hasText: new RegExp(`^${CHAT_CLOSER_CHIP}$`) }).count()) !== 0) throw new Error("the closer chip is offered while the watch already checks every 15 minutes");
    await sendText(page, "watch closer for an hour");
    await page.locator(".chat-notice, .chat-app-body").filter({ hasText: CLOSER_ALREADY }).first().waitFor({ timeout: STEP_TIMEOUT });
    await assertNotRecorded(page, "watch_close_watch");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-writeup-saved" }, async () => {
    // "Save as a file…" hands the card's own text to writeup_save; the demo records its length only and the card reads Saved.
    await opening(`${C}&writeup_save=saved`);
    await chip(page, "Write this up");
    await page.locator("pre.chat-writeup").waitFor({ timeout: STEP_TIMEOUT });
    const text = (await page.locator("pre.chat-writeup").textContent()) ?? "";
    const noticesBefore = await page.locator(".chat-notice").count();
    await card(page, "write_up").locator("button.guided-link.chat-writeup-save").filter({ hasText: WRITEUP_SAVE }).click();
    await card(page, "write_up").locator(".chat-writeup-saved").filter({ hasText: new RegExp(`^${WRITEUP_SAVED.replace(".", "\\.")}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    const saves = await callsOf(page, "writeup_save");
    if (saves.length !== 1) throw new Error(`expected one writeup_save, recorded ${saves.length}`);
    const save = saves[0] as DemoCall & { prompt?: string };
    if (typeof save.arg !== "number" || save.arg !== text.length || save.prompt !== undefined) throw new Error(`writeup_save recorded ${JSON.stringify(save)}, expected the text's length alone`);
    if (JSON.stringify(await demoCalls(page)).includes("Talos Labs check-up")) throw new Error("the write-up's text was recorded");
    if ((await page.locator(".chat-notice").count()) !== noticesBefore) throw new Error("a saved write-up drew a notice");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-writeup-cancelled" }, async () => {
    await opening(`${C}&writeup_save=cancelled`);
    await chip(page, "Write this up");
    const noticesBefore = await page.locator(".chat-notice").count();
    await card(page, "write_up").locator("button.guided-link.chat-writeup-save").click();
    await page.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls ?? []).some((c) => c.kind === "writeup_save"), undefined, { timeout: STEP_TIMEOUT });
    await settle(page);
    if ((await page.locator(".chat-writeup-saved").count()) !== 0) throw new Error("a cancelled save reads Saved.");
    if ((await page.locator(".chat-notice").count()) !== noticesBefore) throw new Error("a cancelled save drew a notice");
    await assertChatScreen(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "chat-model-remind" }, async () => {
    // The model names remind_rule: the reminder answer lands after the block, one call.
    await opening(`${C}&chat_reply=remind`);
    await sendText(page, "Could you bring this up another time?");
    await modelReady(page);
    // The reminder line sits in the collapsed idle card when the model named the live item, else in its own message.
    await page.locator(".chat-card, .chat-app").filter({ hasText: "OK. I'll bring it up tomorrow:" }).first().waitFor({ timeout: STEP_TIMEOUT });
    if (Object.keys(await reminders()).length === 0) throw new Error("the model's reminder wrote nothing");
    await assertChatScreen(page, { calls: 1 });
  });
  await visit({ name: "chat-model-investigate-dropped" }, async () => {
    // The model names investigate while its port is gated: the reply lands, the validator drops the intent, no card, one call.
    await opening(`${C_LICENSED}&chat_reply=investigate`);
    await sendText(page, "Could you take a closer look at that area?");
    await modelReady(page);
    if ((await page.locator(".chat-card").count()) !== 1) throw new Error("a card landed from a dropped investigate intent");
    if ((await page.locator(".chat-notice").count()) !== 0) throw new Error("a notice landed from a dropped investigate intent");
    await assertChatScreen(page, { calls: 1 });
  });
  /* JOURNAL region (DESIGN-JOURNAL sections 5 and 8): the "What did you check?" answer, authored from the scope document at zero calls. */
  const SCOPE = '.chat-app[data-label="scope"]';
  const SCOPE_ROW = ["What's next?", "Show me the list", "Check again"];
  /** The scope message holds no machine text, at most four chips, and the demo recorded no chat call and no URL. */
  const assertScope = async (options: { gaps: number; link: boolean; row: readonly string[]; primaries?: number }): Promise<void> => {
    const message = page.locator(SCOPE).last();
    await message.waitFor({ timeout: STEP_TIMEOUT });
    const text = (await message.textContent()) ?? "";
    if (/\/|TL-MAC-|sig\.|probe\./.test(text)) throw new Error(`the scope message carries machine text: ${text}`);
    if ((await message.locator("ul.chat-scope-gaps li").count()) !== options.gaps) throw new Error(`expected ${options.gaps} gap rows, found ${await message.locator("ul.chat-scope-gaps li").count()}`);
    if ((await message.locator("button.guided-link").filter({ hasText: /^Open Settings$/ }).count()) !== (options.link ? 1 : 0)) throw new Error(`the Settings link is ${options.link ? "missing" : "drawn on the empty line"}`);
    if ((await message.locator(".button-primary, .chat-card").count()) !== 0) throw new Error("the scope message draws a card or a primary");
    const chips = await page.locator("button.chat-chip").allTextContents();
    if (chips.length > 4) throw new Error(`the chip row holds ${chips.length}`);
    if (JSON.stringify(chips) !== JSON.stringify(options.row)) throw new Error(`expected the row ${JSON.stringify(options.row)}, found ${JSON.stringify(chips)}`);
    await assertNotRecorded(page, "chat");
    await assertChatScreen(page, { calls: 0, primaries: options.primaries ?? 0 });
  };
  await visit({ name: "chat-scope" }, async () => {
    // The dev machine's opening has undone steps, so the chip is reached by typing its label, which routes as the chip.
    await opening(`${C_LICENSED}&journal=week`);
    await sendText(page, "What did you check?");
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW, primaries: 1 });
    await page.locator(`${SCOPE} h2.chat-headline`).filter({ hasText: "Here is what I checked." }).waitFor({ timeout: STEP_TIMEOUT });
    for (const line of [/^Last full check: /, /I read 15 of 17 areas\./, /^I couldn't read: /, /^The menu bar watch ran 168 times in 7 days and saw 2 changes\.$/, /^Fixed in Talos in the last 30 days: 3\.$/, /^What I can't see:$/, /^You can save the whole log from Settings\.$/]) {
      await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: line }).waitFor({ timeout: STEP_TIMEOUT });
    }
    // The seed's 31 calls (24 by the watch, 7 in the chat) plus the readings the demo itself asked for on landing, which the log keeps: the three figures add up.
    const calls = /^Your AI was asked (\d+) times: 24 by the watch, (\d+) in the chat\.$/.exec((await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: /^Your AI was asked/ }).textContent()) ?? "");
    if (calls === null || Number(calls[1]) !== 24 + Number(calls[2]) || Number(calls[2]) < 7) throw new Error(`the calls line does not add up: ${calls?.[0] ?? "missing"}`);
  });
  await visit({ name: "chat-scope-empty" }, async () => {
    // The hardened fixture has nothing to fix, so the chip sits third in the nothing row and is tapped; daily_reading=1 spares the demo's own reading call, so the empty seed stays empty.
    await opening(`reset=1&fixture=hardened&onboarded=1&delay=0&provider=chatgpt&ai=available&licensed=1&journal=empty&daily_reading=1&memory=${stored}`);
    const row = await page.locator("button.chat-chip").allTextContents();
    if (JSON.stringify(row) !== JSON.stringify(["Show me the list", "Check again", "What did you check?"])) throw new Error(`the nothing row is ${JSON.stringify(row)}`);
    await chip(page, "What did you check?");
    await assertScope({ gaps: 0, link: false, row: ["Show me the list", "Check again"] });
    const lines = await page.locator(`${SCOPE} .chat-scope > p`).allTextContents();
    if (JSON.stringify(lines) !== JSON.stringify(["I haven't kept a log yet. Run a check-up and I'll have one."])) throw new Error(`the empty journal reads ${JSON.stringify(lines)}`);
    if ((await page.locator(`${SCOPE} h2`).count()) !== 0) throw new Error("the empty line carries a headline");
  });
  await visit({ name: "chat-scope-typed" }, async () => {
    // A typed coverage form, then the Settings link, which navigates and leaves the transcript intact on the way back.
    await opening(`${C_LICENSED}&journal=week`);
    await sendText(page, "what can't you see?");
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW, primaries: 1 });
    await page.locator(`${SCOPE} button.guided-link`).filter({ hasText: /^Open Settings$/ }).click();
    await heading(page, "Settings");
    await page.locator("button.toolbar-back").click();
    await page.locator(SCOPE).waitFor({ timeout: STEP_TIMEOUT });
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW, primaries: 1 });
  });
  await visit({ name: "chat-scope-watch-off" }, async () => {
    // coverage=off flips the published watch state, so the watch line reads off though the week seed's cycles ran.
    await opening(`${C_LICENSED}&coverage=off&journal=week`);
    await sendText(page, "What did you check?");
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW, primaries: 1 });
    await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: /^The menu bar watch is off, so nothing was checked between check-ups\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: /^The menu bar watch ran/ }).count()) !== 0) throw new Error("the count line is drawn with the watch off");
  });
  /* Wide window (iteration 5, was the seamless chat pass): the column centred, the composer and foot on it, no sideways scroll, on the chat and on the plan. */
  await visit({ name: "chat-wide", size: WIDE, schemes: ["light"] }, async () => {
    await page.setViewportSize(WIDE);
    await opening(C);
    await assertWide(page, WIDE.width, "chat");
    await goto(DEV);
    await guidedTitle(page, "I found 3 things to fix.");
    await assertWide(page, WIDE.width, "guided");
    await opening(C);
    await assertWide(page, WIDE.width, "chat");
    await assertChatScreen(page, { calls: 0 });
  });
  await page.setViewportSize(SIZES[0] ?? { width: 1100, height: 760 });
}

/** The WebKit pass (qa/webkit.ts): the chat opening and the first frame after Enter, read the way walkChat reads them. */
export async function walkChatWebKit(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  const stored = encodeURIComponent(JSON.stringify({ version: 1, aiLastAvailable: { provider: "chatgpt", at: new Date().toISOString() } }));
  const C = `reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available&memory=${stored}`;
  const opening = async (query: string, options: { paced?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
    await page.locator(".guided-shell .chat").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat-headline").first().waitFor({ timeout: STEP_TIMEOUT });
  };
  await visit({ name: "chat-opening-webkit" }, async () => {
    await opening(C);
    await page.locator(".chat-headline").filter({ hasText: /I found \d+ things to fix\./ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat .guided-urgent").filter({ hasText: "One of these is urgent." }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the opening draws a model block with no brief on disk");
    if ((await page.locator("button.chat-chip").count()) !== 3) throw new Error(`expected three chips on the urgent opening, found ${await page.locator("button.chat-chip").count()}`);
    if (!(await firstFrame(page)).opening) throw new Error("the opening is not the first exchange");
    await assertChatScreen(page, { calls: 0 });
  });
  await visit({ name: "chat-model-waiting-webkit", volatile: true }, async () => {
    // Real pace, as chat-model-waiting: at pace=0 the still-waiting line would replace the Writing line before the read.
    await opening(`${C}&chat_first_partial=60000`, { paced: true });
    await sendText(page, "Why does the disk matter?");
    assertFirstFrame(await firstFrame(page));
    if ((await page.locator(".guided-model .chat-badge").count()) !== 0) throw new Error("a badge was drawn under the block");
    await assertChatScreen(page, { calls: 1 });
  });
}

/* DAILY region: the daily reading on the plan screen, the Overview and "Your week" (docs/DESIGN-DAILY.md section 8). */

/** The daily base: a live, licensed, enabled, calm demo watch, the day pinned so the seeds and the rows are stable. */
const DAILY_BASE = "reset=1&fixture=dev-machine&onboarded=1&delay=0&pace=0&licensed=1&today=2026-10-17";
const SCORE_ON_WORD_LINE = /\d+, (Good|Fair|Poor|At risk)/;

/** The word line (the plan line or the card's) carries the icon and the word, never a digit in the word nor the score on the line. */
async function assertDailyWord(page: Page, selector: string, word: string, clause?: string): Promise<void> {
  const line = page.locator(selector).first();
  await line.waitFor({ timeout: STEP_TIMEOUT });
  if ((await line.locator("svg").count()) === 0) throw new Error(`${selector} has no icon`);
  const text = (await line.locator("span.daily-word").textContent()) ?? "";
  if (text !== word) throw new Error(`${selector} reads "${text}", expected "${word}"`);
  if (/\d/.test(text)) throw new Error(`the daily word carries a digit: "${text}"`);
  const whole = (await line.textContent()) ?? "";
  if (SCORE_ON_WORD_LINE.test(whole)) throw new Error(`the score sits on the word line: "${whole}"`);
  if (clause !== undefined) {
    const got = (await line.locator("span.daily-clause").textContent()) ?? "";
    if (got !== clause) throw new Error(`the clause reads "${got}", expected "${clause}"`);
  }
}

/** The day's paragraph: one model block inside the card's .daily-model, after the bars, from ChatGPT with no badge and no control; never on the word line. */
async function assertDailyParagraph(page: Page, cardSelector: string): Promise<void> {
  const block = page.locator(`${cardSelector} .daily-model .guided-model.daily-brief`);
  await block.waitFor({ timeout: STEP_TIMEOUT });
  if ((await page.locator(".guided-model").count()) !== 1) throw new Error("more than one model block on the screen");
  if ((await block.getAttribute("data-provider")) !== "chatgpt") throw new Error("the paragraph is not from ChatGPT");
  await assertModelMark(page);
  if ((await block.locator("button, a").count()) !== 0) throw new Error("the paragraph holds a control");
  const text = ((await block.locator(".model-text").textContent()) ?? "").trim();
  if (/\d/.test(text) || /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(text)) throw new Error(`the paragraph carries a number or a day: "${text}"`);
  const placed = await page.evaluate((sel) => {
    const bars = document.querySelector(`${sel} .daily-week`);
    const model = document.querySelector(`${sel} .daily-model .guided-model`);
    if (bars === null || model === null) return "missing";
    return (bars.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ? "ok" : "above";
  }, cardSelector);
  if (placed !== "ok") throw new Error(`the paragraph is ${placed}: it belongs under everything authored`);
  if ((await page.locator(".daily-word-line .guided-model, .guided-daily .guided-model").count()) !== 0) throw new Error("the paragraph sits on the word line");
}

/** The week screen: the strip title, the full card, no primary, at most one link. */
async function assertWeekScreen(page: Page): Promise<void> {
  await page.locator(".guided-strip-title").filter({ hasText: "Your week" }).waitFor({ timeout: STEP_TIMEOUT });
  await page.locator(".guided .daily-card").waitFor({ timeout: STEP_TIMEOUT });
  const primaries = await page.locator(".guided .button-primary").count();
  if (primaries !== 0) throw new Error(`the week screen has ${primaries} primary button(s)`);
  const links = await page.locator(".guided .guided-link").count();
  if (links > 1) throw new Error(`the week screen has ${links} guided links`);
  const bars = await page.locator(".guided .daily-card svg.daily-bars").count();
  if (bars !== 2) throw new Error(`expected the week and month bars, found ${bars}`);
  if ((await page.locator(".guided .daily-card li.daily-day-row").count()) === 0) throw new Error("the week screen has no day rows");
}

/** The expert home with the daily card first in the grid, then "Your week". */
async function openWeek(page: Page): Promise<void> {
  await heading(page, "Overview");
  await page.getByRole("button", { name: "Run check-up" }).click();
  await page.locator(".expert-grid .daily-card").waitFor({ timeout: STEP_TIMEOUT });
  await page.locator(".daily-card button.link-button").filter({ hasText: "Your week" }).click();
  await assertWeekScreen(page);
}

export async function walkDaily(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  const goto = async (query: string, options: { reducedMotion?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: options.reducedMotion === true ? "reduce" : "no-preference" });
    // The query overrides the base (demo-boot reads the first value of a repeated param, so a second fixture= would be ignored).
    const params = new URLSearchParams(DAILY_BASE);
    for (const [key, value] of new URLSearchParams(query)) params.set(key, value);
    await page.goto(`${baseUrl}/?${params.toString()}`);
  };
  const plan = async (query: string) => {
    await goto(query);
    // Licensed, the plan counts every fix: "I found 8 things to fix." on the dev machine.
    await guidedTitle(page, /^I found \d+ things to fix\.$/);
    await assertGuidedScreen(page);
  };

  await visit({ name: "daily-plan-calm" }, async () => {
    await plan("");
    await assertDailyWord(page, ".guided p.guided-daily", "Calm.", "Day 30 of nothing changed.");
    const calls = await demoCalls(page);
    const landings = calls.filter((c) => c.kind === "dailyRecordLanding").length;
    const scores = calls.filter((c) => c.kind === "dailyRecordScore").length;
    if (landings !== 1) throw new Error(`expected one dailyRecordLanding, found ${landings}`);
    if (scores !== 1) throw new Error(`expected one dailyRecordScore, found ${scores}`);
  });
  await visit({ name: "daily-plan-look" }, async () => {
    await plan("watch=look");
    await assertDailyWord(page, ".guided p.guided-daily", "Worth a look.", "One thing to look at.");
  });
  await visit({ name: "daily-plan-act" }, async () => {
    await plan("watch=act");
    if ((await page.locator(".guided-daily").count()) !== 0) throw new Error("the plan line is drawn on an act-now day");
  });
  await visit({ name: "daily-plan-checked" }, async () => {
    await plan("daily=checked");
    await assertDailyWord(page, ".guided p.guided-daily", "Checked.", "The watch didn't run.");
  });
  await visit({ name: "daily-plan-none" }, async () => {
    await plan("daily=none");
    if ((await page.locator(".guided-daily").count()) !== 0) throw new Error("the plan line is drawn with no daily row");
  });
  await visit({ name: "daily-overview-calm" }, async () => {
    await goto("guided=0");
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await page.locator(".expert-grid .daily-card").waitFor({ timeout: STEP_TIMEOUT });
    const first = await page.locator(".expert-grid > *").first().getAttribute("class");
    if (!(first ?? "").includes("daily-card")) throw new Error(`the grid starts with "${first}", not the daily card`);
    const second = await page.locator(".expert-grid > *").nth(1).getAttribute("class");
    if (!(second ?? "").includes("score-card")) throw new Error(`the score card is not second in the grid: "${second}"`);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.");
    if ((await page.locator(".daily-card button.link-button").filter({ hasText: "Your week" }).count()) !== 1) throw new Error("the Overview card has no Your week link");
  });
  await visit({ name: "daily-week-calm" }, async () => {
    await goto("guided=0");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.", "Day 30 of nothing changed.");
    if ((await page.locator(".guided .guided-link").count()) !== 0) throw new Error("a calm week shows a link");
  });
  // After the shot: the strip's Back returns to the Overview.
  await back(page);
  await heading(page, "Overview");
  await visit({ name: "daily-week-fix" }, async () => {
    await goto("daily=fix&guided=0");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.");
    await page.locator(".daily-day-row").filter({ hasText: "1 thing got fixed" }).waitFor({ timeout: STEP_TIMEOUT });
  });
  /* AI presence region (DESIGN-DAILY section 4): the day's paragraph on the week screen and the Overview card, from the seeded slot. */
  await visit({ name: "daily-week-fix-reading" }, async () => {
    await goto("daily=fix&daily_reading=1&provider=chatgpt&ai=available&guided=0");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.");
    await assertDailyParagraph(page, ".guided .daily-card");
    await assertWeekScreen(page);
  });
  await back(page);
  await heading(page, "Overview");
  await visit({ name: "daily-overview-reading" }, async () => {
    await goto("daily=fix&daily_reading=1&provider=chatgpt&ai=available&guided=0");
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await page.locator(".expert-grid .daily-card").waitFor({ timeout: STEP_TIMEOUT });
    await assertDailyParagraph(page, ".expert-grid .daily-card");
  });
  await visit({ name: "daily-week-act" }, async () => {
    await goto("daily=act&watch=act&guided=0");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Act now.");
    const cue = await page.locator(".guided .daily-card[data-daily='act']").count();
    if (cue !== 1) throw new Error("the act week has no cue bar");
    const showMe = page.locator(".guided .guided-link").filter({ hasText: "Show me" });
    if ((await showMe.count()) !== 1) throw new Error("the act week has no Show me link");
  });
  await visit({ name: "daily-week-fog" }, async () => {
    // Every landing scores the dev machine, which would clear the fog; the unreadable fixture lands unscored and keeps it.
    await goto("daily=fog&fixture=all-unavailable&guided=0");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Couldn't check.", "Nothing I could read today.");
    await page.locator(".daily-card .daily-fog").filter({ hasText: /^I couldn't check \d+ areas\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    // An unscored check-up has no held line: "0 of n held" and "No check-up today." would both be false.
    if ((await page.locator(".daily-card .daily-held").count()) !== 0) throw new Error("the held line is drawn on an unscored check-up");
  });
  await visit({ name: "daily-week-first" }, async () => {
    await goto("daily=first&guided=0");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.", "First check-up.");
    const bars = await page.locator(".guided .daily-card svg.daily-bars").first().locator("rect.daily-bar:not(.daily-bar-null)").count();
    if (bars !== 1) throw new Error(`the first week draws ${bars} bars, expected one`);
  });
  await visit({ name: "daily-week-none" }, async () => {
    await goto("daily=none&guided=0");
    await heading(page, "Overview");
    await page.getByRole("button", { name: "Run check-up" }).click();
    await page.locator(".expert-grid .score-card").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".daily-card").count()) !== 0) throw new Error("the daily card is drawn with no row");
    const first = await page.locator(".expert-grid > *").first().getAttribute("class");
    if (!(first ?? "").includes("score-card")) throw new Error(`the grid starts with "${first}", not the score card`);
  });
  await visit({ name: "daily-week-reduced-motion" }, async () => {
    await goto("guided=0", { reducedMotion: true });
    await openWeek(page);
    const moving = await page.evaluate(() => Array.from(document.querySelectorAll(".daily-bars rect")).filter((rect) => getComputedStyle(rect).animationName !== "none" || getComputedStyle(rect).transform !== "none").length);
    if (moving !== 0) throw new Error(`${moving} bar(s) still animate under reduced motion`);
  });
  /* Wide window (iteration 5): the week screen is centred with no sideways scroll. */
  await visit({ name: "daily-wide", size: WIDE, schemes: ["light"] }, async () => {
    await page.setViewportSize(WIDE);
    await goto("daily=fix&guided=0");
    await openWeek(page);
    await assertWide(page, WIDE.width, "guided");
  });
  await page.setViewportSize(SIZES[0] ?? WIDE);
}

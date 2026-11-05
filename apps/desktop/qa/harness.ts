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

/** Applies the app's documented internal palette override; OS preference alone leaves the product light. */
export async function setDemoTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.evaluate(value => {
    const style = document.createElement("style");
    style.id = "qa-theme-switch-no-transition";
    style.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head.append(style);
    if (value === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    void getComputedStyle(document.body).color;
  }, theme);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await page.evaluate(() => document.getElementById("qa-theme-switch-no-transition")?.remove());
  const expectedForeground = theme === "dark" ? "rgb(246, 237, 230)" : "rgb(44, 33, 28)";
  await page.waitForFunction((foreground) => {
    const body = document.body;
    const pane = document.querySelector(".pane-chat");
    return getComputedStyle(document.documentElement).colorScheme === (foreground === "rgb(246, 237, 230)" ? "dark" : "light")
      && getComputedStyle(body).color === foreground
      && pane !== null
      && getComputedStyle(pane).color === foreground;
  }, expectedForeground, { timeout: 2_000 });
  const actual = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute("data-theme"),
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    canvas: getComputedStyle(document.documentElement).getPropertyValue("--bg-canvas").trim(),
    foreground: getComputedStyle(document.documentElement).getPropertyValue("--fg").trim(),
    bodyForeground: getComputedStyle(document.body).color,
    chatForeground: document.querySelector(".pane-chat") === null ? null : getComputedStyle(document.querySelector(".pane-chat")!).color,
  }));
  const expected = theme === "dark"
    ? { theme: "dark", colorScheme: "dark", canvas: "#241b18", foreground: "#f6ede6", bodyForeground: expectedForeground, chatForeground: expectedForeground }
    : { theme: null, colorScheme: "light", canvas: "#f5efe8", foreground: "#2c211c", bodyForeground: expectedForeground, chatForeground: expectedForeground };
  if (actual.theme !== expected.theme || actual.colorScheme !== expected.colorScheme || actual.canvas !== expected.canvas || actual.foreground !== expected.foreground || actual.bodyForeground !== expected.bodyForeground || actual.chatForeground !== expected.chatForeground) {
    throw new Error(`The ${theme} demo palette did not apply: ${JSON.stringify(actual)}`);
  }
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
  /** The sizes to capture; SIZES when absent (the home's result and chat states add 1512x900). */
  readonly sizes?: readonly { readonly width: number; readonly height: number }[];
  /** Captured as the window shows it: no unroll and no viewport growth (the home: the panel scrolls alone, the 900 stack keeps its sticky feet). */
  readonly viewport?: boolean;
  /** A chat state: under 1100 px wide the shell is scrolled to the chat pane first, as the mock reads. */
  readonly stacked?: boolean;
  /** A selector scrolled into view before the capture under 1100 px wide (the walk card in the stacked panel). */
  readonly reveal?: string;
}

/** Called once per screen. `reach` performs the steps that lead to it and may be called again when the shot is volatile. */
export type Visit = (shot: Shot, reach: () => Promise<void>) => Promise<void>;

const STEP_TIMEOUT = 20_000;

/* P0 (DESIGN-SIMPLE section 1): no sidebar. The home is the one root; the expert screens are reached through the panel's "Full check-up" link and Settings through the strip's gear. */

/** Presses the strip's Back until none remains: the home. */
async function goHome(page: Page): Promise<void> {
  const backButton = page.locator("header.title-strip button.toolbar-back");
  while ((await backButton.count()) !== 0) {
    await backButton.first().click();
    await page.waitForTimeout(50);
  }
}

/** Home, then the panel foot's "Full check-up" link (DESIGN-HOME-V2 section 2), then the Overview route, titled "Full check-up", with its score settled. */
async function openOverview(page: Page): Promise<void> {
  await goHome(page);
  await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: STEP_TIMEOUT });
  // The foot's link, or the primary itself when free draws nothing urgent (DESIGN-TIERS 1.1).
  await page.locator(".panel-foot button", { hasText: "Full check-up" }).first().click();
  await heading(page, "Full check-up");
  await settleScore(page);
}

/** The Overview, then the score card's own "All checks" link into the list. */
async function openFindings(page: Page): Promise<void> {
  await openOverview(page);
  await page.locator(".screen.overview .score-card button.guided-link", { hasText: "All checks" }).click();
  await heading(page, "All checks");
}

/** The strip's gear, unless Settings is already up. */
async function openSettings(page: Page): Promise<void> {
  if ((await page.getByRole("heading", { name: "Settings", level: 1 }).count()) !== 0) return;
  await page.locator("header.title-strip button.strip-gear").click();
  await heading(page, "Settings");
}

/** The strip's "‹ Back" in both shells, drawn when a route sits under the current one. */
async function back(page: Page): Promise<void> {
  await page.locator("header.title-strip button.toolbar-back").click();
}

async function heading(page: Page, name: string | RegExp, level: 1 | 2 | 3 = 1): Promise<void> {
  await page.getByRole("heading", { name, level }).first().waitFor({ timeout: STEP_TIMEOUT });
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

/** Waits for a paced launch check-up to land the opening and asserts it is not reached before the floor, counted from `started`. */
async function pacedCheckUp(page: Page, floorMs: number, started: number): Promise<void> {
  await page.locator(".panel[data-view='diagnosing']").waitFor({ timeout: STEP_TIMEOUT });
  await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: 40_000 });
  const took = Date.now() - started;
  if (took < floorMs) throw new Error(`the opening was reached after ${took} ms, before the ${floorMs} ms floor`);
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

/** The score card's tiles, label to number. */
async function assertTiles(page: Page, want: Readonly<Record<string, number>>): Promise<void> {
  const items = page.locator(".grid-stats li");
  const got: Record<string, number> = {};
  for (let i = 0; i < (await items.count()); i += 1) got[(await items.nth(i).locator("small").textContent()) ?? ""] = Number(await items.nth(i).locator("b").textContent());
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`the tiles read ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
}

/** A free group: the rows drawn by name, then one count line, with Unlock only on the screen's first. */
async function assertCountedGroup(page: Page, selector: string, ids: readonly string[], line: string, unlock: boolean): Promise<void> {
  const group = page.locator(selector);
  await group.waitFor({ timeout: STEP_TIMEOUT });
  const drawn = await group.locator(".finding-card").evaluateAll((cards) => cards.map((c) => c.getAttribute("data-rule-id")));
  if (JSON.stringify(drawn) !== JSON.stringify(ids)) throw new Error(`${selector} draws ${JSON.stringify(drawn)}, expected ${JSON.stringify(ids)}`);
  const text = await group.locator(".locked-line-text").evaluate((p) => p.firstChild?.textContent ?? "");
  if (text !== line) throw new Error(`${selector} counts "${text}", expected "${line}"`);
  if ((await group.getByRole("button", { name: "Unlock" }).count()) !== (unlock ? 1 : 0)) throw new Error(`${selector} ${unlock ? "has no" : "has an"} Unlock`);
}

/** The fix card's action row by button text. */
async function assertActions(page: Page, names: readonly string[]): Promise<void> {
  const got = (await page.locator(".fix-card .fix-action-row button").allTextContents()).map((t) => t.trim());
  if (JSON.stringify(got) !== JSON.stringify(names)) throw new Error(`the fix card's actions read ${JSON.stringify(got)}, expected ${JSON.stringify(names)}`);
}

/** Every screen the QA scripts cover, in order. The walk keeps SPA state between shots. */
export async function walk(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  // Every shot that is not about pacing collapses the scan schedule. The expert screens sit over the home (DESIGN-SIMPLE section 1):
  // every shot boots the home, lets the launch check-up land, and reaches the Overview through the panel foot's "Full check-up" link.
  const url = (query: string, options: { paced?: boolean } = {}) => `${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`;
  const goto = async (query: string, options: { paced?: boolean; reducedMotion?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: options.reducedMotion === true ? "reduce" : "no-preference" });
    await page.goto(url(query, options));
  };
  const LICENSED = "reset=1&fixture=dev-machine&licensed=1&onboarded=1&delay=0";
  /** A hidden item's page, reached the way the design names: its page open, the licence removed in Settings, then Back. */
  const openHiddenFinding = async () => {
    await goto(LICENSED);
    await openFindings(page);
    await openCard(page, /A shared folder has no password/);
    await openSettings(page);
    await page.locator("section[aria-labelledby='licence-heading']").getByRole("button", { name: "Remove" }).click();
    await page.locator("section[aria-labelledby='licence-heading']").getByPlaceholder("Paste your licence key").waitFor({ timeout: STEP_TIMEOUT });
    await back(page);
    await heading(page, "This item is in the full version");
  };

  // Dev machine, unlicensed, on-device AI. The free version (DESIGN-TIERS 1.4, 1.5): 001 in full, the rest counted.
  await visit({ name: "overview-dev-machine" }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0");
    await openOverview(page);
    await heading(page, "To fix", 2);
  });
  await visit({ name: "overview-free" }, async () => {
    await assertTiles(page, { "To fix": 8, "Set aside": 2, "For you to check": 3, "Couldn't check": 1 });
    await assertCountedGroup(page, "section[aria-labelledby='to-fix']", ["TL-MAC-001"], "7 more things to fix in the full version.", true);
    await assertCountedGroup(page, "#set-aside", ["TL-MAC-014"], "1 more in the full version.", false);
    if ((await page.getByRole("button", { name: "Unlock" }).count()) !== 1) throw new Error("one Unlock on the Full check-up");
  });
  await visit({ name: "findings-dev-machine" }, async () => {
    await openFindings(page);
    await heading(page, "All checks");
  });
  await visit({ name: "findings-free" }, async () => {
    await assertCountedGroup(page, "section[aria-labelledby='group-to-fix']", ["TL-MAC-001"], "7 more things to fix in the full version.", true);
    await assertCountedGroup(page, "section[aria-labelledby='group-set-aside']", ["TL-MAC-014"], "1 more in the full version.", false);
    if ((await page.getByRole("button", { name: "Unlock" }).count()) !== 1) throw new Error("one Unlock on All checks");
    // Free offers no in-app fix, so 017 reads Steps and 025 its pane.
    const cost = async (id: string) => (await page.locator(`.finding-card[data-rule-id="${id}"] .finding-card-cost`).textContent())?.trim();
    if ((await cost("TL-MAC-017")) !== "Steps" || (await cost("TL-MAC-025")) !== "Open System Settings") throw new Error("the review rows carry an in-app cost word");
  });
  await visit({ name: "finding-free-dev-machine" }, async () => {
    await openCard(page, /Your disk is not locked/);
    await heading(page, "How to fix it", 2);
    await assertActions(page, ["Open System Settings"]);
  });
  await visit({ name: "finding-review-free" }, async () => {
    await back(page);
    await heading(page, "All checks");
    await openCard(page, /Some apps open when you log in/);
    await assertActions(page, ["Open System Settings"]);
    await page.locator(".fix-card .fix-unfolded .fix-steps li").first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("details.fix-manual").count()) !== 0) throw new Error("the free steps are folded");
    await page.getByRole("region", { name: "I can do this for you in the full version" }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "overview-free-no-urgent" }, async () => {
    await goto("reset=1&fixture=filevault-on&onboarded=1&delay=0");
    await openOverview(page);
    const value = await page.locator(".score-meter [role='meter']").getAttribute("aria-valuenow");
    if (value !== "54") throw new Error(`the meter reads ${value}, expected 54`);
    await heading(page, "Your Mac has gaps worth closing.", 2);
    await assertCountedGroup(page, "section[aria-labelledby='to-fix']", [], "All 7 are in the full version.", true);
  });
  // The shot keeps its name from v0.2; the rows now carry no inline action, so it asserts the row shape. Free draws one row, so it runs licensed.
  await visit({ name: "overview-inline-actions" }, async () => {
    await goto(LICENSED);
    await openOverview(page);
    const rows = page.locator("section[aria-labelledby='to-fix'] article.finding-card");
    if ((await rows.count()) < 3) throw new Error("the To fix card should list at least three rows");
    if ((await rows.locator("button").count()) > 0) throw new Error("a finding row carries no inline action; the row opens the finding");
    if ((await rows.locator(".finding-card-cost").count()) < 3) throw new Error("each row names how the fix is applied");
    if ((await rows.and(page.locator(".finding-fail.finding-sev-critical, .finding-fail.finding-sev-high")).count()) === 0) throw new Error("a critical or high row carries the severity cue class");
  });
  await visit({ name: "findings-cost-words" }, async () => {
    await openFindings(page);
    for (const word of ["Fix in app", "Open System Settings", "Steps"]) await page.locator(".finding-card-cost").filter({ hasText: word }).first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-hidden" }, async () => {
    await openHiddenFinding();
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 1) throw new Error("one licence field on the hidden page");
    if ((await page.locator(".fix-card, .ai-card, .recheck, .accept-offer").count()) !== 0) throw new Error("the hidden page draws more than the lock card");
  });
  // The valid line shows for 800 ms before the lock gives way, so every capture pastes afresh.
  await visit({ name: "lock-licence-pasted", volatile: true }, async () => {
    await openHiddenFinding();
    const lock = page.getByRole("region", { name: "This item is in the full version" });
    await lock.getByPlaceholder("Paste your licence key").fill(DEMO_LICENSE_KEY_PASTED);
    await lock.locator(".licence-valid").waitFor({ timeout: STEP_TIMEOUT });
    await heading(page, /A shared folder has no password/);
    await heading(page, "How to fix it", 2);
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "settings-reduced" }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0");
    await openSettings(page);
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
  // No licence, ChatGPT stored: 001's page explains, and carries no offer since it is critical.
  const FREE_CONNECTED = "reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available";
  await visit({ name: "explain-free" }, async () => {
    await goto(FREE_CONNECTED);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /Your disk is not locked/);
    const card = page.locator(".ai-card[data-ai-state='available_idle']");
    await card.waitFor({ timeout: STEP_TIMEOUT });
    await card.getByRole("button", { name: "Explain this for me" }).waitFor({ timeout: STEP_TIMEOUT });
    // ChatGPT is stored but free uses On this Mac (DESIGN-TIERS F4), so the card never names ChatGPT.
    if (((await card.textContent()) ?? "").includes("ChatGPT")) throw new Error("the free AI card names ChatGPT, not Apple Intelligence");
    if ((await page.locator(".ai-card.ai-locked").count()) !== 0) throw new Error("the AI card is locked");
    if ((await page.locator(".lock").count()) !== 0) throw new Error("a critical item carries an offer");
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 0) throw new Error("a licence field on a critical item's page");
  });

  // Dev machine, licensed, on-device AI (fake).
  // The explanation is cached once it lands, so every capture starts from a fresh report.
  await visit({ name: "ai-streaming", volatile: true }, async () => {
    await goto(LICENSED);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /Your disk is not locked/);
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
    await openSettings(page);
    await page.getByText(/^Licensed, personal plan/).waitFor({ timeout: STEP_TIMEOUT });
  });
  for (const state of ["device_not_eligible", "apple_intelligence_not_enabled", "model_not_ready", "helper_unavailable"] as const) {
    await visit({ name: `ai-${state.replace(/_/g, "-")}` }, async () => {
      await goto(`${LICENSED}&ai=${state}`);
      await openOverview(page);
      await page.locator(`.ai-card[data-ai-state="${state}"]`).waitFor({ timeout: STEP_TIMEOUT });
    });
  }
  await visit({ name: "ai-failed" }, async () => {
    await goto(`${LICENSED}&explainer=network`);
    await openOverview(page);
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='failed']").waitFor({ timeout: STEP_TIMEOUT });
  });

  // Fix sheet. V1 runs no administrator command: the firewall is a pane route, 013 (forced to fail) is the in-app sheet, 029 takes a passphrase.
  await visit({ name: "finding-firewall-pane" }, async () => {
    await goto(LICENSED);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /The firewall is off/);
    await heading(page, "How to fix it", 2);
    await assertActions(page, ["Open System Settings"]);
    await page.locator(".fix-action-row").getByRole("button", { name: "Open System Settings" }).click();
    await page.getByText(/Watching for the change/).waitFor({ timeout: STEP_TIMEOUT });
    await assertRecorded(page, "openSettingsPane", "firewall");
    if ((await callsOf(page, "fixPreview")).length !== 0) throw new Error("the firewall's page previewed a fix");
  });
  const SCREEN_LOCK = /Your screen stays on too long/;
  await visit({ name: "fix-confirm-user" }, async () => {
    await goto(`${LICENSED}&fail=013`);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openFixSheet(page, SCREEN_LOCK, /./);
    await page.getByRole("dialog").getByText(/^Talos Labs will run (one command|\d+ commands) on this Mac\.$/).waitFor({ timeout: STEP_TIMEOUT });
    await page.getByRole("dialog").getByText(/^Currently /).waitFor({ timeout: STEP_TIMEOUT });
    await assertAboveFold(page.getByRole("dialog").locator(".sheet-actions .button-primary"), "the sheet's primary button");
    if ((await page.getByRole("dialog").getByText(/password/i).count()) !== 0) throw new Error("a fix sheet mentions a password");
    await assertRecorded(page, "fixPreview", "TL-MAC-013");
  });
  await visit({ name: "fix-running", volatile: true }, async () => {
    await goto(`${LICENSED}&fail=013&fix_delay=4000`);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openFixSheet(page, SCREEN_LOCK, /./);
    await page.getByRole("dialog").locator(".sheet-actions .button-primary").click();
    await page.getByText(/^Running \(1 of/).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-done" }, async () => {
    await page.getByText(/^Done\./).waitFor({ timeout: STEP_TIMEOUT });
    const calls = await demoCalls(page);
    if (!calls.some((c) => c.kind === "fixApply")) throw new Error(`no fixApply recorded: ${JSON.stringify(calls)}`);
    await assertNoUrlRecorded(page);
  });
  // wrong_password has no shot: no in-app fix raises the password dialog.
  const ERRORS = ["cancelled", "command_failed", "timeout", "precondition_changed", "plan_expired", "invalid_choice", "invalid_input", "not_in_catalog", "busy"] as const;
  for (const error of ERRORS) {
    await visit({ name: `fix-${error.replace(/_/g, "-")}` }, async () => {
      await goto(`${LICENSED}&fail=013&fix=${error}&fix_delay=0`);
      await openOverview(page);
      await openFindings(page);
      await heading(page, "All checks");
      await openFixSheet(page, SCREEN_LOCK, /./);
      await page.getByRole("dialog").locator(".sheet-actions .button-primary").click();
      await page.getByRole("dialog").getByRole("alert").waitFor({ timeout: STEP_TIMEOUT });
    });
  }
  await visit({ name: "fix-still-failing" }, async () => {
    await goto(`${LICENSED}&fail=013&fix=still_failing&fix_delay=0`);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openFixSheet(page, SCREEN_LOCK, /./);
    await page.getByRole("dialog").locator(".sheet-actions .button-primary").click();
    await page.getByText(/the check still fails/).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-passphrase" }, async () => {
    await goto(LICENSED);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openFixSheet(page, /A login key for other computers has no password/, /./);
    await page.getByLabel("New passphrase").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "fix-watching" }, async () => {
    await goto(LICENSED);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /Your disk is not locked/);
    await page.locator(".fix-action-row").getByRole("button", { name: "Open System Settings" }).click();
    await page.getByText(/Watching for the change/).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoUrlRecorded(page);
  });
  await visit({ name: "fix-passed" }, async () => {
    await goto(`${LICENSED}&poll_after=1`);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /Your disk is not locked/);
    await page.locator(".fix-action-row").getByRole("button", { name: "Open System Settings" }).click();
    await page.locator(".status-strip-passed").waitFor({ timeout: STEP_TIMEOUT });
  });

  // Iteration 5, watch side: 032 in the app (it fails on the dev machine), 034 a Sharing pane route (forced), the code blocks, and the Full Disk Access lines of a test build.
  await visit({ name: "finding-032-fix" }, async () => {
    await goto(LICENSED);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /Anyone nearby can send you files/);
    await heading(page, "How to fix it", 2);
    await page.locator(".fix-action-row").getByRole("button", { name: "Turn it off", exact: true }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-034-fix" }, async () => {
    await goto(`${LICENSED}&fail=034`);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /Your Mac is passing its internet on to others/);
    await heading(page, "How to fix it", 2);
    await assertActions(page, ["Open System Settings"]);
    await page.locator(".fix-action-row").getByRole("button", { name: "Open System Settings" }).click();
    await assertRecorded(page, "openSettingsPane", "sharing");
  });
  await visit({ name: "finding-ssh-keys" }, async () => {
    await goto(LICENSED);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /A login key for other computers has no password/);
    const fold = page.locator("details.fix-manual");
    await fold.locator("summary").click();
    await fold.locator("figure.code-block").first().waitFor({ timeout: STEP_TIMEOUT });
    await assertCodeBlocks(fold, 2, true);
    await fold.locator(".code-block-caption").filter({ hasText: "Asks you to type" }).first().waitFor({ timeout: STEP_TIMEOUT });
    await fold.locator(".code-block-caption").filter({ hasText: "keeps the .pem format" }).first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-sip" }, async () => {
    await goto(`${LICENSED}&fail=005`);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openCard(page, /A built-in safety guard is off/);
    const card = page.locator("section.fix-card");
    await card.locator("figure.code-block").first().waitFor({ timeout: STEP_TIMEOUT });
    await assertCodeBlocks(card, 1, true);
    if ((await card.locator("details.fix-manual").count()) > 0) throw new Error("a manual fix shows its block without a fold");
    if ((await card.locator(".code-block-caption").count()) > 0) throw new Error("csrutil enable is a user line with no caption");
  });
  await visit({ name: "fix-sheet-what-will-run" }, async () => {
    await goto(`${LICENSED}&fail=013&dev=1`);
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await openFixSheet(page, SCREEN_LOCK, /./);
    const plan = page.getByRole("dialog").locator("details.fix-plan");
    if ((await plan.getAttribute("open")) === null) throw new Error("Developer mode opens the What will run disclosure");
    await assertCodeBlocks(plan, 1, false);
    if ((await plan.locator(".code-block-caption").filter({ hasText: "Needs your password" }).count()) !== 0) throw new Error("an in-app line needs the password");
  });
  await visit({ name: "settings-permissions-dev" }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0&bundled=0");
    await openSettings(page);
    await heading(page, "Settings");
    await page.getByText("Not granted").first().waitFor({ timeout: STEP_TIMEOUT });
    await page.getByText("This is a test build, so it is not listed.").waitFor({ timeout: STEP_TIMEOUT });
    await page.getByText(/pnpm desktop:app/).waitFor({ timeout: STEP_TIMEOUT });
  });

  // Permissions, on the fixture where nothing could be read.
  await visit({ name: "permission-watching" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0");
    await openOverview(page);
    await page.getByRole("button", { name: "Open Full Disk Access" }).click();
    await page.locator("[data-permission-state='watching']").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "permission-granted" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0&fda_after=1");
    await openOverview(page);
    await page.getByRole("button", { name: "Open Full Disk Access" }).click();
    await page.locator("[data-permission-state='granted']").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "permission-reopen" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0");
    await openOverview(page);
    await page.getByRole("button", { name: "Open Full Disk Access" }).click();
    await page.locator("[data-permission-state='reopen_needed']").waitFor({ timeout: 25_000 });
  });
  await visit({ name: "permission-prompting" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1&delay=0&automation=not_determined");
    await openOverview(page);
    await page.getByRole("button", { name: "Allow" }).click();
    await page.locator("[data-permission-state='prompting']").waitFor({ timeout: STEP_TIMEOUT });
  });

  // Scanning pacing: the launch check-up at the real pace lands the opening no earlier than the floor, then the Overview through Details.
  await visit({ name: "overview-transition", volatile: true }, async () => {
    const started = Date.now();
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true });
    await pacedCheckUp(page, 6000, started);
    await openOverview(page);
    await sleep(100);
  });
  await visit({ name: "overview-after-reduced-motion" }, async () => {
    const started = Date.now();
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0", { paced: true, reducedMotion: true });
    await pacedCheckUp(page, 4500, started);
    await openOverview(page);
  });

  // Other fixtures.
  await visit({ name: "overview-all-unavailable" }, async () => {
    await goto("reset=1&fixture=all-unavailable&onboarded=1");
    await openOverview(page);
    await heading(page, "Nothing could be checked", 2);
    await heading(page, "Couldn't check", 2);
  });
  await visit({ name: "findings-all-unavailable" }, async () => {
    await openFindings(page);
    await heading(page, "All checks");
    await page.locator("section[aria-labelledby='group-couldn-t-check'] article.finding-card").first().waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-unknown-all-unavailable" }, async () => {
    await page.locator("section[aria-labelledby='group-couldn-t-check'] article.finding-card a.finding-card-title").first().click();
    await heading(page, /^Couldn't check whether/);
  });
  await visit({ name: "overview-hardened" }, async () => {
    await goto("reset=1&fixture=hardened&onboarded=1");
    await openOverview(page);
    await heading(page, "Nothing needs fixing", 2);
  });
  await visit({ name: "overview-fresh-install" }, async () => {
    await goto("reset=1&fixture=fresh-install&onboarded=1");
    await openOverview(page);
  });
  await visit({ name: "overview-windows-minimal" }, async () => {
    await goto("reset=1&fixture=windows-minimal&onboarded=1");
    await openOverview(page);
  });
  // The list is reached through the score card's "All checks" link, drawn on every fixture (DESIGN-SIMPLE section 5).
  await visit({ name: "findings-windows-minimal" }, async () => {
    await openFindings(page);
    await heading(page, "All checks");
    await page.getByText(/checks do not apply to this Mac\.$/).waitFor({ timeout: STEP_TIMEOUT });
  });
  /* Wide window (iteration 5): the Findings list, a finding, Settings and the Overview fill the width past the sidebar; the Overview again at 1800x1000. */
  await visit({ name: "expert-wide", size: WIDE, schemes: ["light"] }, async () => {
    await page.setViewportSize(WIDE);
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0");
    await openOverview(page);
    await openFindings(page);
    await heading(page, "All checks");
    await assertWide(page, WIDE.width, "expert");
    // Free counts the firewall, so the wide finding is the one it shows.
    await openCard(page, /Your disk is not locked/);
    await heading(page, "How to fix it", 2);
    await assertWide(page, WIDE.width, "expert");
    await openSettings(page);
    await heading(page, "Settings");
    await assertWide(page, WIDE.width, "expert");
    await openOverview(page);
    await heading(page, "Full check-up");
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

/** A viewport shot keeps the layout as the window shows it and freezes motion only, so the entrance and the shimmer never blur a frame. */
const FREEZE_CSS = "*, *::before, *::after { transition: none !important; animation: none !important; }";

export async function freezePage(page: Page): Promise<void> {
  await page.evaluate((css) => {
    if (document.getElementById("qa-freeze") !== null) return;
    const style = document.createElement("style");
    style.id = "qa-freeze";
    style.textContent = css;
    document.head.appendChild(style);
  }, FREEZE_CSS);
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
export async function captureWholeScreen(page: Page, size: { width: number; height: number }, scheme: Scheme, file: string, options: { fixed?: boolean; unroll?: boolean } = {}): Promise<void> {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: scheme });
  // Park the pointer so the row under the last click is not captured in its hover state.
  await page.mouse.move(0, 0);
  if (options.unroll === false) await freezePage(page);
  else await unrollPage(page);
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

/** The pasted demo key, for the result panel's licence field. */
const GUIDED_KEY = DEMO_LICENSE_KEY_PASTED;
/** Settings.tsx FREE_LINE and PAID_LINE: the Licence section's two lines while unlicensed. */
const SETTINGS_FREE_LINE = "Free: the check-up, how to fix urgent things yourself, and AI on this Mac";
const SETTINGS_PAID_LINE = "A licence lets me fix things for you. It adds Check again, the menu bar watch and answers from your own AI plan.";
/** CONNECT.billed under the paid line, with the two providers the demo offers. */
const SETTINGS_BILLED_LINE = "ChatGPT or Claude use is billed to your own plan.";
const DEV = "reset=1&fixture=dev-machine&onboarded=1&delay=0";

/** A synthetic blur pauses the guide's auto-advance and stale timers, so a done line can be captured. */
export async function assertGuidedScreen(page: Page, options: { primaries?: number; foldLink?: boolean; fold?: boolean; links?: number } = {}): Promise<void> {
  const want = options.primaries ?? 1;
  const primaries = await page.locator(".guided .button-primary").count();
  if (primaries !== want) throw new Error(`expected ${want} primary button(s), found ${primaries}`);
  const links = await page.locator(".guided .guided-link").count();
  const most = options.links ?? 1;
  if (links > most) throw new Error(`expected at most ${most} guided link(s), found ${links}`);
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

async function guidedTitle(page: Page, name: string | RegExp): Promise<void> {
  await page.locator(".guided h1").filter({ hasText: name }).first().waitFor({ timeout: STEP_TIMEOUT });
}

async function primary(page: Page, name: string | RegExp): Promise<void> {
  await page.locator(".guided .button-primary").filter({ hasText: name }).first().click();
}

async function link(page: Page, name: string | RegExp): Promise<void> {
  await page.locator(".guided .guided-link").filter({ hasText: name }).first().click();
}

/* HOME region (DESIGN-HOME-V2 sections 1 and 2): the check-up panel beside the chat in every phase; the ready, diagnosing, stopped and failed states, then the wide window. */

/** The home's result and chat shots are captured at the two app sizes and at 1512x900, always as the window shows them. */
const HOME_SIZES: readonly { width: number; height: number }[] = [...SIZES, { width: 1512, height: 900 }];
const FIRST_RUN_TITLE = "Let's check your Mac.";
const FIRST_RUN_BODY = "I'll look at your Mac's safety settings and tell you how it stands. Nothing leaves your Mac.";
const FIRST_RUN_META = "About a minute. You can stop at any time.";
const DIAGNOSING_TITLE = "Checking your Mac.";
const DIAGNOSING_PRIVACY = "Nothing leaves your Mac. I read settings, never your files.";
const PROMPTING_LINE = "macOS is asking whether Talos Labs may read your login items.";
const READY_CHIPS = "What will you read? · Does this leave my Mac?";
const DIAGNOSING_CHIPS = "What are you reading? · Does this leave my Mac?";
const READY_LINE = "Hello. Tap Check my Mac and I'll look at your settings.";
const DIAGNOSING_LINE = "I'm reading your Mac now. It takes about a minute.";

/** The home's shell: one strip with the gear alone (none before onboarding), no Back, no sidebar, the panel and the chat pane inside `.home-split`. */
async function assertHomeShell(page: Page, options: { gear?: boolean } = {}): Promise<void> {
  if ((await page.locator("header.title-strip").count()) !== 1) throw new Error("the home draws more than one strip");
  if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the home draws Back on a root");
  if ((await page.locator("aside.sidebar").count()) !== 0) throw new Error("a sidebar is drawn");
  if ((await page.locator(".shell-bare").count()) !== 1) throw new Error("the home shell is not the bare one");
  if ((await page.locator(".home-split > .pane-panel > section.panel").count()) !== 1) throw new Error("the home draws no panel in its left pane");
  if ((await page.locator(".home-split > .pane-chat .guided-chat").count()) !== 1) throw new Error("the home draws no chat in its right pane");
  if ((await page.locator(".guided-strip .guided-strip-link").count()) !== 0) throw new Error("the strip holds a link");
  const gear = options.gear ?? true;
  const gears = await page.locator("button.strip-gear[aria-label='Settings'][title='Settings']").count();
  if (gears !== (gear ? 1 : 0)) throw new Error(gear ? "the strip draws no gear named Settings" : "the strip draws a gear before onboarding");
  if ((await page.locator(".guided-strip .icon-button").count()) !== (gear ? 1 : 0)) throw new Error("the strip holds more than the gear");
}

/** The home (DESIGN-HOME-V2 sections 1 and 2): the panel's ready, diagnosing, stopped and failed states beside the chat, then the wide window. */
export async function walkGuided(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  const goto = async (query: string, options: { paced?: boolean; reducedMotion?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: options.reducedMotion === true ? "reduce" : "no-preference" });
    // Every state is reached at the design size unless the shot set its own; the other sizes are captures of it.
    if ((page.viewportSize()?.width ?? 0) < 1100) await page.setViewportSize(SIZES[0] ?? { width: 1100, height: 760 });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
  };
  const FIRST_RUN = "reset=1&fixture=dev-machine&delay=0";
  const start = page.locator(".panel-foot button.chat-start");
  const stop = page.locator(".guided-strip-actions button[title='Stop']");
  const bandTitle = page.locator(".panel-head h1.panel-title");
  const status = page.locator("[role='status']");
  /** The ready panel (first run, stopped, failed): the band's title, one `button.chat-start` in the foot, no body, the chat mounted with its composer and two chips, one status element. */
  const assertReady = async (title: string, button: string, options: { gear: boolean }) => {
    await bandTitle.filter({ hasText: title }).waitFor({ timeout: STEP_TIMEOUT });
    await start.filter({ hasText: button }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel[data-view='ready']").count()) !== 1) throw new Error("the panel is not in its ready view");
    if ((await page.locator(".panel-head .hero-spiral").count()) !== 1) throw new Error("the band draws no spiral");
    if ((await page.locator(".panel-body, .panel .rows").count()) !== 0) throw new Error("the ready panel draws a body");
    if ((await composer(page).count()) !== 1) throw new Error("the chat is not mounted beside the ready panel");
    const chips = (await page.locator("button.chip").allTextContents()).join(" · ");
    if (chips !== READY_CHIPS) throw new Error(`the ready chips are ${chips}`);
    if ((await status.count()) !== 1) throw new Error("the ready home draws more than one status element");
    await page.locator(".msg-app .chat-app-body").filter({ hasText: READY_LINE }).first().waitFor({ timeout: STEP_TIMEOUT });
    await assertHomeShell(page, { gear: options.gear });
    await assertHome(page, { calls: 0 });
  };
  /** The diagnosing panel: Stop as the strip's one control, no primary anywhere, the 17 area rows and the bar, one status element reading the progress, the chat's two chips. */
  const assertDiagnosing = async (line: RegExp | string) => {
    await status.filter({ hasText: line }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel[data-view='diagnosing']").count()) !== 1) throw new Error("the panel is not in its diagnosing view");
    await assertAboveFold(stop, "the Stop button");
    if ((await page.locator("button.strip-gear").count()) !== 0) throw new Error("the gear is drawn while the check runs");
    if ((await page.locator(".guided-strip .icon-button").count()) !== 1) throw new Error("the strip holds more than Stop while the check runs");
    if ((await status.count()) !== 1) throw new Error("the progress line is not the one status element");
    if ((await page.locator(".button-primary").count()) !== 0) throw new Error("a primary is drawn while the check runs");
    const areas = await page.locator(".panel-body ul.areas > li.area").count();
    if (areas !== 17) throw new Error(`expected 17 area rows, found ${areas}`);
    if ((await page.locator(".panel-head .bar").count()) !== 1) throw new Error("the diagnosing band draws no bar");
    await page.locator(".panel-body .meta-line").filter({ hasText: DIAGNOSING_PRIVACY }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await composer(page).count()) !== 1) throw new Error("the composer is missing while the check runs");
    const chips = (await page.locator("button.chip").allTextContents()).join(" · ");
    if (chips !== DIAGNOSING_CHIPS) throw new Error(`the diagnosing chips are ${chips}`);
    await page.locator(".msg-app .chat-app-body").filter({ hasText: DIAGNOSING_LINE }).first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the check draws Back");
  };

  await visit({ name: "home-ready", viewport: true }, async () => {
    await goto(FIRST_RUN);
    await assertReady(FIRST_RUN_TITLE, "Check my Mac", { gear: false });
    await page.locator(".panel-head .panel-lead").filter({ hasText: FIRST_RUN_BODY }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".panel-foot .meta").filter({ hasText: FIRST_RUN_META }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await composer(page).getAttribute("placeholder")) !== CHAT_PLACEHOLDER) throw new Error("the composer placeholder is wrong");
  });
  await visit({ name: "home-diagnosing", volatile: true, viewport: true }, async () => {
    await goto(FIRST_RUN, { paced: true });
    await start.click();
    await assertDiagnosing(/^Checking your Mac\. \d+ of 17 areas\.$/);
    await bandTitle.filter({ hasText: DIAGNOSING_TITLE }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".panel-head .panel-lead").filter({ hasText: /^Reading 17 areas\. \d+ of 17 done\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    // The pacer marks the first area a tick after the start, so the spinner is waited for, not counted at once.
    await page.locator(".areas li[data-s='active'] svg.spin").first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-head .bar.bar-shimmer").count()) !== 1) throw new Error("the bar does not shimmer while the check runs");
    // The press saved the onboarded flag before the check started.
    const settings = await page.evaluate(() => localStorage.getItem("talos.settings"));
    if (!/"onboarded":true/.test(settings ?? "")) throw new Error(`onboarded was not saved by the press: ${settings}`);
  });
  await visit({ name: "home-stopped", viewport: true }, async () => {
    await goto(FIRST_RUN, { paced: true });
    await start.click();
    await status.filter({ hasText: /of 17 areas\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await stop.click();
    // STOPPED.button is "Start again": "Check again" is the full version's (DESIGN-TIERS 1.11).
    await assertReady("I stopped before the end.", "Start again", { gear: true });
  });
  await visit({ name: "home-diagnosing-prompting", volatile: true, viewport: true }, async () => {
    await goto("reset=1&fixture=dev-machine&onboarded=1&delay=0&automation=not_determined", { paced: true });
    await assertDiagnosing(PROMPTING_LINE);
    await page.locator(".panel-head .panel-lead").filter({ hasText: PROMPTING_LINE }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "home-diagnosing-reduced", volatile: true, viewport: true }, async () => {
    await goto(DEV, { paced: true, reducedMotion: true });
    await assertDiagnosing(/^Checking your Mac\. [1-9]\d? of 17 areas\.$/);
    if ((await page.locator(".areas svg.spin").count()) !== 0) throw new Error("an area spinner spins under reduced motion");
    if ((await page.locator(".panel-head .bar.bar-shimmer").count()) !== 0) throw new Error("the bar shimmers under reduced motion");
    const name = await page.locator(".areas li[data-s='active'] svg").first().evaluate((el) => getComputedStyle(el).animationName);
    if (name !== "none") throw new Error(`the spinner animates under reduced motion (${name})`);
  });
  await visit({ name: "home-failed", viewport: true }, async () => {
    await goto(`${DEV}&scan_error=timeout&dev=1`);
    await assertReady("I couldn't finish checking.", "Try again", { gear: true });
    await page.locator(".panel-head .panel-lead").filter({ hasText: "Something went wrong on my side, not yours. Nothing was changed." }).waitFor({ timeout: STEP_TIMEOUT });
    // Developer mode adds the error's own line under the button.
    await page.locator(".panel-foot .meta").filter({ hasText: /\S/ }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "finding-back-from-overview" }, async () => {
    // A finding opened from the Full check-up: the strip's Back names it beside the chevron and returns focus to the card it came from.
    await goto(DEV);
    await openOverview(page);
    await openCard(page, /Your disk is not locked/);
    const label = await page.locator("header.title-strip button.toolbar-back").getAttribute("aria-label");
    if (label !== "Back to Full check-up") throw new Error(`the finding's Back reads "${label}"`);
    const shown = (await page.locator("header.title-strip button.toolbar-back").textContent())?.trim();
    if (shown !== "Full check-up") throw new Error(`the finding's Back shows "${shown}"`);
    if ((await page.locator("main .toolbar-back").count()) !== 0) throw new Error("the finding draws a Back of its own in the page head");
    await back(page);
    await heading(page, "Full check-up");
    const focused = await page.evaluate(() => ({ cls: document.activeElement?.className ?? "", tag: document.activeElement?.tagName ?? "" }));
    if (focused.tag !== "A" || !focused.cls.includes("finding-card-title")) throw new Error(`focus after Back is on ${focused.tag}.${focused.cls}, not the card's title`);
  });
  /* Wide window (DESIGN-HOME-V2 section 1, 1512x900): the split, the panel about 800 px wide and the chat 650, the foot on one row; then 1800x1000. */
  await visit({ name: "home-wide", size: WIDE, schemes: ["light"], viewport: true }, async () => {
    await page.setViewportSize(WIDE);
    await goto(FIRST_RUN);
    await assertReady(FIRST_RUN_TITLE, "Check my Mac", { gear: false });
    await assertWide(page, WIDE.width, "home");
    await goto(`${DEV}&provider=chatgpt&ai=available&licensed=1`);
    await page.locator(".panel[data-view='result']").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: STEP_TIMEOUT });
    await assertWide(page, WIDE.width, "home");
    const panel = await page.locator(".pane-panel > .panel").boundingBox();
    const chat = await page.locator(".pane-chat").boundingBox();
    if (panel === null || chat === null) throw new Error("no panel or chat pane at 1512");
    if (panel.width < 740 || panel.width > 840) throw new Error(`the panel is ${panel.width} px wide at 1512, expected about 800`);
    if (chat.width < 600 || chat.width > 700) throw new Error(`the chat pane is ${chat.width} px wide at 1512, expected about 650`);
    // The foot is one row at 1400 and wider: the primary and "Full check-up" share a baseline, with no password line (V1 runs no administrator command).
    if ((await page.locator(".panel-foot .password").count()) !== 0) throw new Error("the foot draws a password line");
    const line = await page.locator(".panel-foot .guided-link").filter({ hasText: FULL_CHECK_UP }).boundingBox();
    const primary = await page.locator(".panel-foot .button-primary").boundingBox();
    if (line === null || primary === null || Math.abs(line.y + line.height / 2 - (primary.y + primary.height / 2)) > 6) throw new Error(`the foot is not one row at 1512: ${JSON.stringify(line)} against ${JSON.stringify(primary)}`);
    await assertHome(page, { calls: 0 });
    await page.setViewportSize(WIDE_END);
    await assertWide(page, WIDE_END.width, "home");
    await page.setViewportSize(WIDE);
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
  // Licensed: unlicensed, ChatGPT and Claude are locked rows on the Connect screen (DESIGN-TIERS 1.7); connect-free covers that.
  const CHATGPT = `${G}&provider=chatgpt&ai=not_connected&licensed=1`;
  const CLAUDE = `${G}&provider=claude_plan&ai=not_connected&licensed=1`;
  // Licensed: unlicensed, a stored ChatGPT reads as On this Mac and every probe is Apple's (DESIGN-TIERS 2.7).
  const EXPERT = `${G}&provider=chatgpt&licensed=1`;
  const EXPERT_FREE = `${G}&provider=chatgpt`;
  /** The 8 items the free version counts on the dev machine (DESIGN-TIERS section 0). */
  const FREE_HIDDEN_DEV: readonly string[] = ["TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-029", "TL-MAC-032"];
  const AI_UNTIL = encodeURIComponent(limitUntil());
  // pace=0 collapses the guided timers; the done tick needs a pace so it stays long enough to capture.
  const goto = async (query: string, options: { pace?: number } = {}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}&pace=${options.pace ?? 0}`);
  };
  const radio = (value: "chatgpt" | "claude_plan" | "apple") => page.locator(`.guided-choice input[name='ai-provider'][value='${value}']`);

  /** The Connect screen, reached from the home through Settings' "Change" (P0 stage 3 re-targets this to the opening's connect line). */
  const openConnect = async (query: string, options: { pace?: number } = {}) => {
    await goto(query, options);
    await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: STEP_TIMEOUT });
    await openSettings(page);
    await page.locator("section[aria-labelledby='ai-heading']").getByRole("button", { name: "Change" }).click();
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

  await visit({ name: "guided-connect" }, async () => {
    await openConnect(CHATGPT);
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
    await openConnect(`${G}&provider=chatgpt&ai=not_offered&licensed=1`);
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
    // "Not now" goes back to where Connect was opened from and writes aiAskedAt.
    await link(page, "Not now");
    await heading(page, "Settings");
    const memory = await page.evaluate(() => localStorage.getItem("talos.guided"));
    if (!/"aiAskedAt":"\d{4}-/.test(memory ?? "")) throw new Error(`aiAskedAt was not written: ${memory}`);
  });
  await visit({ name: "connect-free" }, async () => {
    // DESIGN-TIERS 1.7: unlicensed, ChatGPT and Claude are locked rows that keep their plans; On this Mac is selected; the note, the billing line and Unlock under the rows.
    await openConnect(`${G}&provider=apple&ai=available`);
    for (const value of ["chatgpt", "claude_plan"] as const) if (!(await radio(value).isDisabled())) throw new Error(`the ${value} row is selectable without a licence`);
    if (!(await radio("apple").isChecked())) throw new Error("On this Mac is not the default row unlicensed");
    await page.locator(".guided-choice-row").filter({ hasText: "ChatGPT" }).locator(".guided-choice-plan").filter({ hasText: /^Plus or Pro, in the full version$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-choice-row").filter({ hasText: "Claude" }).locator(".guided-choice-plan").filter({ hasText: /^Pro or Max, in the full version$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-connect-locked").getByText("ChatGPT and Claude are in the full version.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-connect-locked").getByText("ChatGPT or Claude use is billed to your own plan.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-connect-locked .guided-link").filter({ hasText: /^Unlock$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await primaryLabel()) !== "Use this Mac") throw new Error(`the primary reads "${await primaryLabel()}", expected "Use this Mac"`);
    await assertNoUrlRecorded(page);
    // Unlock under the rows and Not now under the primary (DESIGN-TIERS 1.7).
    await assertGuidedScreen(page, { links: 2 });
  });

  // Expert shell: Settings, Ask and the Overview card, ChatGPT seeded in each state.
  for (const row of SETTINGS_AI_STATES) {
    await visit({ name: `settings-your-ai-${row.name}` }, async () => {
      await goto(`${EXPERT}&ai=${row.ai}${row.ai === "limit_reached" ? `&ai_until=${AI_UNTIL}` : ""}`);
      await openSettings(page);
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
  // Free with ChatGPT stored: the row names what is used, one line keeps the choice, and Disconnect follows the stored sign-in (DESIGN-TIERS 1.6).
  await visit({ name: "settings-free-chatgpt-stored" }, async () => {
    await goto(`${EXPERT_FREE}&ai=available`);
    await openSettings(page);
    await heading(page, "Your AI", 2);
    const section = page.locator("section[aria-labelledby='ai-heading']");
    await section.locator(".your-ai-name").filter({ hasText: /^On this Mac$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await section.getByText("ChatGPT stays set up. I use it again once you have a licence.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await section.getByRole("button", { name: "Disconnect" }).count()) !== 1) throw new Error("Disconnect is missing for the stored ChatGPT sign-in");
    const licence = page.locator("section[aria-labelledby='licence-heading']");
    await licence.getByText(SETTINGS_PAID_LINE, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await licence.getByText(SETTINGS_BILLED_LINE, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "settings-your-ai-disconnected" }, async () => {
    await goto(`${EXPERT}&ai=available`);
    await openSettings(page);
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
  for (const row of OVERVIEW_AI_STATES) {
    await visit({ name: `overview-ai-${row.ai.replace(/_/g, "-")}` }, async () => {
      await goto(`${EXPERT}&ai=${row.ai}${row.ai === "limit_reached" ? `&ai_until=${AI_UNTIL}` : ""}`);
      await openOverview(page);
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
        await heading(page, "Full check-up");
        await card.waitFor({ timeout: STEP_TIMEOUT });
        await settleScore(page);
      }
    });
  }
  await visit({ name: "overview-ai-connected" }, async () => {
    await goto(`${EXPERT}&ai=available`);
    await openOverview(page);
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='ready']").waitFor({ timeout: STEP_TIMEOUT });
    await assertModelMark(page);
    await assertNoUrlRecorded(page);
  });
  // The same card without a licence: ChatGPT stays stored, the order comes from Apple Intelligence and names no hidden item.
  await visit({ name: "overview-ai-free" }, async () => {
    await goto(`${EXPERT_FREE}&ai=available`);
    await openOverview(page);
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 0) throw new Error("the Overview card draws a licence field");
    await page.locator(".ai-card[data-ai-state='available_idle']").waitFor({ timeout: STEP_TIMEOUT });
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='ready']").waitFor({ timeout: STEP_TIMEOUT });
    if (/ChatGPT/.test((await page.locator(".ai-card").textContent()) ?? "")) throw new Error("the free order card names ChatGPT");
    if ((await page.locator(".screen.overview [data-provider]:not([data-provider='apple'])").count()) !== 0) throw new Error("a model block on the Full check-up names a remote provider");
    const ranked = await page.locator(".suggested-order .suggested-row").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-rule-id")));
    const hidden = ranked.filter((id) => id !== null && FREE_HIDDEN_DEV.includes(id));
    if (hidden.length > 0) throw new Error(`the free order names hidden items: ${hidden.join(", ")}`);
    await assertModelMark(page);
    await assertNoUrlRecorded(page);
  });
}

/** The watch window is 320 px wide and at most 240 px tall (DESIGN-SIMPLE.md section 6, the four rows; tray.rs MAX_WINDOW_HEIGHT). */
export const WATCH_WINDOW_SIZE = { width: 320, height: 240 } as const;

/**
 * The ten window shots (DESIGN-SIMPLE.md section 6): the demo query, the height the sum rule gives the state (src/watch/height.ts, pinned to
 * the shared fixture), the status word and the one primary. The checking shot presses Check now with a long demo delay so the spinner line holds.
 */
const WATCH_WINDOW_SHOTS = [
  { name: "watch-window-calm", query: "watch=calm&watchAi=chatgpt&watchReason=0", height: 176, status: "Nothing changed", primary: "Check now" },
  { name: "watch-window-calm-reason", query: "watch=calm&watchAi=chatgpt", height: 228, status: "Nothing changed", primary: "Check now" },
  { name: "watch-window-look", query: "watch=look&watchAi=chatgpt&watchReason=0&notify=look", height: 196, status: "One thing to look at", primary: "Show me" },
  { name: "watch-window-look-reason", query: "watch=look&watchAi=chatgpt", height: 228, status: "One thing to look at", primary: "Show me" },
  { name: "watch-window-look-empty", query: "watch=look-empty&watchAi=chatgpt&watchReason=0", height: 176, status: "Something to look at", primary: "Show me" },
  { name: "watch-window-act", query: "watch=act&watchAi=chatgpt&watchReason=0", height: 196, status: "Act now", primary: "See what to do" },
  { name: "watch-window-act-reason", query: "watch=act&watchAi=chatgpt", height: 228, status: "Act now", primary: "See what to do" },
  { name: "watch-window-first-run", query: "watch=first-run", height: 182, status: null, primary: "Check now" },
  { name: "watch-window-paused", query: "watch=paused", height: 176, status: "Paused until", primary: "Check now" },
  { name: "watch-window-checking", query: "watch=calm&watchAi=chatgpt&check_delay=60000", height: 176, status: "Nothing changed", primary: "Checking…" },
] as const;

/** The shots whose query leaves the judge's line on: the one line is the judge's sentence on these, with no badge, and never on the others. */
const WATCH_REASON_SHOTS: readonly string[] = ["watch-window-calm-reason", "watch-window-look-reason", "watch-window-act-reason"];
/** The judge's sentence per rating as the demo serves it (src/adapters/demo-watch.ts DEMO_REASONS). */
const WATCH_DEMO_REASONS = {
  calm: "The one thing still open is your unlocked disk, and it matters most on a laptop that leaves the house.",
  look: "Two start-up changes in a day is more than this Mac usually sees.",
  act: "A new start-up program and a new open port appeared within the same hour.",
} as const;
/** The rows the four-row window no longer draws (DESIGN-SIMPLE.md section 7): none may appear on any shot. */
const WATCH_GONE_SELECTORS: readonly string[] = [".guided-model-badge", ".watch-ask", ".watch-ask-input", ".watch-connect", ".watch-checkup", ".watch-up-next", ".watch-unreadable", ".watch-item", ".watch-item-headline", ".watch-item-why", ".watch-item-more", ".watch-item-source", ".watch-item-evidence", ".watch-ask-why", ".watch-paused-line", ".watch-meta-unavailable", ".watch-meta-next", ".watch-first-run", "input", "form"];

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
  // Base G: a hardened check-up, which lands the chat with nothing to fix; the watch's act-now card sits in it (DESIGN-SIMPLE section 6).
  // The watch is part of the full version, so G carries the demo licence; G_FREE is the same Mac without it.
  const G_FREE = "reset=1&fixture=hardened&onboarded=1&delay=0";
  const G = `${G_FREE}&licensed=1`;
  const goto = async (query: string) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}&pace=0`);
  };
  /** The chat with the act card (its headline reads "Act now:"), then its one primary into the flow. */
  const openFishy = async (query: string) => {
    await goto(`${G}&${query}`);
    await page.locator(".chat-headline").filter({ hasText: /^Act now:/ }).first().waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat .button-primary").filter({ hasText: "See what to do" }).first().click();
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
  /** A pane route: the primary opens the pane and carries on; nothing is previewed or applied. */
  const showPrimary = async (pane: string, nextTitle: string | RegExp) => {
    await primary(page, "Show me where");
    await guidedTitle(page, nextTitle);
    await assertRecorded(page, "openSettingsPane", pane);
    await assertNoUrlRecorded(page);
  };
  /** The demo's login item, which follows the switch and the licence as Rust's watch::sync_login_item does; null with no demo watch. */
  const loginItem = () => page.evaluate(async () => (await (window as unknown as { __talosDemoWatch?: { autostartIsEnabled(): Promise<boolean> } }).__talosDemoWatch?.autostartIsEnabled()) ?? null);

  // The 320 px window, one shot per state, at the height the sum rule gives that state: the state word, one line, one button, one link.
  for (const row of WATCH_WINDOW_SHOTS) {
    const size = { width: WATCH_WINDOW_SIZE.width, height: row.height };
    await visit({ name: row.name, size }, async () => {
      await page.setViewportSize(size);
      await page.goto(`${baseUrl}/watch.html?${row.query}&pace=0`);
      const main = page.locator("main.watch:not([aria-busy])");
      await main.waitFor({ timeout: STEP_TIMEOUT });
      await assertNotRecorded(page, "watch_request_notify_permission");
      const primaries = page.locator(".watch .button-primary");
      if (row.name === "watch-window-checking") {
        // Check now with a long demo delay: the one line is the spinner line for the shot.
        await primaries.filter({ hasText: "Check now" }).click();
        await page.locator(".watch-meta-checking").filter({ hasText: "Checking now" }).waitFor({ timeout: STEP_TIMEOUT });
        await assertRecorded(page, "watch_check_now");
        if ((await page.locator(".watch-meta-checking svg").count()) !== 1) throw new Error("the checking line carries the static spinner");
        if ((await page.locator(".watch-meta-checked").count()) !== 0) throw new Error("the checking line replaces the checked line");
        // The button is busy until the cycle lands: a press asks for nothing.
        if ((await primaries.getAttribute("aria-disabled")) !== "true") throw new Error("the checking button is not aria-disabled");
      }
      const box = await main.boundingBox();
      if (box === null || Math.round(box.width) !== WATCH_WINDOW_SIZE.width) throw new Error(`the window is ${box?.width} px wide, expected ${WATCH_WINDOW_SIZE.width}`);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      if (scrollWidth > WATCH_WINDOW_SIZE.width) throw new Error(`the window overflows sideways: ${scrollWidth} px`);
      // Rust sizes the window by the same sum rule (tray.rs window_height), so content taller than that height would be clipped.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      if (height > size.height) throw new Error(`the ${row.name} content is ${height} px tall, over the ${size.height} px window`);
      // One primary with the state's verb, no hover title, no badge, no field, none of the rows that went, and four rows after the first run.
      if ((await primaries.count()) !== 1) throw new Error(`${row.name} shows ${await primaries.count()} primary button(s)`);
      await primaries.filter({ hasText: row.primary }).waitFor({ timeout: STEP_TIMEOUT });
      if ((await page.locator("main.watch [title]").count()) !== 0) throw new Error(`${row.name} carries a hover title`);
      for (const gone of WATCH_GONE_SELECTORS) {
        if ((await page.locator(`main.watch ${gone}`).count()) !== 0) throw new Error(`${row.name} draws ${gone}, which the four-row window has no row for`);
      }
      // The rows, less the visually hidden h1 that names the window and adds no height.
      const rowCount = await page.locator("main.watch > :not(h1.visually-hidden)").count();
      if (rowCount !== (row.status === null ? 3 : 4)) throw new Error(`${row.name} draws ${rowCount} rows`);
      if ((await page.locator("h1, h2, h3, [role='heading']").count()) !== 1) throw new Error(`${row.name} draws ${await page.locator("h1, h2, h3, [role='heading']").count()} headings, expected the one h1`);
      if (((await page.locator("main.watch > h1.visually-hidden").textContent()) ?? "") !== "Talos Labs") throw new Error(`${row.name}: the hidden h1 is not "Talos Labs"`);
      // The judge's sentence is the line on the -reason shots only, as text with no badge and the model's name in a hidden span.
      const modelLines = page.locator(".watch .guided-model-line");
      const wantReason = WATCH_REASON_SHOTS.includes(row.name);
      if ((await modelLines.count()) !== (wantReason ? 1 : 0)) throw new Error(`${row.name} draws ${await modelLines.count()} model line(s), expected ${wantReason ? 1 : 0}`);
      if (wantReason) {
        const reason = row.name.startsWith("watch-window-calm") ? WATCH_DEMO_REASONS.calm : row.name.startsWith("watch-window-look") ? WATCH_DEMO_REASONS.look : WATCH_DEMO_REASONS.act;
        const line = modelLines.first();
        const text = (await line.evaluate((p) => Array.from(p.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "").join(""))).trim();
        if (text !== reason) throw new Error(`${row.name}: the line reads "${text}"`);
        if ((await line.locator("*").count()) !== 1) throw new Error(`${row.name}: the judge's line holds a child beside its hidden mark`);
        const mark = ((await line.locator(":scope > span.visually-hidden").textContent()) ?? "").trim();
        if (mark !== "ChatGPT") throw new Error(`${row.name}: the hidden mark reads "${mark}", expected ChatGPT (watchAi=chatgpt)`);
        if (!MODEL_MARK_NAMES.includes(mark)) throw new Error(`${row.name}: "${mark}" is not a model mark`);
      }
      if (/Not verified|Written by/.test((await main.textContent()) ?? "")) throw new Error(`${row.name} carries a badge sentence`);
      // The status word and its icon, or the first-run sentence.
      if (row.status === null) {
        if ((await page.locator(".watch-status").count()) !== 0) throw new Error("the first-run window has no status line");
        await page.locator(".watch-first-run-text").filter({ hasText: "I'll check your settings on a timer and tell you when something changed." }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.locator(".watch-meta").count()) !== 0) throw new Error("the first-run window has no line before the first tick");
        if ((await page.getByText("Start me when you log in").count()) !== 0) throw new Error("the first-run window has no login link");
      } else {
        await page.locator(".watch-status[role='status']").filter({ hasText: row.status }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.locator(".watch-status .watch-status-icon").count()) !== 1) throw new Error("the status line carries its icon");
      }
      // The one line per state.
      if (row.name === "watch-window-calm" || row.name === "watch-window-paused") {
        await page.locator(".watch-meta-checked").filter({ hasText: /^Checked (just now|\d+ minutes ago|\d+ hours ago)$/ }).waitFor({ timeout: STEP_TIMEOUT });
      }
      if (row.name === "watch-window-look" || row.name === "watch-window-act") {
        await page.locator(".watch-headline").filter({ hasText: FISHY_HEADLINES.persistence }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.getByText("Bad software often starts this way.").count()) !== 0) throw new Error(`${row.name} draws the why line`);
      }
      if (row.name === "watch-window-look-empty") {
        await page.locator(".watch-look-empty").filter({ hasText: "Your last check-up found 1 new thing." }).waitFor({ timeout: STEP_TIMEOUT });
      }
      if (row.name === "watch-window-paused") {
        await page.locator(".watch-status-word").filter({ hasText: /^Paused until \d\d:\d\d$/ }).waitFor({ timeout: STEP_TIMEOUT });
        if ((await page.getByText("I'll check again when the hour is up.").count()) !== 0) throw new Error("the paused line is gone");
      }
      // The banner record: act always, look only with notify=look (the one quiet banner), never otherwise; the critical colour on act alone.
      if (row.name.startsWith("watch-window-act")) {
        await page.locator(".watch-status-act").waitFor({ timeout: STEP_TIMEOUT });
        await assertRecorded(page, "watch:notified", "sig.persistence_new");
      } else {
        if ((await page.locator(".watch-status-act").count()) !== 0) throw new Error(`${row.name} carries the critical colour`);
        if (row.name === "watch-window-look") await assertRecorded(page, "watch:notified", "sig.persistence_new");
        else await assertNotRecorded(page, "watch:notified");
      }
      // The footer: one link, and Check now is the button, not a link.
      const footer = page.locator(".watch-footer .watch-link");
      if ((await footer.count()) !== 1) throw new Error("the footer holds one link");
      await footer.filter({ hasText: "Open Talos Labs" }).waitFor({ timeout: STEP_TIMEOUT });
      if ((await footer.filter({ hasText: "Check now" }).count()) !== 0) throw new Error("Check now is the button, not a footer link");
      // Where the taps land: the footer on home; look and act on the chat's watch card; look with no item on the check-up. The demo records the screen only.
      if (row.name === "watch-window-calm") {
        await footer.click();
        await assertRecorded(page, "watch_open_main", "home");
        await assertNotRecorded(page, "watch_check_now");
      }
      if (row.name === "watch-window-look-reason" || row.name === "watch-window-act-reason") {
        await primaries.click();
        await assertRecorded(page, "watch_open_main", "watch");
        await assertNotRecorded(page, "watch_check_now");
      }
      if (row.name === "watch-window-look-empty") {
        await primaries.click();
        await assertRecorded(page, "watch_open_main", "home");
      }
      await assertNoUrlRecorded(page);
      await page.setViewportSize(SIZES[0] ?? WATCH_WINDOW_SIZE);
    });
  }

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
    await showPrimary("network", "What experts do next");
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
  // Screens 2 to 6 on the persistence item: disconnect, stop, keep it from starting again, experts, back to normal.
  await visit({ name: "guided-fishy-disconnect" }, async () => {
    await openFishy("watch=act&fishy=persistence");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await page.locator(".guided-body").getByText('In Network, switch Wi-Fi off. Unplug all network cables and turn off any other link to a network, such as a phone hotspot.', { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "CISA's ransomware checklist, step 1. NIST SP 800-61 (2012 edition), section 3.3.1." }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-body").getByText("Keep the Mac running to preserve evidence. Switch it off if you cannot disconnect it and files are being encrypted.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "CISA's ransomware checklist, step 2." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Show me where", link: "Not now", sources: 2 });
    await assertNotRecorded(page, "watch_action_preview");
  });
  await visit({ name: "guided-fishy-stop" }, async () => {
    await showPrimary("network", "Stop the program");
    await assertNotRecorded(page, "watch_action_preview");
    await page.locator(".guided-body").getByText("I'll stop it from running. I won't delete anything, so an expert can still look at it.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "CISA's ransomware checklist, step 11. NIST SP 800-61 (2012 edition), section 3.3.2." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Stop it", link: "Not now", sources: 1 });
  });
  await visit({ name: "guided-fishy-eradicate" }, async () => {
    await runPrimary("Stop it", "watch.stop_user_agent", "Keep it from starting again");
    await page.locator(".guided-body").getByText("I'll stop it and move its start-up file aside. Nothing is deleted, and you can put it back in Settings.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "NIST SP 800-61 (2025), RS.MI-02. Apple's Personal Safety checklist, step 6." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Move it aside", link: "I'll do it later", sources: 1 });
  });
  await visit({ name: "guided-fishy-experts" }, async () => {
    await runPrimary("Move it aside", "watch.move_aside_user_agent", "What experts do next");
    const moved = await page.evaluate(async () => (window as unknown as { __talosDemoWatch: { movedAside(): Promise<unknown[]> } }).__talosDemoWatch.movedAside());
    if (moved.length !== 1) throw new Error("the move did not add one undo row");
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
    // The shared end-row component keeps the 40 px floor the end screen had.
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
    await guidedTitle(page, "Once the cause is dealt with, turn Wi-Fi back on");
    await page.locator(".guided-body").getByText('In Network, click "Wi-Fi" and switch it back on. I\'ll keep watching more closely for a day.', { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-source").filter({ hasText: "NIST SP 800-61 (2025), RC.RP-04. SANS says the same." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Show me where", link: "Not now", sources: 1 });
  });
  // The variants: a wired Mac, a listener with no start-up entry, the ransom row, a model sentence, "Not now".
  await visit({ name: "guided-fishy-disconnect-wired" }, async () => {
    // The recover screen above: its pane route opens Network and sets the closer watch for a day.
    await primary(page, "Show me where");
    await assertRecorded(page, "openSettingsPane", "network");
    await assertRecorded(page, "watch_close_watch", 1440);
    // The stop screen applied watch.stop_user_agent earlier; the recover route itself applies nothing.
    const calls = await demoCalls(page);
    const recover = calls.map((c) => c.kind).lastIndexOf("watch_open_source");
    if (calls.slice(recover).some((c) => c.kind === "watch_action_apply")) throw new Error(`the recover screen applied a watch action: ${JSON.stringify(calls)}`);
    await openFishy("watch=act&fishy=persistence&fishyWired=1");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await page.locator(".guided-body").getByText('Unplug all network cables. In Network, turn off any other link to a network, such as a phone hotspot.', { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Show me where", link: "Not now", sources: 2 });
  });
  await visit({ name: "guided-fishy-recover-wired" }, async () => {
    await showPrimary("network", "Stop the program");
    await runPrimary("Stop it", "watch.stop_user_agent", "Keep it from starting again");
    await runPrimary("Move it aside", "watch.move_aside_user_agent", "What experts do next");
    await primary(page, "Done");
    await guidedTitle(page, "Once the cause is dealt with, plug the cable back in");
    await page.locator(".guided-body").getByText("Plug the cable back in. I'll keep watching more closely for a day.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Show me where", link: "Not now", sources: 1 });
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
    await showPrimary("network", "Stop the program");
    await page.locator(".guided-body").getByText("Quit the program named in Details. I can't stop it for you, because it has no start-up entry I can switch off.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".guided-body").getByText('In Network, open Firewall, click "Options" and switch on "Block all incoming connections". This does not stop outgoing traffic.', { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Show me where", link: "Not now", sources: 1 });
  });
  await visit({ name: "guided-fishy-experts-ransom" }, async () => {
    // A flip with no start-up entry goes straight from disconnect to the experts; the ransom box adds the do-not-pay row.
    await openFishy("watch=act&fishy=dns&ransomNote=1");
    await guidedTitle(page, FISHY_HEADLINES.dns);
    await page.locator(".fishy-details > summary").click();
    if (!(await page.locator(".fishy-details[open] .fishy-ransom input[type='checkbox']").isChecked())) throw new Error("ransomNote=1 ticks the box");
    await primary(page, "See what to do");
    await guidedTitle(page, "First, cut it off from the internet");
    await showPrimary("network", "What experts do next");
    const rows = expertRows();
    if ((await rows.count()) !== 8) throw new Error(`expected 8 expert rows with the ransom row, found ${await rows.count()}`);
    await rows.filter({ hasText: "If a message asks for money, do not pay." }).waitFor({ timeout: STEP_TIMEOUT });
    await assertFishyScreen(page, { primary: "Done", link: null, sources: 0, fold: false });
  });
  await visit({ name: "guided-fishy-experts-model" }, async () => {
    // With ChatGPT connected the chosen Advise row carries the model's sentence, then the model's name alone; the sentence is never above a fix button.
    await openFishy("watch=act&fishy=dns&watchAi=chatgpt");
    await primary(page, "See what to do");
    await showPrimary("network", "What experts do next");
    await expertRows().first().click();
    const details = page.locator(".guided-fishy-experts .fishy-details[open]");
    await details.locator(".fishy-model").waitFor({ timeout: STEP_TIMEOUT });
    await details.locator(".guided-explain-badge").filter({ hasText: /^ChatGPT$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if (/Not verified|Written by/.test((await details.textContent()) ?? "")) throw new Error("the fishy Details line still carries the badge sentence");
    await assertFishyScreen(page, { primary: "Done", link: null, sources: 0, detailsOpen: true, fold: false });
  });
  await visit({ name: "home-watch-look-reviewed", viewport: true }, async () => {
    await goto(`${G}&watch=look&fishy=app&watch_open=watch`);
    const card = page.locator('.chat-card[data-kind="watch"]').first();
    await card.getByRole("button", { name: "Show me", exact: true }).click();
    await guidedTitle(page, FISHY_HEADLINES.app);
    await primary(page, "See what to do");
    await showPrimary("network", "What experts do next");
    await primary(page, "Done");
    await guidedTitle(page, "Once the cause is dealt with, turn Wi-Fi back on");
    await primary(page, "Show me where");
    await card.waitFor({ timeout: STEP_TIMEOUT });
    if ((await card.locator(".button-primary").count()) !== 0) throw new Error("the reviewed look card still offers the completed flow");
    await card.getByRole("button", { name: "I know, leave it", exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNotRecorded(page, "watch_action_preview");
  });
  // Undo is shown without a licence or active watch, with a separate confirmation before applying.
  await visit({ name: "settings-moved-aside-free" }, async () => {
    await goto(`${G_FREE}&guided=0&moved=1`);
    await openSettings(page);
    await page.getByRole("heading", { name: "Moved aside", exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("section[aria-labelledby='watch-heading']").count()) !== 0) throw new Error("undo must work without the licensed Watch section");
    await assertNotRecorded(page, "watch_action_preview");
  });
  await visit({ name: "settings-moved-aside-confirm" }, async () => {
    await page.getByRole("button", { name: "Put it back", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Put it back?", exact: true });
    await dialog.getByText("It starts again the next time you log in.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNotRecorded(page, "watch_action_preview");
    if (!(await dialog.getByRole("button", { name: "Cancel", exact: true }).evaluate((button) => button === document.activeElement))) throw new Error("the undo confirmation must focus Cancel");
  });
  await visit({ name: "settings-moved-aside-restored" }, async () => {
    await page.getByRole("dialog").getByRole("button", { name: "Put it back", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
    await assertRecorded(page, "watch_action_preview", "watch.put_back_user_agent");
    await assertRecorded(page, "watch_action_apply", "watch.put_back_user_agent");
    if ((await page.getByRole("heading", { name: "Moved aside", exact: true }).count()) !== 0) throw new Error("the restored file still appears in Moved aside");
    await page.getByText("Put back. It starts again the next time you log in.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
  });
  // Settings without a licence: no Watch section, no lock card; the Licence section names the watch in one line.
  await visit({ name: "settings-watch-locked" }, async () => {
    await goto(`${G_FREE}&guided=0`);
    await openSettings(page);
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
    await licence.getByText(SETTINGS_BILLED_LINE, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    await licence.getByPlaceholder("Paste your licence key").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 1) throw new Error("one licence field in Settings");
    if ((await page.getByText(/part of the full version/).count()) !== 0) throw new Error("a lock card is drawn in Settings");
  });
  // Pasting a key swaps the sections live: the Watch section appears first with its defaults, and the paste asks for the permission once.
  await visit({ name: "settings-watch-unlock" }, async () => {
    await goto(`${G_FREE}&guided=0`);
    await openSettings(page);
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
    // Rust writes the login item inside the licensed push; the webview never calls autostart_enable.
    await assertNotRecorded(page, "autostart_enable");
    if ((await loginItem()) !== true) throw new Error("the paste that activates the watch writes the login item");
    const memory = await watchMemory(page);
    if (typeof memory?.["notifyAskedAt"] !== "string") throw new Error("the paste records notifyAskedAt in talos.watch");
    await assertNoUrlRecorded(page);
  });

  // Settings: the Watch section first, two switches, the interval radios, the notify switch, the not-antivirus sentence.
  await visit({ name: "settings-watch" }, async () => {
    await goto(`${G}&guided=0`);
    await openSettings(page);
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
    // The switches reach the port: the watch records watch_set_enabled alone either way, and the login item follows it inside that call; notify off and on again (the on asks for the permission once).
    if ((await loginItem()) !== true) throw new Error("a licensed launch with the watch on has the login item");
    await enabled.uncheck();
    await assertRecorded(page, "watch_set_enabled", false);
    if ((await loginItem()) !== false) throw new Error("the watch off removes the login item");
    await enabled.check();
    await assertRecorded(page, "watch_set_enabled", true);
    if ((await loginItem()) !== true) throw new Error("the watch on writes the login item");
    await assertNotRecorded(page, "autostart_disable");
    await assertNotRecorded(page, "autostart_enable");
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
    await openSettings(page);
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
    await assertCoverage({ gaps: 4, link: null, bracket: false, back: "Back to Home" });
    if ((await page.getByText(/full version/).count()) !== 0) throw new Error("What I watch never points at the full version");
    await assertRecorded(page, "watch_set_profile", false);
  });
  // Settings with a licence: the link sits under the Watch section, after the not-antivirus sentence, and lands on the title.
  await visit({ name: "settings-watch-coverage-link" }, async () => {
    await goto(`${G}&guided=0`);
    await openSettings(page);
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
    await openSettings(page);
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
    await openSettings(page);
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

}

/* JOURNAL region: the Privacy section's strings (docs/design/DESIGN-JOURNAL.md section 7; PRIVACY_SETTINGS in src/app/labels.ts, pinned by labels.test.ts). */
const PRIVACY_TITLE = "Privacy";
const PRIVACY_HOLDS = /^I keep a log of what I checked and did\./;
const PRIVACY_EXPORT_BUTTON = "Export";
const PRIVACY_SAVED = "Saved.";
const PRIVACY_CLEAR = "Clear the log";
const PRIVACY_CLEARED = "Cleared.";

/** DESIGN-ACCEPT.md section 4: the strings the accept walk reads. */
const ACCEPT_LINK = "Leave it alone, I know the risk";
const ACCEPT_OFFER = "Don't want to do this? I'll stop proposing it. It still counts against the score.";
const ACCEPT_STRIP = "You chose to leave this on 10 October. It still counts against the score.";
const ACCEPT_UNDO = "Ask me again";
const ACCEPT_PILL = "Left alone";
const CHOSEN_LINE_ONE = "1 thing you chose to leave still counts.";
const DISK_FINDING = /Your disk is not locked/;
/** `memory=` with 001 left alone on 10 October. */
const ACCEPTED_001 = encodeURIComponent(JSON.stringify({ version: 1, accepted: { "TL-MAC-001": "2026-10-10T09:00:00.000Z" } }));
const FIX_CALLS = ["fixPreview", "fixApply", "fixPreviewBatch", "fixApplyBatch"];

async function guidedMemory(page: Page): Promise<Record<string, unknown> | null> {
  const raw = await page.evaluate(() => localStorage.getItem("talos.guided"));
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

/** The ask screen: the given title, one primary "No, keep asking", one link, a progress line, never the word accept. */
export async function walkAccept(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  const goto = async (query: string, options: { paced?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
  };
  await visit({ name: "finding-detail-offer" }, async () => {
    await goto(DEV);
    await openOverview(page);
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
    await goto(`${DEV}&memory=${ACCEPTED_001}`);
    await openOverview(page);
    await openFindings(page);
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
    await goto(`${DEV}&memory=${ACCEPTED_001}`);
    await openOverview(page);
    await openFindings(page);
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
  // Licensed, every set-aside item is drawn, so the count equals the cards.
  await visit({ name: "findings-left-alone-pill" }, async () => {
    await goto(`${DEV}&licensed=1&memory=${ACCEPTED_001}`);
    await openOverview(page);
    const tile = (await page.locator(".grid-stats li").filter({ hasText: "Set aside" }).locator("b").textContent())?.trim();
    await openFindings(page);
    const group = page.locator("section[aria-labelledby='group-set-aside']");
    await group.waitFor({ timeout: STEP_TIMEOUT });
    const cards = group.locator(".finding-card");
    const left = group.locator('.finding-card[data-rule-id="TL-MAC-001"]');
    if ((await left.count()) !== 1) throw new Error("the rule left alone is not under Set aside");
    const note = (await left.locator(".finding-card-note").textContent())?.trim();
    if (note !== "You chose to leave it") throw new Error(`the set-aside reason reads "${note}"`);
    if ((await left.locator(".badge-rank").count()) !== 0) throw new Error("the rule left alone carries an AI rank");
    if ((await page.locator("section[aria-labelledby='group-to-fix'] [data-rule-id=\"TL-MAC-001\"]").count()) !== 0) throw new Error("the rule left alone is listed under To fix");
    const count = (await group.locator(".count-inline").textContent())?.trim();
    if (count !== String(await cards.count())) throw new Error(`the group count reads ${count} over ${await cards.count()} cards`);
    if (count !== tile) throw new Error(`Findings counts ${count} set aside and the Overview tile ${tile}`);
    const text = (await page.locator(".findings").textContent()) ?? "";
    if (/accept/i.test(text)) throw new Error("the word accept reached the Findings screen");
  });
  // Free: the heading counts 001, 014 and 029; 029 is in the full version, so two cards and one count line.
  await visit({ name: "findings-left-alone-pill-free" }, async () => {
    await goto(`${DEV}&memory=${ACCEPTED_001}`);
    await openOverview(page);
    const tile = (await page.locator(".grid-stats li").filter({ hasText: "Set aside" }).locator("b").textContent())?.trim();
    if (tile !== "3") throw new Error(`the Set aside tile reads ${tile}, expected 3`);
    await openFindings(page);
    const group = page.locator("section[aria-labelledby='group-set-aside']");
    await group.waitFor({ timeout: STEP_TIMEOUT });
    const count = (await group.locator(".count-inline").textContent())?.trim();
    if (count !== "3") throw new Error(`the group count reads ${count}, expected 3`);
    const ids = await group.locator(".finding-card").evaluateAll((cards) => cards.map((c) => c.getAttribute("data-rule-id")));
    if (JSON.stringify(ids) !== JSON.stringify(["TL-MAC-001", "TL-MAC-014"])) throw new Error(`Set aside draws ${JSON.stringify(ids)}`);
    await group.locator(".locked-line-text").filter({ hasText: "1 more in the full version." }).waitFor({ timeout: STEP_TIMEOUT });
  });
  // Licensed, so the suggested order has rows besides the one left alone.
  await visit({ name: "overview-chosen-line" }, async () => {
    await goto(`${DEV}&licensed=1&provider=chatgpt&ai=available&memory=${ACCEPTED_001}`);
    await openOverview(page);
    const line = (await page.locator(".score-chosen").textContent())?.trim();
    if (line !== CHOSEN_LINE_ONE) throw new Error(`the score line reads "${line}"`);
    const next = page.locator("section[aria-labelledby='to-fix']");
    await next.waitFor({ timeout: STEP_TIMEOUT });
    if ((await next.locator('[data-rule-id="TL-MAC-001"]').count()) !== 0) throw new Error("To fix lists the rule left alone");
    await page.getByRole("button", { name: "Suggest an order" }).click();
    await page.locator(".ai-card[data-ai-state='ready']").waitFor({ timeout: STEP_TIMEOUT });
    const body = page.locator(".suggested-order");
    await body.waitFor({ timeout: STEP_TIMEOUT });
    if ((await body.locator('[data-rule-id="TL-MAC-001"]').count()) !== 0) throw new Error("the suggested order lists the rule left alone");
    if ((await body.locator("[data-rule-id]").count()) === 0) throw new Error("the suggested order is empty");
    await assertNoUrlRecorded(page);
  });
}

/** The chat's class names (docs/design/DESIGN-CHAT-UI.md section 2); the walk reads nothing the model wrote. */
/* Wide windows (iteration 5): the guided column is centred, the expert content fills the width and nothing scrolls sideways. */
type WideKind = "guided" | "chat" | "expert" | "home";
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
  if (kind === "home") {
    // The split (DESIGN-HOME-V2 section 1): the panel pane 55 percent of the window and the chat pane the rest, the composer inside the chat pane.
    if ((await page.locator("aside.sidebar").count()) !== 0) throw new Error("a sidebar is drawn");
    const panel = await box(".home-split > .pane-panel");
    const chat = await box(".home-split > .pane-chat");
    if (Math.abs(panel.width - width * 0.55) > width * 0.03) throw new Error(`the panel pane is ${panel.width} px wide at ${width}, expected 55 percent`);
    if (Math.abs(panel.width + chat.width - width) > 4) throw new Error(`the two panes span ${panel.width + chat.width} px at ${width} px wide`);
    const field = await box(".chat-composer");
    if (field.x < chat.x - 1 || field.x + field.width > chat.x + chat.width + 1) throw new Error(`the composer sits at ${field.x}+${field.width} px, outside the chat pane at ${chat.x}+${chat.width} px`);
    return;
  }
  // The column centres in the window (DESIGN-SIMPLE section 1: no sidebar).
  if ((await page.locator("aside.sidebar").count()) !== 0) throw new Error("a sidebar is drawn");
  const guided = await box("main.guided");
  const want = (width - guided.width) / 2;
  if (Math.abs(guided.x - want) > 2) throw new Error(`the column's left edge is at ${guided.x} px, expected ${want} at ${width} px wide`);
  if (kind !== "chat") return;
  // The composer and the foot share the column's box, so the field never drifts from the transcript.
  for (const selector of [".chat-foot", ".chat-composer"]) {
    const b = await box(selector);
    if (Math.abs(b.x - guided.x) > 1 || Math.abs(b.width - guided.width) > 1) throw new Error(`${selector} sits at ${b.x}+${b.width} px, the column at ${guided.x}+${guided.width} px`);
  }
}

/** The expert grid and list fill the screen minus its padding; a finding's cards and the Settings sections keep the measure, the finding page centred in the window. */
async function assertWideExpert(page: Page, width: number, box: (selector: string) => Promise<{ x: number; width: number }>): Promise<void> {
  if ((await page.locator("aside.sidebar").count()) !== 0) throw new Error("a sidebar is drawn");
  const screen = await box(".screen");
  const areaX = 0;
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
    const want = (width - screen.width) / 2;
    if (Math.abs(screen.x - want) > 2) throw new Error(`the finding page starts at ${screen.x} px, expected ${want} centred at ${width} px wide`);
    await measured(".screen.detail", ".detail > .card, .detail > .ai-card-host, .detail > .accept-strip", "the finding page");
    return;
  }
  if (Math.abs(screen.x - areaX) > 2) throw new Error(`the screen starts at ${screen.x} px, expected the window's edge`);
  if (Math.abs(screen.x + screen.width - width) > 2) throw new Error(`the screen ends at ${screen.x + screen.width} px at ${width} px wide`);
  if ((await page.locator(".screen.settings").count()) !== 0) {
    await measured(".screen.settings", ".settings-section", "Settings");
    return;
  }
  const inner = await box(".expert-grid, .findings-layout");
  if (Math.abs(inner.x - innerX) > 2 || Math.abs(inner.width - innerWidth) > 2) throw new Error(`the content box sits at ${inner.x}+${inner.width} px, the screen's content at ${innerX}+${innerWidth} px at ${width} px wide`);
}

/* CHAT region (DESIGN-HOME-V2 sections 2 and 3): the result panel's states and the chat beside it. */
const CHAT_PLACEHOLDER = "Ask me, or tell me what to do.";
const CHAT_PLACEHOLDER_NO_AI = "Ask what is urgent, or what I checked.";
const CHAT_GUARD = "I can't read file paths or instructions. Say it in words.";
const CHAT_COULD_NOT_USE = "I couldn't use that answer. Try asking another way.";
const CHAT_TOO_LONG = "Too much for this Mac in one go. Ask a shorter question.";
const CHAT_OUTSIDE = "That's outside what the check-up covers.";
const CHAT_STILL_WAITING = "Still waiting for ChatGPT.";
const CHAT_WATCH_PRIMARY = "See what to do";
const CHAT_LOOK_PRIMARY = "Show me";
/** CHAT.lookLink on the look card; the act card and the fishy screen keep FISHY.noticed.link until session A renames it. */
const CHAT_LOOK_LINK = "I know, leave it";
const CHAT_WATCH_LINK = "This is fine, I know it";
const CHAT_LOOK_LEAD = /^Something to look at\. I saw this at \d{2}:\d{2}\. I have not deleted anything\.$/;
/** CHAT.busyExplain as reworded for the busy pass; the regex covers the brief's and the counter's wording ("One moment, ..." or "One moment. ..."). */
const CHAT_BUSY_EXPLAIN = /^One moment[.,]/;
const CHAT_NO_AI = "I can answer that once your AI is connected.";
const CHAT_CONNECT_LINK = "Connect my AI";
const CHAT_CONNECT_LINE = "Connect your AI to ask me things from here.";
const CHAT_LIST_EMPTY = "Nothing to fix right now. Ask me again after the next check.";
const CHAT_SHOW_IN_LIST = "Show me in the list";
const CHAT_TICK_LINE = "Tick what you want done in the list, then tap Fix these for me.";
const CHAT_WORKING_LINE = "On it. I'll say when each one is done.";
const CHAT_TICKED_LINE = "All ticked. Tap Fix these for me when you're ready.";
/** The free forms (DESIGN-TIERS 1.3): the tick lines name "Show me where", and an in-app fix is refused. */
const CHAT_TICK_LINE_FREE = "Tick what you want done in the list, then tap Show me where.";
const CHAT_TICKED_LINE_FREE = "All ticked. Tap Show me where when you're ready.";
const CHAT_TICKED_ALREADY_LINE = "They are all ticked. Tap Fix these for me.";
const CHAT_DONE_LINE = /^\d+ fixed\. The rest need a tap from you, one at a time, in your check-up\.$/;
const RESULT_TITLE = /^8 things to fix\. Your Mac: (Poor|At risk)\.$/;
const RESULT_URGENT = "One of these is urgent.";
const RESULT_NOTHING = /^Nothing to fix\. Your Mac: (Good|Fair)\.$/;
/** The free count line under the dev machine's one drawn row (DESIGN-TIERS 1.1). */
const RESULT_UNLOCK_LINE = "7 more things to fix in the full version.";
const BATCH_BUTTON = "Fix these for me";
const SHOW_BUTTON = "Show me where";
const LEAVE_ALONE = "Leave it alone";
const KEEP_ASKING = "No, keep asking";
const DO_LATER = "Do this later";
const CHECK_AGAIN = "Check again";
/** The walk card's and the log card's link under a watched pane; the chip and the closing keep "Check again". */
const SEE_IF_IT_WORKED = "See if it worked";
const FULL_CHECK_UP = "Full check-up";
const THEN_LABEL = "Then, one at a time";
const RESULT_CHIPS = "What is urgent? · What did you check? · Your week";
// While the walk's card waits in the panel, What's next? is not offered: the card is the next step.
const DONE_CHIPS = "Check again · What did you check?";
/** The one batch V1 draws on the dev machine, with fail=TL-MAC-013: the screen saver, then AirDrop (docs/design/DESIGN-V1-NO-ADMIN.md). */
const LICENSED_BATCH_IDS = ["TL-MAC-013", "TL-MAC-032"];
/** The licensed dev machine draws eight rows; the by-hand row has no tick, so seven are ticked. */
const RESULT_ROWS = 8;
const RESULT_TICKED = 7;
const SHOW_HOW = "Show me how";

/** The chat's composer field: the textarea labelled Message inside the rounded box. */
function composer(page: Page) {
  return page.locator(".composer textarea");
}

async function sendText(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await composer(page).press("Enter");
}

async function chip(page: Page, label: string): Promise<void> {
  await page.locator("button.chip").filter({ hasText: new RegExp(`^${label.replace(/[?]/g, "\\?")}$`) }).click();
}

/** The chips on screen, joined with " · ". */
async function chipRow(page: Page): Promise<string> {
  return (await page.locator("button.chip").allTextContents()).map((c) => c.trim()).join(" · ");
}

/** A card of the given kind in the transcript; the newest when several exist. */
function card(page: Page, kind?: string) {
  return page.locator(kind === undefined ? ".chat-card" : `.chat-card[data-kind="${kind}"]`).last();
}

/** The result panel's rows (DESIGN-SIMPLE section 3), ticked, unticked and locked. */
function resultRows(page: Page) {
  return page.locator(".panel .rows[data-result] > li.row");
}

async function tickedCount(page: Page): Promise<number> {
  return page.locator(".panel .rows[data-result] input.cb:checked").count();
}

async function untick(page: Page, ruleId: string): Promise<void> {
  await page.locator(`.panel .rows li[data-rule-id="${ruleId}"] input.cb`).click();
}

/** The panel's one slot under the list: the accept card or the walk's live card. */
function walkCard(page: Page) {
  return page.locator(".panel .walk").last();
}

const footPrimary = (page: Page) => page.locator(".panel-foot .button-primary");
const bandTitleOf = (page: Page) => page.locator(".panel-head h1.panel-title");

async function assertNoFixCalls(page: Page): Promise<void> {
  for (const kind of FIX_CALLS) await assertNotRecorded(page, kind);
}

/** The band's title, the panel's view and the opening in the chat, so a shot never reads a panel mid-transition. */
async function assertPanelView(page: Page, view: string, title: string | RegExp): Promise<void> {
  await page.locator(`.panel[data-view="${view}"]`).waitFor({ timeout: STEP_TIMEOUT });
  await bandTitleOf(page).filter({ hasText: title }).waitFor({ timeout: STEP_TIMEOUT });
}
/**
 * Every home shot (DESIGN-HOME-V2 sections 1 to 3): exactly `primaries` `.button-primary:not(.quiet)` in the whole window (the panel foot, a walk card, a chat
 * card or the folded bar; one by default), the panel foot's primary inside the window, one live region (the chat's status, outside the log), every model turn
 * with its hidden mark and no badge, at most one primary and one link per chat card and no primary on a card the panel lists, none in the composer, the activity
 * rows each with a state word and at most one running, no password line (V1 runs no administrator command), `calls` chat calls recorded, never a URL or a path.
 */
async function assertHome(page: Page, options: { primaries?: number; calls?: number } = {}): Promise<void> {
  const want = options.primaries ?? 1;
  const live = page.locator(".button-primary:not(.quiet)");
  if ((await live.count()) !== want) throw new Error(`expected ${want} live primary button(s) in the window, found ${await live.count()}: ${(await live.allTextContents()).join(" · ")}`);
  const size = page.viewportSize();
  const foot = footPrimary(page);
  if ((await foot.count()) === 1 && size !== null) {
    const box = await foot.boundingBox();
    if (box === null || box.y + box.height > size.height + 1) throw new Error(`the panel foot's primary ends at ${box === null ? "nowhere" : box.y + box.height}, under the ${size.height} px window`);
  }
  if (want > 0 && size !== null && size.height <= MIN_HEIGHT) {
    await live.first().scrollIntoViewIfNeeded();
    await assertAboveFold(live.first(), "the window's one primary");
  }
  const cards = page.locator(".chat-card");
  for (let i = 0; i < (await cards.count()); i += 1) {
    const c = cards.nth(i);
    if ((await c.locator(".button-primary").count()) > 1) throw new Error(`card ${i} draws more than one primary`);
    if ((await c.locator(".guided-link").count()) > 1) throw new Error(`card ${i} draws more than one link`);
  }
  if ((await page.locator(".chat-card[data-listed] .button-primary").count()) !== 0) throw new Error("a card the panel lists draws a primary");
  if ((await page.locator(".chat-composer .button-primary").count()) !== 0) throw new Error("the composer draws a primary");
  if ((await page.locator(".chat-card[data-live='true']").count()) > 1) throw new Error("more than one live card in the log");
  await assertModelMark(page);
  const regions = page.locator('[aria-live]:not([aria-live="off"]), [role="status"], [role="log"], [role="alert"]:not(.chat-card .notice)');
  if ((await regions.count()) !== 1) throw new Error(`expected one live region, found ${await regions.count()}`);
  if ((await regions.first().getAttribute("class"))?.includes("chat-status") !== true) throw new Error("the one live region is not the chat status element");
  if ((await page.locator(".chat .chat-status").count()) !== 0) throw new Error("the status element sits inside the transcript");
  if ((await page.locator(".chat-activity-row[data-state='running'], .panel .activity > li[data-s='working']").count()) > 1) throw new Error("more than one activity row is running");
  const rows = page.locator(".chat-activity-row");
  for (let i = 0; i < (await rows.count()); i += 1) {
    const row = rows.nth(i);
    const word = (await row.locator(".activity-word").textContent())?.trim() ?? "";
    if (word.length === 0) throw new Error(`activity row ${i} has no state word`);
  }
  if ((await page.locator(".panel .password").count()) !== 0) throw new Error("the panel draws a password line; V1 runs no administrator command");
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

/**
 * The 900 stack (DESIGN-HOME-V2 section 1), read at 900x600 and restored: scrolled past the band, the folded bar sits at the top of the chat pane and holds the
 * window's one primary while the panel foot's is quiet, the composer's bottom is inside the window, and never two live primaries.
 */
async function assertStacked(page: Page, options: { primary?: boolean } = {}): Promise<void> {
  const before = page.viewportSize();
  await page.setViewportSize(SIZES[1] ?? { width: 900, height: 600 });
  await settle(page);
  await scrollToChat(page);
  await page.locator(".panel-bar").waitFor({ timeout: STEP_TIMEOUT });
  const height = 600;
  const box = await page.locator(".chat-composer").boundingBox();
  if (box === null || box.y < 0 || box.y + box.height > height + 1) throw new Error(`at 900 the composer sits at ${JSON.stringify(box)}, outside the 600 px window`);
  const bar = await page.locator(".panel-bar").boundingBox();
  if (bar === null || bar.y < 40 || bar.y > 220) throw new Error(`the folded bar sits at ${bar?.y}, not at the top of the chat pane`);
  if (options.primary !== false) {
    if ((await page.locator(".panel-bar .button-primary").count()) !== 1) throw new Error("the folded bar draws no primary");
    if ((await page.locator(".panel-foot .button-primary.quiet").count()) !== 1) throw new Error("the panel foot's primary is not quiet while the bar is shown");
  }
  if ((await page.locator(".button-primary:not(.quiet)").count()) > 1) throw new Error("more than one live primary at 900 with the bar shown");
  await page.setViewportSize(before ?? SIZES[0] ?? { width: 1100, height: 760 });
  await page.evaluate(() => document.querySelector(".content")?.scrollTo({ top: 0 }));
  await settle(page);
}

/** The newest model block from `provider` has text and finished: no caret, no dots, no badge. */
async function modelReady(page: Page, provider: string = "chatgpt"): Promise<void> {
  await page.locator(`.guided-model[data-provider="${provider}"] .model-text`).filter({ hasText: /\S/ }).last().waitFor({ timeout: STEP_TIMEOUT });
  await page.locator(".guided-model .caret").waitFor({ state: "detached", timeout: STEP_TIMEOUT });
  if ((await page.locator(".guided-model .dots").count()) !== 0) throw new Error("the dots survived the reply");
  await assertModelMark(page);
}
/** Scrolls the stacked shell to the chat pane's top, so the 900 shots read as the mock does: past the panel, the folded bar and the composer in view. */
export async function scrollToChat(page: Page): Promise<void> {
  await page.evaluate(() => {
    const pane = document.querySelector(".pane-chat");
    if (pane !== null && typeof pane.scrollIntoView === "function") pane.scrollIntoView({ block: "start", behavior: "instant" as ScrollBehavior });
  });
  await settle(page);
}

/** Before a capture: a stacked chat shot scrolls to the chat pane under 1100 px wide; every other shot starts at the top. */
export async function prepareShot(page: Page, shot: Shot, size: { width: number; height: number }): Promise<void> {
  if (shot.stacked === true && size.width < 1100) {
    await scrollToChat(page);
    return;
  }
  if (shot.reveal !== undefined && size.width < 1100) {
    await page.evaluate((selector) => {
      const el = document.querySelector(selector);
      if (el !== null && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "end", behavior: "instant" as ScrollBehavior });
    }, shot.reveal);
    await settle(page);
    return;
  }
  await page.evaluate(() => {
    document.querySelector(".content")?.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    window.scrollTo(0, 0);
  });
}

/** What one evaluate reads right after Enter, with no waitFor (the first-paint invariants 1 and 2 as DESIGN-HOME-V2 section 3 draws them). */
interface FirstFrame {
  readonly persons: number;
  readonly dots: number;
  readonly carets: number;
  readonly stop: boolean;
  readonly chips: number;
  readonly dataWriting: string | null;
  readonly breathe: string;
}

async function firstFrame(page: Page): Promise<FirstFrame> {
  // Inline arrows only: tsx names a const function and the page has no __name helper.
  return page.evaluate(() => {
    const band = document.querySelector('[data-testid="hero-spiral"]');
    const svg = band?.querySelector("svg") ?? null;
    return {
      persons: document.querySelectorAll(".msg-person").length,
      dots: document.querySelectorAll(".guided-model .dots i").length,
      carets: document.querySelectorAll(".guided-model .caret").length,
      stop: [...document.querySelectorAll(".chat-composer button")].some((b) => (b.getAttribute("aria-label") ?? "").trim() === "Stop"),
      chips: document.querySelectorAll("button.chip").length,
      dataWriting: band?.getAttribute("data-writing") ?? null,
      breathe: svg === null ? "none" : getComputedStyle(svg).animationName,
    };
  });
}

/** The bubble, the three dots in the app slot, no caret yet, Stop in place of Send, the chips hidden and the spiral breathing, all in the same frame. */
function assertFirstFrame(frame: FirstFrame): void {
  if (frame.persons !== 1) throw new Error(`expected the person's bubble in the first frame, found ${frame.persons}`);
  if (frame.dots !== 3) throw new Error(`expected the three dots in the first frame, found ${frame.dots}`);
  if (frame.carets !== 0) throw new Error("a caret is drawn before the first word");
  if (!frame.stop) throw new Error("Stop is missing in the first frame");
  if (frame.chips !== 0) throw new Error(`the chips stay while a turn runs (${frame.chips})`);
  if (frame.dataWriting !== "true") throw new Error("the spiral's writing flag is not up in the first frame");
  if (frame.breathe !== "spiral-breathe") throw new Error(`the spiral does not breathe in the first frame (${frame.breathe})`);
}

/** After a detour and back mid-turn (C1, the chat lives above the routes): the opening and the one person turn kept, no stopped line, the reply whole, Send back in the slot. */
async function assertRoundTrip(page: Page, question: string): Promise<void> {
  if ((await page.locator('.chat-app[data-label="opening"]').count()) !== 1) throw new Error("the opening did not survive the round trip");
  const persons = page.locator(".msg-person .bubble");
  if ((await persons.count()) !== 1) throw new Error(`expected the one person turn after the round trip, found ${await persons.count()}`);
  if ((await persons.first().textContent())?.trim() !== question) throw new Error("the person turn lost its words over the round trip");
  if ((await page.locator(".chat-person-turn p.chat-person-meta").count()) !== 0) throw new Error("the turn reads a stopped line after the round trip; it should have streamed on");
  if ((await page.locator(".chat-person-turn button.chip").filter({ hasText: /^Send again$/ }).count()) !== 0) throw new Error("Send again is offered for a turn that finished");
  await modelReady(page);
  if ((await page.locator(".guided-model").count()) !== 1) throw new Error(`expected the one reply block after the round trip, found ${await page.locator(".guided-model").count()}`);
  if ((await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).count()) !== 0) throw new Error("Stop survived the round trip");
}
/** The home's result and chat states (DESIGN-HOME-V2 sections 2 and 3), light and dark, the two app sizes and 1512x900, axe on all. */
export async function walkChat(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  // Base C: ChatGPT connected under a licence (unlicensed, ChatGPT is not in use and nothing is fixed in the app; DESIGN-TIERS 2.7). C_LICENSED names the same base.
  // C_FREE: the free version on this Mac's AI. The launch check-up lands the result panel; pace=0 collapses every timer.
  const C = "reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available&licensed=1";
  const C_LICENSED = C;
  // C_BATCH: the only batch V1 draws on the dev machine, the screen saver forced to fail beside AirDrop (docs/design/DESIGN-V1-NO-ADMIN.md).
  const C_BATCH = `${C_LICENSED}&fail=TL-MAC-013`;
  const C_FREE = "reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=apple&ai=available";
  const HARDENED = "reset=1&fixture=hardened&onboarded=1&delay=0&provider=chatgpt&ai=available";
  const goto = async (query: string, options: { reducedMotion?: boolean; paced?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: options.reducedMotion === true ? "reduce" : "no-preference" });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
  };
  /** The home with the result landed: the panel in its result (or closing) view and the opening in the chat. */
  const result = async (query: string, options: { reducedMotion?: boolean; paced?: boolean } = {}) => {
    // Every state is reached at the design size; the other sizes are captures of it.
    await page.setViewportSize(SIZES[0] ?? { width: 1100, height: 760 });
    await goto(query, options);
    await page.locator('.panel[data-view="result"], .panel[data-view="closing"]').first().waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: STEP_TIMEOUT });
  };
  /** The batch base's result with the batch started at once; `fix_delay=0` settles it on the next tick. */
  const batchDone = async (query: string = `${C_BATCH}&fix_delay=0`) => {
    await result(query);
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).click();
    await page.locator('.panel[data-view="done"], .panel[data-view="closing"]').first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.panel[data-view="done"]').count()) === 1) await walkCard(page).waitFor({ timeout: STEP_TIMEOUT });
  };
  /** The walk card's one link ("Do this later" on a fix and on a pane, the question's "No"); the next card lands in the slot, or the closing. */
  const later = async () => {
    // A card that goes stale on landing (a row the batch's recheck found passing) leaves the slot before the next one lands.
    await page.locator('.panel .walk, .panel[data-view="closing"]').first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.panel[data-view="closing"]').count()) === 1) return;
    const id = await walkCard(page).getAttribute("data-card-id");
    const links = walkCard(page).locator(".guided-link");
    if ((await links.count()) !== 1) throw new Error(`the walk card draws ${await links.count()} links, expected one`);
    await links.first().click();
    await page.waitForFunction((old) => document.querySelector(".panel[data-view='closing']") !== null || (document.querySelector(".panel .walk")?.getAttribute("data-card-id") ?? null) !== old, id, { timeout: STEP_TIMEOUT });
  };
  const HOME: Pick<Shot, "sizes" | "viewport"> = { sizes: HOME_SIZES, viewport: true };
  /** A reach that continues the previous shot's state runs at the design size, never at the last capture's. */
  const designSize = async () => {
    await page.setViewportSize(SIZES[0] ?? { width: 1100, height: 760 });
    await settle(page);
  };
  const WALK = ".panel .walk";

  await visit({ name: "home-result", ...HOME }, async () => {
    // The licensed dev machine: eight rows, seven ticked, the by-hand row with "Show me how", the urgent line and the ring in the band, "Fix these for me" in the foot and no password line, three chips, no call and nothing previewed.
    await result(C_LICENSED);
    await assertPanelView(page, "result", RESULT_TITLE);
    await page.locator(".panel-head .panel-urgent").filter({ hasText: RESULT_URGENT }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-head .ring .ring-value").count()) !== 1) throw new Error("the band draws no grade ring");
    // N7: "Your check-up" alone or before the since line; "Today:" before the daily line.
    if ((await page.locator(".panel-head .eyebrow").filter({ hasText: /^(Your check-up|Today: )/ }).count()) !== 1) throw new Error("the eyebrow is missing");
    if ((await resultRows(page).count()) !== RESULT_ROWS) throw new Error(`expected eight rows, found ${await resultRows(page).count()}`);
    if ((await tickedCount(page)) !== RESULT_TICKED) throw new Error(`expected every row but the by-hand one ticked, found ${await tickedCount(page)}`);
    if ((await page.locator(".panel .row-locked, .panel .unlock").count()) !== 0) throw new Error("the licensed result draws a lock");
    if ((await page.locator(".panel .row[data-sev='critical'] svg.sev").count()) !== 1) throw new Error("the critical row draws no octagon");
    // Every password fix is a pane now: six rows read the pane note, AirDrop is a plain fix with none.
    for (const id of ["TL-MAC-001", "TL-MAC-002", "TL-MAC-010", "TL-MAC-022", "TL-MAC-026", "TL-MAC-003"]) {
      if ((await page.locator(`.panel .row[data-rule-id='${id}'] .row-note`).filter({ hasText: /^I'll show you where$/ }).count()) !== 1) throw new Error(`the ${id} row has no pane note`);
    }
    if ((await page.locator(".panel .row[data-rule-id='TL-MAC-032'] .row-note").count()) !== 0) throw new Error("the AirDrop row carries a note");
    // The by-hand row: no tick, its one link opens the finding's steps.
    const steps = page.locator(".panel .row.row-steps[data-rule-id='TL-MAC-011']");
    if ((await steps.locator("input.cb").count()) !== 0) throw new Error("the by-hand row draws a tick");
    await steps.locator("button.row-link").filter({ hasText: new RegExp(`^${SHOW_HOW}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .password").count()) !== 0) throw new Error("the result draws a password line");
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".panel-foot .guided-link").filter({ hasText: FULL_CHECK_UP }).waitFor({ timeout: STEP_TIMEOUT });
    const text = (await page.locator(".panel").textContent()) ?? "";
    if (/\b(policy|command)\b/i.test(text) || text.includes("TL-MAC-")) throw new Error("the panel says policy, command or a rule id");
    if ((await chipRow(page)) !== RESULT_CHIPS) throw new Error(`the result chips are ${await chipRow(page)}`);
    await page.locator('.chat-app[data-label="opening"] .chat-app-body').filter({ hasText: /^I found 8 things\. One is urgent: your disk is not locked\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"] .chat-app-body').filter({ hasText: CHAT_TICK_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-day").filter({ hasText: /^Today$/ }).count()) !== 1) throw new Error("the day divider is missing before the opening");
    if ((await page.locator(".chat .chat-card, .chat .button-primary").count()) !== 0) throw new Error("the opening lands a card in the log");
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the opening draws a model block with no brief on disk");
    if ((await composer(page).getAttribute("placeholder")) !== CHAT_PLACEHOLDER) throw new Error("the composer placeholder is wrong");
    await assertNoFixCalls(page);
    // The app-started readings: the plan's step lines (and the day's paragraph); no end reading (SECURITY-MODEL Boundary 3, at most two).
    await assertCheckupCalls(page, ["plan"]);
    await assertHomeShell(page);
    await assertHome(page, { calls: 0 });
    await assertStacked(page);
    // C6: the headline the batch disclosure explains reads as the current one; a probe row reads the built stylesheet, then goes.
    const pressed = await page.evaluate(() => {
      const host = document.createElement("p");
      host.className = "guided-explain-others";
      host.innerHTML = '<button type="button" class="link-button" aria-pressed="true">a</button><button type="button" class="link-button" aria-pressed="false">b</button>';
      document.querySelector(".pane-chat")?.appendChild(host);
      const [on, off] = [...host.querySelectorAll("button")].map((b) => getComputedStyle(b));
      const read = { weight: on?.fontWeight ?? "", line: on?.textDecorationLine ?? "", offWeight: off?.fontWeight ?? "" };
      host.remove();
      return read;
    });
    if (pressed.weight !== "600" || pressed.line !== "none" || pressed.offWeight === "600") throw new Error(`the pressed explain headline reads ${JSON.stringify(pressed)}`);
  });
  await visit({ name: "home-result-since", viewport: true }, async () => {
    await result(`${C_LICENSED}&since=1`);
    await page.locator(".panel-head .eyebrow").filter({ hasText: /^Your check-up · Since last time: 2 fixed, 1 new\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-free", ...HOME }, async () => {
    // DESIGN-TIERS 1.1, no licence: the disk's row alone, ticked, with its pane note; "7 more things to fix in the full version." with Unlock; "Show me where".
    await result(C_FREE);
    await assertPanelView(page, "result", RESULT_TITLE);
    if ((await resultRows(page).count()) !== 1) throw new Error(`expected the disk's row alone, found ${await resultRows(page).count()}`);
    if ((await tickedCount(page)) !== 1) throw new Error(`expected the one row ticked, found ${await tickedCount(page)}`);
    if ((await page.locator(".panel .row[data-rule-id='TL-MAC-001'] .row-note").filter({ hasText: "I'll show you where" }).count()) !== 1) throw new Error("the disk row has no pane note");
    if ((await page.locator(".panel .row-locked").count()) !== 0) throw new Error("the free result draws a locked row");
    await page.locator(".panel .unlock").filter({ hasText: RESULT_UNLOCK_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".panel .unlock button.row-link").filter({ hasText: /^Unlock$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-note[data-note='hidden']").count()) !== 0) throw new Error("the free result draws the hidden-for-your-level line");
    await page.locator(".panel-head .panel-urgent").filter({ hasText: "This one is urgent." }).waitFor({ timeout: STEP_TIMEOUT });
    await footPrimary(page).filter({ hasText: SHOW_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.getByText(BATCH_BUTTON, { exact: true }).count()) !== 0) throw new Error("the free version draws Fix these for me");
    if ((await page.getByPlaceholder("Paste your licence key").count()) !== 0) throw new Error("the licence field is open before Unlock");
    if (await composer(page).isDisabled()) throw new Error("the free version's composer is disabled");
    // The opening counts every item to fix with the band: eight, and the tick line names the free primary.
    await page.locator('.chat-app[data-label="opening"] .chat-app-body').filter({ hasText: /^I found 8 things\. One is urgent: your disk is not locked\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"] .chat-app-body').filter({ hasText: CHAT_TICK_LINE_FREE }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-unlock", viewport: true }, async () => {
    await designSize();
    await page.locator(".panel .unlock button.row-link").filter({ hasText: /^Unlock$/ }).click();
    await page.locator(".panel .unlock div.licence").getByPlaceholder("Paste your licence key").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .unlock button.row-link").count()) !== 0) throw new Error("the Unlock link stays while the field is open");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-unlocked", volatile: true, viewport: true }, async () => {
    // The pasted demo key verifies on its own: the count line goes, the eight rows are drawn and seven ticked (the by-hand row has none), the primary is "Fix these for me"; no fix call.
    await result(C_FREE);
    await page.locator(".panel .unlock button.row-link").filter({ hasText: /^Unlock$/ }).click();
    await page.locator(".panel .unlock div.licence").getByPlaceholder("Paste your licence key").fill(DEMO_LICENSE_KEY_PASTED);
    await page.waitForFunction(() => document.querySelectorAll(".panel .rows[data-result] li.row").length === 8, undefined, { timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .unlock").count()) !== 0) throw new Error("the count line stays after the key");
    if ((await tickedCount(page)) !== RESULT_TICKED) throw new Error(`expected seven rows ticked after the key, found ${await tickedCount(page)}`);
    // The by-hand row 011 reads as on the licensed card: no tick, its Show me how link.
    if ((await page.locator(".panel li.row-steps[data-rule-id='TL-MAC-011'] button.row-link").filter({ hasText: new RegExp(`^${SHOW_HOW}$`) }).count()) !== 1) throw new Error("the by-hand row has no Show me how after the key");
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-untick", viewport: true }, async () => {
    // Licensed: unticking the firewall's pane draws "Leave it alone" on its row; AirDrop stays ticked, so the primary stays "Fix these for me"; no call.
    await result(C_LICENSED);
    await untick(page, "TL-MAC-002");
    const row = page.locator(".panel .row[data-rule-id='TL-MAC-002']");
    if (!(await row.evaluate((el) => el.classList.contains("row-unticked")))) throw new Error("the unticked row is not marked");
    await row.locator("button.row-link").filter({ hasText: LEAVE_ALONE }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await row.locator(".row-note").count()) !== 0) throw new Error("the unticked row keeps its note");
    if ((await tickedCount(page)) !== RESULT_TICKED - 1) throw new Error(`expected six ticked rows, found ${await tickedCount(page)}`);
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-accept", viewport: true, reveal: WALK }, async () => {
    // "Leave it alone" lands the accept card in the panel slot with its own primary; the foot's goes quiet; the row stays unticked; no call.
    await designSize();
    await page.locator(".panel .row[data-rule-id='TL-MAC-002'] button.row-link").click();
    const accept = walkCard(page);
    await accept.waitFor({ timeout: STEP_TIMEOUT });
    if ((await accept.getAttribute("data-kind")) !== "accept") throw new Error(`the slot holds a ${await accept.getAttribute("data-kind")} card, not the accept card`);
    if (((await accept.locator(".meta").textContent()) ?? "").trim() !== "The firewall is off") throw new Error("the accept card's meta is not the row's headline");
    if (((await accept.locator("h2.walk-headline").textContent()) ?? "").trim() !== "Leave it alone?") throw new Error("the accept card's headline is wrong");
    await accept.locator(".button-primary").filter({ hasText: LEAVE_ALONE }).waitFor({ timeout: STEP_TIMEOUT });
    await accept.locator(".guided-link").filter({ hasText: KEEP_ASKING }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-foot .button-primary.quiet").count()) !== 1) throw new Error("the foot's primary is not quiet while the accept card is live");
    if ((await page.locator(".chat .chat-card").count()) !== 0) throw new Error("the accept card landed in the log");
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-left-alone", viewport: true }, async () => {
    // The accept card's primary removes the row, which is not counted (DESIGN-SIMPLE section 3): seven rows, "7 things to fix"; talos.guided gains the entry; the foot's primary is live again.
    await designSize();
    await walkCard(page).locator(".button-primary").filter({ hasText: LEAVE_ALONE }).click();
    await page.waitForFunction(() => document.querySelector(".panel .row[data-rule-id='TL-MAC-002']") === null, undefined, { timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .walk").count()) !== 0) throw new Error("the accept card stays after its primary");
    if ((await resultRows(page).count()) !== 7) throw new Error(`expected seven rows after the row left, found ${await resultRows(page).count()}`);
    await bandTitleOf(page).filter({ hasText: /^7 things to fix\. Your Mac: (Poor|At risk)\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    const memory = await guidedMemory(page);
    if (((memory?.["accepted"] ?? {}) as Record<string, string>)["TL-MAC-002"] === undefined) throw new Error("leave it alone did not write the memory");
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-do-it-typed", viewport: true }, async () => {
    // Licensed: a typed "do it for me" ticks every row that has a tick and starts nothing: the person's bubble, seven ticked rows, "Fix these for me", no call.
    await result(C_LICENSED);
    await untick(page, "TL-MAC-002");
    await untick(page, "TL-MAC-001");
    if ((await tickedCount(page)) !== RESULT_TICKED - 2) throw new Error(`expected five ticked rows before the sentence, found ${await tickedCount(page)}`);
    await sendText(page, "do it for me");
    await page.waitForFunction((n) => document.querySelectorAll(".panel .rows[data-result] input.cb:checked").length === n, RESULT_TICKED, { timeout: STEP_TIMEOUT });
    if ((await page.locator(".msg-person .bubble").count()) !== 1) throw new Error("the typed sentence drew no bubble");
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the typed form went to the model");
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel[data-view='result']").count()) !== 1) throw new Error("the typed sentence started a fix");
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-only-panes", viewport: true }, async () => {
    // Free, the firewall left alone before the check: the one drawn row is the disk's pane, so the primary reads "Show me where".
    await result(`${C_FREE}&memory=${encodeURIComponent(JSON.stringify({ version: 1, accepted: { "TL-MAC-002": "2026-10-10T09:00:00.000Z" } }))}`);
    await footPrimary(page).filter({ hasText: SHOW_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .row[data-rule-id='TL-MAC-002']").count()) !== 0) throw new Error("the accepted firewall is a row");
    if ((await tickedCount(page)) !== 1) throw new Error(`expected the disk's pane row ticked, found ${await tickedCount(page)}`);
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-nothing", viewport: true }, async () => {
    // Nothing to fix: the band's title, no rows, Details alone in the foot, two chips, the one-line opening.
    await result(HARDENED);
    await bandTitleOf(page).filter({ hasText: RESULT_NOTHING }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .row, .panel .unlock").count()) !== 0) throw new Error("a row is drawn with nothing to fix");
    await page.locator(".panel-foot.plain .guided-link").filter({ hasText: FULL_CHECK_UP }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await chipRow(page)) !== "What did you check? · Your week") throw new Error(`the nothing chips are ${await chipRow(page)}`);
    await page.locator('.chat-app[data-label="opening"] .chat-app-body').filter({ hasText: /^Nothing to fix right now\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "home-result-stale", viewport: true }, async () => {
    // A row whose id leaves the allow-lists leaves the list: the typed accept form on the firewall, its card's primary, then seven rows and no firewall. No call.
    await result(C_LICENSED);
    await sendText(page, "leave the firewall alone");
    const accept = card(page, "accept");
    await accept.waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-foot .button-primary.quiet").count()) !== 1) throw new Error("the foot's primary is not quiet behind the accept card");
    await assertHome(page, { calls: 0 });
    await accept.locator(".button-primary").click();
    await page.locator('.chat-card[data-kind="accept"][data-state="resolved"]').waitFor({ timeout: STEP_TIMEOUT });
    await page.waitForFunction(() => document.querySelector(".panel .row[data-rule-id='TL-MAC-002']") === null, undefined, { timeout: STEP_TIMEOUT });
    if ((await resultRows(page).count()) !== 7) throw new Error(`expected seven rows after the accept, found ${await resultRows(page).count()}`);
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-dev-calls", viewport: true }, async () => {
    await result(`${C}&dev=1`);
    await page.locator(".chat-foot .chat-calls").filter({ hasText: /^Calls this check-up: 0$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  /* The batch and the walk (DESIGN-HOME-V2 section 2, WORKING, DONE and CLOSING; DESIGN-SIMPLE section 3). */
  await visit({ name: "home-working", volatile: true, viewport: true }, async () => {
    // The batch base, the shared folder's pane unticked, then the primary: "Fixing 2 things." with no password line, the two batch rows with their words, the activity rows, the five ticked panes under their label, no primary anywhere; one preview with the batch ids only.
    // The unticked row is a pane, so the batch stays two.
    await result(`${C_BATCH}&fix_delay=60000`);
    await untick(page, "TL-MAC-022");
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).click();
    await assertPanelView(page, "working", /^Fixing 2 things\.$/);
    if ((await page.locator(".panel .password").count()) !== 0) throw new Error("the working band draws a password line");
    if ((await page.locator(".panel .rows[data-record] > li.row:not(.dim)").count()) !== 2) throw new Error(`expected the two batch rows, found ${await page.locator(".panel .rows[data-record] > li.row:not(.dim)").count()}`);
    if ((await page.locator(".panel .rows[data-record] li[data-rule-id='TL-MAC-022']").count()) !== 0) throw new Error("the unticked shared folder row is in the batch or waiting");
    await page.locator(".panel .activity > li").first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .activity > li").count()) !== 3) throw new Error(`expected three activity rows, found ${await page.locator(".panel .activity > li").count()}`);
    await page.locator(".panel .label").filter({ hasText: THEN_LABEL }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .rows li.row.dim").count()) !== 5) throw new Error(`expected the five noted rows waiting, found ${await page.locator(".panel .rows li.row.dim").count()}`);
    if ((await page.locator(".panel input.cb, .panel-foot").count()) !== 0) throw new Error("the working panel keeps its checkboxes or its foot");
    await page.locator('.chat-app[data-label="phase"] .chat-app-body').filter({ hasText: CHAT_WORKING_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    const previews = (await demoCalls(page)).filter((c) => c.kind === "fixPreviewBatch");
    if (previews.length !== 1) throw new Error(`expected one batch preview, recorded ${previews.length}`);
    if (JSON.stringify(previews[0]?.arg) !== JSON.stringify(LICENSED_BATCH_IDS)) throw new Error(`the batch preview did not carry the batch ids ${JSON.stringify(LICENSED_BATCH_IDS)}: ${JSON.stringify(previews[0]?.arg)}`);
    if ((await demoCalls(page)).some((c) => c.kind === "fixPreview")) throw new Error("a single fix was previewed by the batch");
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "home-done-walk", viewport: true, reveal: WALK }, async () => {
    // The settled batch: the done band and lead, the two rows reading done, the walk's first card (the firewall's pane) with its own primary and "Do this later", no foot; one preview with the two ids, one apply.
    await batchDone();
    await assertPanelView(page, "done", /^Done\. 2 things fixed\.$/);
    await page.locator(".panel-head .panel-lead").filter({ hasText: /^Now the 6 that need you, one at a time\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .rows[data-record] li[data-s='done']").count()) !== 2) throw new Error(`expected two done rows, found ${await page.locator(".panel .rows[data-record] li[data-s='done']").count()}`);
    const walk = walkCard(page);
    if ((await walk.getAttribute("data-kind")) !== "show" || (await walk.getAttribute("data-cue")) !== "high") throw new Error("the walk's first card is not the firewall's pane with the high cue");
    await walk.locator(".meta").filter({ hasText: /^1 of 6 · I'll show you where$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await walk.locator("h2.walk-headline").filter({ hasText: /^The firewall is off/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await walk.locator(".button-primary").count()) !== 1) throw new Error("the walk card draws no primary of its own");
    await walk.locator(".guided-link").filter({ hasText: DO_LATER }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-foot").count()) !== 0) throw new Error("the done panel draws a foot");
    await page.locator('.chat-app[data-label="phase"] .chat-app-body').filter({ hasText: CHAT_DONE_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await chipRow(page)) !== DONE_CHIPS) throw new Error(`the done chips are ${await chipRow(page)}`);
    const calls = await demoCalls(page);
    const previews = calls.filter((c) => c.kind === "fixPreviewBatch");
    if (previews.length !== 1 || JSON.stringify(previews[0]?.arg) !== JSON.stringify(LICENSED_BATCH_IDS)) throw new Error(`the batch preview carried ${JSON.stringify(previews.map((p) => p.arg))}`);
    if (calls.filter((c) => c.kind === "fixApplyBatch").length !== 1) throw new Error("expected one batch apply");
    if (calls.some((c) => c.kind === "fixPreview")) throw new Error("a single fix was previewed before its own primary");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-done-partial", viewport: true, reveal: WALK }, async () => {
    // A batch row that did not change (batch=partial fails AirDrop) is routed to its pane: the row reads did not change and the walk's first card is that show step.
    await batchDone(`${C_BATCH}&fix_delay=0&batch=partial`);
    await assertPanelView(page, "done", /^Done\. 1 thing fixed\.$/);
    if ((await page.locator(".panel .rows[data-record] li[data-rule-id='TL-MAC-032'][data-s='did_not_change']").count()) !== 1) throw new Error("the failed AirDrop row does not read did not change");
    const walk = walkCard(page);
    if ((await walk.getAttribute("data-kind")) !== "show") throw new Error("the routed pane is not the walk's first card");
    await walk.locator("h2.walk-headline").filter({ hasText: /^Anyone nearby can send you files/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-walk-show", viewport: true, reveal: WALK }, async () => {
    // "Do this later" on the firewall's pane: the shared folder's pane step takes the slot, "2 of 6", the deferred row stays in the record.
    await batchDone();
    await later();
    const walk = walkCard(page);
    if ((await walk.getAttribute("data-kind")) !== "show") throw new Error("the second walk card is not a pane step");
    await walk.locator(".meta").filter({ hasText: /^2 of 6 · I'll show you where$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await walk.locator("h2.walk-headline").filter({ hasText: /^A shared folder has no password/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await walk.locator(".button-primary").count()) !== 1) throw new Error("the pane step draws no primary");
    if ((await page.locator(".panel .rows[data-record] li[data-rule-id='TL-MAC-002'][data-s='still_open']").count()) !== 1) throw new Error("the deferred firewall row is not in the record as still open");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-walk-later", viewport: true, reveal: WALK }, async () => {
    // "Do this later" until the disk: the backup's question, the network step, then the disk's pane step with the critical cue, "5 of 6".
    await designSize();
    await later();
    await later();
    await later();
    const walk = walkCard(page);
    await walk.locator(".meta").filter({ hasText: /^5 of 6 · I'll show you where$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await walk.locator("h2.walk-headline").filter({ hasText: /^Your disk is not locked/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await walk.getAttribute("data-cue")) !== "critical") throw new Error("the disk's card has no critical cue");
    await walk.locator(".button-primary").filter({ hasText: SHOW_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-walk-watching", volatile: true, viewport: true, reveal: WALK }, async () => {
    // "Show me where" on the disk's pane step opens the pane: the card works with the watching row and keeps a "See if it worked" link; no primary in the window. Volatile, so the walk is reached again before every capture.
    await batchDone();
    // Four steps come before the disk's: the firewall, the shared folder, the backup and the network.
    for (let i = 0; i < 4; i += 1) await later();
    await walkCard(page).locator("h2.walk-headline").filter({ hasText: /^Your disk is not locked/ }).waitFor({ timeout: STEP_TIMEOUT });
    await walkCard(page).locator(".button-primary").filter({ hasText: SHOW_BUTTON }).click();
    await page.locator(".panel .walk[data-state='working']").waitFor({ timeout: STEP_TIMEOUT });
    if (!(await demoCalls(page)).some((c) => c.kind === "openSettingsPane")) throw new Error("no pane was opened");
    await walkCard(page).locator(".activity > li").filter({ hasText: "Watching for the change" }).waitFor({ timeout: STEP_TIMEOUT });
    await walkCard(page).locator(".guided-link").filter({ hasText: SEE_IF_IT_WORKED }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "home-walk-cancelled", viewport: true, reveal: WALK }, async () => {
    await batchDone();
    for (let i = 0; i < 4; i += 1) await later();
    const card = walkCard(page);
    await card.locator(".button-primary").filter({ hasText: SHOW_BUTTON }).click();
    await page.locator(".panel .walk[data-state='working']").waitFor({ timeout: STEP_TIMEOUT });
    await card.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.locator(".panel .walk[data-state='idle']").waitFor({ timeout: STEP_TIMEOUT });
    await card.locator("h2.walk-headline").filter({ hasText: /^Your disk is not locked/ }).waitFor({ timeout: STEP_TIMEOUT });
    await card.locator(".button-primary").filter({ hasText: SHOW_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await card.getByRole("button", { name: "Do this later", exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await card.locator(".activity").count()) !== 0) throw new Error("a cancelled watcher keeps its activity row");
    const focused = await card.locator("h2.walk-headline").evaluate((el) => el === document.activeElement);
    if (!focused) throw new Error("Cancel loses keyboard focus");
    await assertHome(page, { primaries: 1, calls: 0 });
  });
  await visit({ name: "home-later-typed", viewport: true }, async () => {
    // The owner's case on the panel, free: the disk's pane step watching after "Show me where"; a typed "i will do this later" defers it at once, no call, the snooze in talos.guided.
    await result(C_FREE);
    await footPrimary(page).filter({ hasText: SHOW_BUTTON }).click();
    await walkCard(page).locator(".button-primary").filter({ hasText: SHOW_BUTTON }).click();
    await page.locator(".panel .walk[data-state='working']").waitFor({ timeout: STEP_TIMEOUT });
    await sendText(page, "i will do this later");
    await page.waitForFunction(() => document.querySelector(".panel .walk[data-state='working']") === null, undefined, { timeout: STEP_TIMEOUT });
    // The card leaves the slot (its line, LATER_FLASH, is announced, then the notice); the turn gets the app's short line under it, so a typed message never ends on nothing.
    await page.locator(".chat-notice").last().filter({ hasText: /^OK\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    // The walk goes on with whatever is ticked next, never the deferred disk again.
    if ((await page.locator(".panel .walk h2.walk-headline").filter({ hasText: "Your disk is not locked" }).count()) !== 0) throw new Error("the deferred card stays in the slot");
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the typed later form drew a model block");
    const memory = await guidedMemory(page);
    if (((memory?.["snoozed"] ?? {}) as Record<string, string>)["TL-MAC-001"] === undefined) throw new Error("the typed later form wrote no snooze");
    await assertNoFixCalls(page);
    const after = await page.locator(".button-primary:not(.quiet)").count();
    await assertHome(page, { primaries: Math.min(after, 1), calls: 0 });
  });
  await visit({ name: "home-closing", viewport: true }, async () => {
    // Two rows unticked before the batch stay undone: after the walk the closing band counts them, the still-open rows are drawn, "Check again" and Details in the foot, the end line in the chat.
    await result(`${C_BATCH}&fix_delay=0`);
    await untick(page, "TL-MAC-022");
    await untick(page, "TL-MAC-026");
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).click();
    await page.locator('.panel[data-view="done"]').waitFor({ timeout: STEP_TIMEOUT });
    await walkCard(page).waitFor({ timeout: STEP_TIMEOUT });
    while ((await page.locator('.panel[data-view="closing"]').count()) === 0) await later();
    await assertPanelView(page, "closing", /^2 fixed, \d still open\.$/);
    await page.locator(".panel-head .panel-lead").filter({ hasText: /^I'll (keep checking from the menu bar|check again next time you open me)\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-head .ring").count()) !== 1) throw new Error("the closing band draws no ring");
    const open = page.locator(".panel .rows[data-record] li[data-s='still_open']");
    if ((await open.count()) < 2) throw new Error(`expected the two unticked rows still open, found ${await open.count()}`);
    if ((await page.locator(".panel .rows li[data-rule-id='TL-MAC-022'][data-s='still_open'], .panel .rows li[data-rule-id='TL-MAC-026'][data-s='still_open']").count()) !== 2) throw new Error("the unticked rows are not the still-open ones");
    if ((await page.locator(".panel .walk, .panel input.cb").count()) !== 0) throw new Error("the closing panel keeps a card or a checkbox");
    await footPrimary(page).filter({ hasText: CHECK_AGAIN }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".panel-foot .guided-link").filter({ hasText: FULL_CHECK_UP }).waitFor({ timeout: STEP_TIMEOUT });
    // The closing is one plain body line (the band draws the bold title): the counts, then the next-time line.
    await page.locator('.chat-app[data-label="end"] .chat-app-body').filter({ hasText: /^2 fixed, \d still open\. I'll / }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-app[data-label="end"] .chat-headline').count()) !== 0) throw new Error("the closing line is drawn as a headline");
    if ((await chipRow(page)) !== "Write this up · Check again · What did you check?") throw new Error(`the closing chips are ${await chipRow(page)}`);
    await assertCheckupCalls(page, ["plan"]);
    await assertHome(page, { calls: 0 });
    await assertStacked(page);
  });
  await visit({ name: "home-check-again", viewport: true }, async () => {
    // "Check again" rescans: the panel runs the check and lands a fresh result; the transcript starts over with one opening, no person turn, no call.
    await designSize();
    await page.locator('.chat-app[data-label="opening"]').first().evaluate((el) => el.setAttribute("data-qa-old", "1"));
    await footPrimary(page).filter({ hasText: CHECK_AGAIN }).click();
    await page.waitForFunction(() => document.querySelector('.chat-app[data-label="opening"]') !== null && !document.querySelector('.chat-app[data-label="opening"]')!.hasAttribute("data-qa-old"), undefined, { timeout: STEP_TIMEOUT });
    // The batch fixed two things, so the fresh result counts fewer.
    await assertPanelView(page, "result", /^\d things? to fix\. Your Mac: (Poor|At risk|Fair|Good)\.$/);
    if ((await page.locator('.chat-app[data-label="opening"]').count()) !== 1) throw new Error("the transcript holds two openings after Check again");
    if ((await page.locator('.chat-app[data-label="end"], .msg-person').count()) !== 0) throw new Error("the old transcript survived Check again");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-closing-nothing", viewport: true }, async () => {
    // Nothing to fix, licensed: the band's title, no rows, no Check again, Details alone.
    await result(`${HARDENED}&licensed=1`);
    await bandTitleOf(page).filter({ hasText: RESULT_NOTHING }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel .row").count()) !== 0) throw new Error("a row is drawn with nothing to fix");
    await page.locator(".panel-foot.plain .guided-link").filter({ hasText: FULL_CHECK_UP }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { primaries: 0, calls: 0 });
  });

  /* The home tells the truth (the owner's report of 2026-10-20): everything put off, Do it now, the hidden line, what could not be read. */
  const IN_THREE_DAYS = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const ALL_PUT_OFF = encodeURIComponent(JSON.stringify({ version: 1, snoozed: Object.fromEntries(["TL-MAC-001", "TL-MAC-002", "TL-MAC-003", "TL-MAC-010", "TL-MAC-011", "TL-MAC-022", "TL-MAC-026", "TL-MAC-032"].map((id) => [id, IN_THREE_DAYS])), laterCount: { "TL-MAC-001": 9 } }));
  const UNSIGNED = "reset=1&fixture=unsigned-build&onboarded=1&delay=0&provider=chatgpt&ai=available&licensed=1";
  await visit({ name: "home-set-aside", ...HOME }, async () => {
    // The owner's shape: nothing left to fix, ten set aside, the disk put off; the title counts them, the critical one is still urgent, nine rows wait with their reasons.
    await result(`${C_LICENSED}&memory=${ALL_PUT_OFF}`);
    await assertPanelView(page, "result", /^Nothing for me to fix now\. 10 wait on you\. Your Mac: At risk\.$/);
    await page.locator(".panel-head .panel-urgent").filter({ hasText: /^Still urgent: your disk is not locked\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-head .eyebrow .daily-word").filter({ hasText: /Calm/ }).count()) !== 0) throw new Error("the eyebrow reads Calm over an At risk grade");
    await page.locator(".panel-head button.panel-aside").filter({ hasText: /^10 set aside still count in the grade\./ }).waitFor({ timeout: STEP_TIMEOUT });
    const rows = page.locator(".panel ul.aside-list > li.row-aside");
    if ((await rows.count()) !== 9) throw new Error(`expected nine set-aside rows, found ${await rows.count()}`);
    // The by-hand row has no step to plan, so it opens its steps instead.
    if ((await page.locator(".row-aside .row-link").filter({ hasText: /^Do it now$/ }).count()) !== 7) throw new Error("expected Do it now on the seven put-off rows with a step");
    if ((await page.locator(".row-aside[data-rule-id='TL-MAC-011'] .row-link").filter({ hasText: new RegExp(`^${SHOW_HOW}$`) }).count()) !== 1) throw new Error("the put-off by-hand row has no Show me how");
    if ((await page.locator(".row-aside[data-sev='critical'] svg.sev").count()) !== 1) throw new Error("the critical set-aside row draws no octagon");
    if ((await page.locator(".row-aside[data-rule-id='TL-MAC-014'] .row-note").textContent())?.trim() !== "I leave this one to you") throw new Error("the left-alone row lost its reason");
    await page.locator(".panel-note[data-note='hidden']").filter({ hasText: /^1 more is hidden for your level\./ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"] .chat-app-body').filter({ hasText: /^Nothing for me to fix now\. 10 wait on you\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".msg-app .chat-app-body").filter({ hasText: /^I'm reading your Mac now/ }).count()) !== 0) throw new Error("a present-tense diagnosing line sits above the result");
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "home-set-aside-do-now", ...HOME }, async () => {
    // Do it now on the disk: its card lands in the panel slot, the list counts one, the set-aside rows leave; the walk card holds the one primary.
    await result(`${C_LICENSED}&memory=${ALL_PUT_OFF}`);
    await page.locator(".row-aside[data-rule-id='TL-MAC-001'] .row-link").click();
    await walkCard(page).waitFor({ timeout: STEP_TIMEOUT });
    await assertPanelView(page, "result", /^1 thing to fix\. Your Mac: At risk\.$/);
    if ((await page.locator(".panel ul.aside-list").count()) !== 0) throw new Error("the set-aside rows stay with something to fix");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-set-aside-free", ...HOME }, async () => {
    // DESIGN-TIERS 1.2, no licence: the same ten set aside; the disk and the admin account drawn by name, eight in the count line, no hidden line.
    await result(`${C_FREE}&memory=${ALL_PUT_OFF}`);
    await assertPanelView(page, "result", /^Nothing for me to fix now\. 10 wait on you\. Your Mac: At risk\.$/);
    await page.locator(".panel-head .panel-urgent").filter({ hasText: /^Still urgent: your disk is not locked\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    const rows = page.locator(".panel ul.aside-list > li.row-aside");
    if ((await rows.count()) !== 2) throw new Error(`expected two set-aside rows, found ${await rows.count()}`);
    if ((await page.locator(".row-aside[data-rule-id='TL-MAC-001'] .row-link").filter({ hasText: /^Do it now$/ }).count()) !== 1) throw new Error("the put-off disk has no Do it now");
    if ((await page.locator(".row-aside[data-rule-id='TL-MAC-014'] .row-note").textContent())?.trim() !== "I leave this one to you") throw new Error("the left-alone row lost its reason");
    await page.locator(".panel .unlock").filter({ hasText: /^8 more in the full version\./ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-note[data-note='hidden']").count()) !== 0) throw new Error("the free list draws the hidden-for-your-level line");
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "home-set-aside-do-now-free", ...HOME }, async () => {
    // Do it now on the disk, free: its show card lands in the panel slot and the list counts one; nothing runs.
    await result(`${C_FREE}&memory=${ALL_PUT_OFF}`);
    await page.locator(".row-aside[data-rule-id='TL-MAC-001'] .row-link").filter({ hasText: /^Do it now$/ }).click();
    await walkCard(page).waitFor({ timeout: STEP_TIMEOUT });
    await assertPanelView(page, "result", /^1 thing to fix\. Your Mac: At risk\.$/);
    await walkCard(page).locator(".button-primary").filter({ hasText: SHOW_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-closing-free", viewport: true }, async () => {
    // DESIGN-TIERS 1.1, the free closing: the disk put off from its card; nothing fixed, the hidden items one count line, no Check again.
    await result(C_FREE);
    await footPrimary(page).filter({ hasText: SHOW_BUTTON }).click();
    await walkCard(page).waitFor({ timeout: STEP_TIMEOUT });
    while ((await page.locator('.panel[data-view="closing"]').count()) === 0) await later();
    await assertPanelView(page, "closing", /^Nothing fixed, \d still open\.$/);
    await page.locator(".panel .unlock").filter({ hasText: /in the full version\./ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.getByRole("button", { name: CHECK_AGAIN }).count()) !== 0) throw new Error("the free closing offers Check again");
    await page.locator(".panel-foot .guided-link").filter({ hasText: FULL_CHECK_UP }).waitFor({ timeout: STEP_TIMEOUT });
    await assertNoFixCalls(page);
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "home-hidden-level", viewport: true }, async () => {
    // The SSH key is hidden at the default level: one line says so and opens Settings; Back returns to the result.
    await result(C_LICENSED);
    const note = page.locator(".panel-note[data-note='hidden']");
    await note.filter({ hasText: /^1 more is hidden for your level\. Change it in Settings$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
    await note.locator(".guided-link").click();
    await heading(page, "Settings");
    await page.locator("header.title-strip button.toolbar-back").click();
    await page.locator(".panel[data-view='result']").waitFor({ timeout: STEP_TIMEOUT });
  });
  await visit({ name: "home-unread", ...HOME }, async () => {
    // The unsigned dev build: no socket table and no Full Disk Access, so three areas read unknown and one line says so.
    await result(UNSIGNED);
    await page.locator(".panel-note[data-note='unreadable']").filter({ hasText: /^I couldn't check 3 things\. See which$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-unread-see-which", viewport: true }, async () => {
    // See which opens the Full check-up at its Couldn't check card, the build's network card among them.
    await result(UNSIGNED);
    await page.locator(".panel-note[data-note='unreadable'] .guided-link").click();
    await page.locator("#couldnt-check").waitFor({ timeout: STEP_TIMEOUT });
    await page.locator("#unsigned-build").filter({ hasText: "Network checks are unavailable in this build" }).waitFor({ timeout: STEP_TIMEOUT });
  });

  /* The chat beside it (DESIGN-HOME-V2 section 3): the bubble, the model turn, the link form, the dots, the caret, grouping, no AI, the watch cards. */
  await visit({ name: "home-chat", ...HOME, stacked: true }, async () => {
    // A typed question: the bubble on the right, the model's turn with its hidden mark and two paragraphs, the disk's card under it with "Show me in the list" and no primary; the link scrolls the panel row and flashes it.
    await result(`${C_LICENSED}&chat_reply=disk`);
    await sendText(page, "Why does the disk matter?");
    await modelReady(page);
    if ((await page.locator(".msg-person .bubble").count()) !== 1) throw new Error("the typed turn drew no bubble");
    if ((await page.locator(".guided-model .model-text p").count()) !== 2) throw new Error("the two-paragraph reply did not render as two paragraphs");
    if ((await page.locator(".msg-app .avatar").count()) === 0) throw new Error("the app turns draw no avatar");
    const listed = page.locator(".chat-card[data-listed='true']").last();
    await listed.waitFor({ timeout: STEP_TIMEOUT });
    await listed.locator("button.guided-link.chat-show-in-list").filter({ hasText: CHAT_SHOW_IN_LIST }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await listed.locator(".button-primary").count()) !== 0) throw new Error("the listed card draws a primary");
    if ((await chipRow(page)) !== "Why? · What's next? · What if I leave it?") throw new Error(`the chips after a model turn are ${await chipRow(page)}`);
    await listed.locator("button.chat-show-in-list").click();
    await page.locator(".panel .row[data-rule-id='TL-MAC-001'][data-flash='true']").waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 1 });
    await assertStacked(page);
  });
  await visit({ name: "home-chat-pill", volatile: true, viewport: true }, async () => {
    // Scrolled to the top, then something lands: the pill straddles the foot's top edge. Two long replies, since one fits the log at 1100x760 and leaves nothing to scroll up from.
    await result(`${C_LICENSED}&chat_reply=long`);
    await sendText(page, "Tell me everything.");
    await modelReady(page);
    await sendText(page, "And the rest?");
    // The second block's first word, so modelReady reads that reply and not the first one's settled text.
    await page.waitForFunction(() => /\S/.test(document.querySelectorAll(".guided-model .model-text")[1]?.textContent ?? ""), undefined, { timeout: STEP_TIMEOUT });
    await modelReady(page);
    await page.waitForTimeout(400);
    // The person's own scroll: a wheel over the log, never a programmatic scrollTo, which the hook may read as its own.
    const box = await page.locator(".chat").boundingBox();
    if (box !== null) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -3000);
    }
    await page.waitForTimeout(400);
    await chip(page, "What's next?");
    await page.locator("button.chat-pill").waitFor({ timeout: STEP_TIMEOUT });
    const top = await page.locator(".chat").evaluate((el) => el.scrollTop);
    if (top > 48) throw new Error(`the log followed the append while the person was scrolled up (scrollTop ${top})`);
    await assertHome(page, { calls: 2 });
  });
  await visit({ name: "home-chat-thinking", volatile: true, viewport: true, stacked: true }, async () => {
    // Invariants 1 and 2 at the real pace: one evaluate right after Enter reads the bubble, the three dots, Stop, no chips and the breathing spiral; no badge, no card, one call.
    await result(`${C_LICENSED}&chat_first_partial=60000`, { paced: true });
    await sendText(page, "Why does the disk matter?");
    assertFirstFrame(await firstFrame(page));
    if ((await page.locator(".guided-model .chat-badge").count()) !== 0) throw new Error("a badge was drawn under the block");
    if ((await page.locator(".chat .chat-card").count()) !== 0) throw new Error("a card appeared before the stream completed");
    const dots = await page.locator(".guided-model .dots i").first().evaluate((el) => getComputedStyle(el).animationName);
    if (dots !== "bounce") throw new Error(`the dots run ${dots}, expected bounce`);
    await assertHome(page, { calls: 1 });
    await assertStacked(page);
  });
  await visit({ name: "chat-stopped", viewport: true }, async () => {
    await designSize();
    await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).click();
    await page.locator(".chat-person-turn .chat-person-meta").filter({ hasText: /^Stopped\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat-person-turn button.chip").filter({ hasText: /^Send again$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the partial text survived Stop");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "home-chat-writing", volatile: true, ...HOME, stacked: true }, async () => {
    // The caret after the last written character while the reply streams at the real pace; the dots are gone.
    await result(`${C_LICENSED}&chat_reply=long`, { paced: true });
    await sendText(page, "Tell me everything.");
    await page.locator(".guided-model .caret").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model .dots").count()) !== 0) throw new Error("the dots survived the first word");
    const caret = await page.locator(".guided-model .caret").evaluate((el) => getComputedStyle(el).animationName);
    if (caret !== "caret-blink") throw new Error(`the caret runs ${caret}, expected caret-blink`);
    if ((await page.locator("button.chip").count()) !== 0) throw new Error("the chips stay while the reply streams");
    await assertHome(page, { calls: 1 });
    await assertStacked(page);
  });
  await visit({ name: "home-chat-grouped", viewport: true }, async () => {
    // Two typed zero-call forms in a row: each gets the app's one line (ticked, then already ticked), no call, no run; a person turn draws no avatar.
    await result(C);
    await untick(page, "TL-MAC-002");
    await sendText(page, "do it for me");
    await page.locator(".msg-app .chat-app-body").filter({ hasText: CHAT_TICKED_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await tickedCount(page)) !== RESULT_TICKED) throw new Error(`the typed form left ${await tickedCount(page)} rows ticked, expected ${RESULT_TICKED}`);
    await sendText(page, "do it for me");
    await page.locator(".msg-app .chat-app-body").filter({ hasText: CHAT_TICKED_ALREADY_LINE }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".msg-person .bubble").count()) !== 2) throw new Error(`expected two bubbles, found ${await page.locator(".msg-person .bubble").count()}`);
    if ((await page.locator(".msg.msg-person .avatar").count()) !== 0) throw new Error("a person turn draws an avatar");
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-no-ai", viewport: true }, async () => {
    // No AI connected: the composer stays with its own placeholder, the connect line under it once, the chips stay, the panel is unchanged.
    // Licensed: unlicensed, a stored ChatGPT is not in use and On this Mac answers (DESIGN-TIERS 2.7); home-no-ai-free covers that.
    await result("reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=not_connected&licensed=1");
    if ((await composer(page).getAttribute("placeholder")) !== CHAT_PLACEHOLDER_NO_AI) throw new Error("the no-AI placeholder is wrong");
    const line = page.locator(".chat-foot .connect-line");
    if ((await line.count()) !== 1) throw new Error(`expected the connect line once, found ${await line.count()}`);
    await line.filter({ hasText: CHAT_CONNECT_LINE }).locator("button.guided-link").filter({ hasText: CHAT_CONNECT_LINK }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await chipRow(page)) !== RESULT_CHIPS) throw new Error(`the no-AI chips are ${await chipRow(page)}`);
    await footPrimary(page).filter({ hasText: BATCH_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-no-ai-refusal", viewport: true }, async () => {
    // A typed sentence outside the grammar: the one refusal line with its one link, no call, no model block.
    await designSize();
    await sendText(page, "Why does the disk matter?");
    const answer = page.locator(".msg-app").filter({ hasText: CHAT_NO_AI }).last();
    await answer.waitFor({ timeout: STEP_TIMEOUT });
    if ((await answer.locator("button.guided-link").filter({ hasText: CHAT_CONNECT_LINK }).count()) !== 1) throw new Error("the refusal lacks its Connect link");
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a model block was drawn with no AI");
    if ((await page.locator(".msg-person .bubble").count()) !== 1) throw new Error("the typed sentence drew no bubble");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-no-ai-free", viewport: true }, async () => {
    // DESIGN-TIERS 1.3, no licence on a Mac that cannot run Apple Intelligence: no connect line; a typed question names the full version's providers with Unlock.
    await result("reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=apple&ai=device_not_eligible");
    if ((await page.locator(".chat-foot .connect-line").count()) !== 0) throw new Error("the connect line is drawn while Connect has nothing to pick");
    await footPrimary(page).filter({ hasText: SHOW_BUTTON }).waitFor({ timeout: STEP_TIMEOUT });
    await sendText(page, "Why does the disk matter?");
    const answer = page.locator(".msg-app").filter({ hasText: "I can answer that with ChatGPT or Claude in the full version." }).last();
    await answer.waitFor({ timeout: STEP_TIMEOUT });
    await answer.locator("button.guided-link").filter({ hasText: /^Unlock$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a model block was drawn with no AI");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-no-ai-apple-off", viewport: true }, async () => {
    // DESIGN-TIERS 1.3, no licence with Apple Intelligence off on a Mac that can run it: the refusal says to turn it on, with its settings link.
    await result("reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=apple&ai=apple_intelligence_not_enabled");
    await sendText(page, "Why does the disk matter?");
    const answer = page.locator(".msg-app").filter({ hasText: "Turn on Apple Intelligence and I can answer that." }).last();
    await answer.waitFor({ timeout: STEP_TIMEOUT });
    await answer.locator("button.guided-link").filter({ hasText: /^Open Apple Intelligence settings$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-watch-look", viewport: true }, async () => {
    // A notification tap (watch_open=watch): the time divider, the lead, the look card with "Show me" and "I know, leave it" as the window's one primary; the panel's primary quiet; the watch chips.
    await result(`${C_LICENSED}&watch=look&watch_open=watch`);
    const look = page.locator('.chat-card[data-kind="watch"][data-live="true"]');
    await look.waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-day").filter({ hasText: /^Today, \d{2}:\d{2}$/ }).count()) !== 1) throw new Error("the time divider is missing before the watch exchange");
    await page.locator('.chat-app[data-label="watch"] .chat-app-body').filter({ hasText: CHAT_LOOK_LEAD }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await look.getAttribute("data-cue")) !== "high") throw new Error("the look card has no high cue");
    // The tap lands the home as a root: no stale Back in the strip.
    if ((await page.locator("header.title-strip button.toolbar-back").count()) !== 0) throw new Error("the notification tap left a Back on the home");
    await look.locator(".button-primary").filter({ hasText: new RegExp(`^${CHAT_LOOK_PRIMARY}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    await look.locator(".guided-link").filter({ hasText: CHAT_LOOK_LINK }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-foot .button-primary.quiet").count()) !== 1) throw new Error("the panel's primary is not quiet behind the look card");
    if ((await chipRow(page)) !== "Look into this · Watch closer · What's next?") throw new Error(`the watch chips are ${await chipRow(page)}`);
    // The card lands after the opening: the day divider, the opening, then the watch exchange.
    const order = await page.evaluate(() => {
      const opening = document.querySelector('.chat-app[data-label="opening"]');
      const card = document.querySelector('.chat-card[data-kind="watch"]');
      return opening !== null && card !== null && (opening.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    });
    if (!order) throw new Error("the look card does not follow the opening");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-watch-act", viewport: true }, async () => {
    // The watch's act-now item: the "Act now:" headline, the critical cue, "See what to do" the one primary, the link acknowledges; the panel's primary quiet.
    await result(`${C_LICENSED}&watch=act`);
    const act = page.locator('.chat-card[data-kind="watch"][data-live="true"]');
    await act.waitFor({ timeout: STEP_TIMEOUT });
    await act.locator(".chat-headline").filter({ hasText: /^Act now:/ }).waitFor({ timeout: STEP_TIMEOUT });
    await act.locator(".button-primary").filter({ hasText: CHAT_WATCH_PRIMARY }).waitFor({ timeout: STEP_TIMEOUT });
    await act.locator(".guided-link").filter({ hasText: CHAT_WATCH_LINK }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-foot .button-primary.quiet").count()) !== 1) throw new Error("the panel's primary is not quiet behind the act card");
    await assertRecorded(page, "watch:notified", "sig.persistence_new");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-gear", viewport: true }, async () => {
    // The strip's one control on the home: the gear, named Settings; it opens Settings, where no gear is drawn, and Back returns to the result.
    await result(C_LICENSED);
    await assertHomeShell(page);
    const gear = page.locator("button.strip-gear[aria-label='Settings'][title='Settings']");
    await gear.click();
    await heading(page, "Settings");
    if ((await page.locator("button.strip-gear").count()) !== 0) throw new Error("Settings draws the gear");
    const label = await page.locator("header.title-strip button.toolbar-back").getAttribute("aria-label");
    if (label !== "Back to Home") throw new Error(`Settings' Back reads "${label}"`);
    await back(page);
    await assertPanelView(page, "result", RESULT_TITLE);
    await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await gear.count()) !== 1) throw new Error("the gear is missing after Back");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "finding-back-from-chat", volatile: true, viewport: true }, async () => {
    // C2: the canned reply names the system guard, which passes on the dev machine, so no Details card and no row land; the reply stands alone.
    await result(`${C}&chat_reply=cannot`);
    await sendText(page, "Why can't you switch the guard back on?");
    await modelReady(page);
    if ((await page.locator(".chat .chat-card, .chat .chat-row").count()) !== 0) throw new Error("a card or a row landed for a rule that passes");
    // A detour through Settings: the strip's Back names the home, and the transcript is there on return.
    await openSettings(page);
    const label = await page.locator("header.title-strip button.toolbar-back").getAttribute("aria-label");
    if (label !== "Back to Home") throw new Error(`Settings' Back reads "${label}"`);
    await back(page);
    await page.locator(".home-split .guided-chat").waitFor({ timeout: STEP_TIMEOUT });
    // Back lands focus on the chat's heading, never on body.
    const focusedTag = await page.evaluate(() => `${document.activeElement?.tagName ?? ""}.${document.activeElement?.className ?? ""}`);
    // The chat's hidden heading is an h2 (the band's title is the home's one h1).
    if (!/^H2\./.test(focusedTag)) throw new Error(`focus after Back is on ${focusedTag}, not the chat's heading`);
    if ((await page.locator(".msg-person .bubble").count()) !== 1) throw new Error("the person turn did not survive the detour");
    if ((await page.locator("button.toolbar-back").count()) !== 0) throw new Error("the home draws Back after the return");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-reduced-motion", volatile: true, viewport: true }, async () => {
    // A held turn under reduced motion: the dots stand still and the spiral does not breathe.
    await result(`${C_LICENSED}&chat_first_partial=60000`, { reducedMotion: true });
    await sendText(page, "Why does the disk matter?");
    await page.locator(".guided-model .dots i").first().waitFor({ timeout: STEP_TIMEOUT });
    const dots = await page.locator(".guided-model .dots i").first().evaluate((el) => ({ name: getComputedStyle(el).animationName, duration: getComputedStyle(el).animationDuration }));
    if (!(dots.name === "none" || parseFloat(dots.duration) < 0.01)) throw new Error(`the dots bounce under reduced motion (${dots.name} ${dots.duration})`);
    const spiral = await page.locator("[data-testid=hero-spiral] svg").first().evaluate((el) => ({ name: getComputedStyle(el).animationName, duration: getComputedStyle(el).animationDuration }));
    if (!(spiral.name === "none" || parseFloat(spiral.duration) < 0.01)) throw new Error(`the spiral breathes under reduced motion (${spiral.name} ${spiral.duration})`);
    await assertHome(page, { calls: 1 });
    await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).click();
  });
  await visit({ name: "chat-still-waiting", volatile: true, viewport: true }, async () => {
    await result(`${C_LICENSED}&chat_first_partial=9000`);
    await sendText(page, "Why does the disk matter?");
    await page.locator(".guided-model .msg-meta").filter({ hasText: CHAT_STILL_WAITING }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-still-waiting-paced", volatile: true, viewport: true }, async () => {
    // Invariant 5 at the real pace: the dots and no still-waiting line at 7 s, the line under the dots at 8.5 s, both gone once the first word lands at 9 s.
    await result(`${C_LICENSED}&chat_first_partial=9000`, { paced: true });
    await sendText(page, "Why does the disk matter?");
    const sentAt = Date.now();
    const line = page.locator(".guided-model .msg-meta").filter({ hasText: CHAT_STILL_WAITING });
    const dots = page.locator(".guided-model .dots");
    await page.waitForTimeout(Math.max(0, 7000 - (Date.now() - sentAt)));
    if ((await line.count()) !== 0) throw new Error("the still-waiting line appeared before eight seconds");
    if ((await dots.count()) !== 1) throw new Error("the dots are missing while the first word is awaited");
    await page.waitForTimeout(Math.max(0, 8500 - (Date.now() - sentAt)));
    if ((await line.count()) !== 1) throw new Error("the still-waiting line is missing at 8.5 s");
    await page.waitForFunction(() => (document.querySelector(".guided-model .model-text")?.textContent ?? "").length > 0, undefined, { timeout: STEP_TIMEOUT });
    if ((await line.count()) !== 0) throw new Error("the still-waiting line survived the first partial");
    if ((await dots.count()) !== 0) throw new Error("the dots survived the first partial");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-details-round-trip", volatile: true, viewport: true }, async () => {
    // C1: the turn streams on while Settings, then the Overview, are open; back on the home the whole reply is there with no stopped line, one call.
    await result(`${C_LICENSED}&chat_first_partial=2500`);
    await sendText(page, "Why does the disk matter?");
    await page.locator(".guided-model .dots").waitFor({ timeout: STEP_TIMEOUT });
    await openSettings(page);
    await page.waitForTimeout(3500);
    await back(page);
    await page.locator(".home-split .guided-chat").waitFor({ timeout: STEP_TIMEOUT });
    await assertRoundTrip(page, "Why does the disk matter?");
    await openOverview(page);
    await back(page);
    await page.locator(".home-split .guided-chat").waitFor({ timeout: STEP_TIMEOUT });
    await assertRoundTrip(page, "Why does the disk matter?");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-model-cards", viewport: true }, async () => {
    // The demo streams one word every 40 ms at the real pace (pace=0 turns motion off, which coalesces partials at 400 ms): at least twelve lengths, no badge at any sample, then the listed card.
    await result(`${C_LICENSED}&chat_reply=disk`, { paced: true });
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
            lengths.push(block.querySelector(".model-text")?.textContent?.length ?? 0);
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
    await page.locator(".chat-card[data-listed='true']").first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model .model-text p").count()) !== 2) throw new Error("the two-paragraph reply did not render as two paragraphs");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-greeting", viewport: true }, async () => {
    // "hi": two paragraphs in the model's own voice, no card, no row, no notice, one call.
    await result(`${C}&chat_reply=greeting`);
    await sendText(page, "hi");
    await modelReady(page);
    if ((await page.locator(".guided-model .model-text p").count()) !== 2) throw new Error("the greeting did not render as two paragraphs");
    if ((await page.locator(".chat .chat-card, .chat-row, .chat-notice").count()) !== 0) throw new Error("a card, a row or a notice landed on a greeting");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-dropped-reply", viewport: true }, async () => {
    // A reply the validator dropped: the authored line, no block, no badge, no card, Send again on the person's turn.
    await result(`${C}&chat_fail=rejected_output`);
    await sendText(page, "hi");
    await page.locator(".chat").getByText(CHAT_COULD_NOT_USE, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model, .chat-badge, .chat .chat-card").count()) !== 0) throw new Error("a dropped reply left a block, a badge or a card");
    await page.locator(".chat-person-turn button.chip").filter({ hasText: /^Send again$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-comma", viewport: true }, async () => {
    // A lone comma is not a turn: Send stays disabled and Enter sends nothing.
    await result(C);
    await composer(page).fill(",");
    if (!(await page.locator(".chat-composer button[aria-label='Send']").isDisabled())) throw new Error("Send is enabled for a lone comma");
    await composer(page).press("Enter");
    if ((await page.locator(".msg-person").count()) !== 0) throw new Error("a lone comma was sent as a turn");
    await assertHome(page, { calls: 0 });
  });
  for (const [name, reply, line] of [
    ["chat-outside", "outside", CHAT_OUTSIDE],
    ["chat-app-voice", "app_voice", CHAT_COULD_NOT_USE],
  ] as const) {
    await visit({ name, viewport: true }, async () => {
      await result(`${C}&chat_reply=${reply}`);
      await sendText(page, "What is the weather?");
      await page.locator(".chat").getByText(line, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
      await assertHome(page, { calls: 1 });
    });
  }
  for (const [name, fail, line] of [
    ["chat-limit-notice", "limit_reached", "Your ChatGPT allowance is used up for now."],
    ["chat-signed-out-notice", "needs_sign_in", "ChatGPT signed me out."],
    ["chat-did-not-answer", "provider_unavailable", "ChatGPT didn't answer."],
    ["chat-too-long", "too_long", CHAT_TOO_LONG],
  ] as const) {
    await visit({ name, viewport: true }, async () => {
      await result(`${C}&chat_fail=${fail}`);
      await sendText(page, "Why does the backup matter?");
      await page.locator(".chat").getByText(line, { exact: false }).first().waitFor({ timeout: STEP_TIMEOUT });
      if ((await page.locator(".guided-model").count()) !== 0) throw new Error("a failed turn left a model block");
      await assertHome(page, { calls: 1 });
    });
  }
  /* Busy slots and "later" (2026-10-18, the owner's report): busy never reads as "didn't answer", the later forms defer at zero calls. */
  await visit({ name: "chat-busy-explain", volatile: true, viewport: true }, async () => {
    // The turn goes out and comes back busy once (chat_fail_once): the app line with no chip, the turn kept, the dots and Stop, then the re-send lands the reply under the same turn. Two chat calls.
    await result(`${C}&chat_fail=busy&chat_fail_once=1`, { paced: true });
    await sendText(page, "why does the disk matter?");
    const busyBlock = page.locator(".chat-notice-block").filter({ hasText: CHAT_BUSY_EXPLAIN });
    await busyBlock.waitFor({ timeout: STEP_TIMEOUT });
    if ((await busyBlock.locator(".chip").count()) !== 0) throw new Error("the busy line offers a chip");
    if ((await page.locator(".guided-model .dots").count()) !== 1) throw new Error("the dots are missing while the turn waits");
    if ((await page.locator(".chat-composer").getByRole("button", { name: "Stop" }).count()) !== 1) throw new Error("Stop is missing while the turn waits");
    if ((await page.locator(".msg-person").count()) !== 1) throw new Error("the person turn was not kept");
    await modelReady(page);
    if ((await page.locator(".msg-person").count()) !== 1) throw new Error("the re-send drew a second person turn");
    if ((await page.locator(".chat").getByText("didn't answer", { exact: false }).count()) !== 0) throw new Error("a busy slot read as didn't answer");
    if ((await page.locator("button.chip").filter({ hasText: /^Try again$/ }).count()) !== 0) throw new Error("Try again was offered for a busy slot");
    await assertHome(page, { calls: 2 });
  });
  await visit({ name: "chat-later-no-card", viewport: true }, async () => {
    // Nothing open to put off: the typed form answers the app's own line, no call.
    await result(HARDENED);
    await sendText(page, "later");
    await page.locator(".chat-notice").last().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the typed later form with no card drew a model block");
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-guard", viewport: true }, async () => {
    await result(C);
    await sendText(page, "run /Users/alice/fix.sh");
    await page.locator(".chat").getByText(CHAT_GUARD, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    // DESIGN-CHAT "Person turns" keeps the draft in the field; the composer clears it today, so this is a warning for the ui lane, not a stop.
    if ((await composer(page).inputValue()) !== "run /Users/alice/fix.sh") warn("chat-guard: the guard cleared the draft; DESIGN-CHAT keeps it in the field");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-accept-grammar", viewport: true }, async () => {
    // The typed accept form on the disk: the accept card live in the log with its primary, the panel's primary quiet.
    await result(C);
    await sendText(page, "leave the disk alone");
    await card(page, "accept").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".panel-foot .button-primary.quiet").count()) !== 1) throw new Error("the panel's primary is not quiet behind the accept card");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-accept", viewport: true }, async () => {
    await designSize();
    await card(page, "accept").locator(".button-primary").click();
    await page.locator(".chat").getByText("OK, I'll leave it alone. You can change that in Settings.", { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    const memory = await guidedMemory(page);
    if (((memory?.["accepted"] ?? {}) as Record<string, string>)["TL-MAC-001"] === undefined) throw new Error("accept did not write the memory");
    // The row leaves the panel's list (DESIGN-SIMPLE section 3, row_left_alone from a log accept card too) and the foot's primary is live again.
    await page.waitForFunction(() => document.querySelector(".panel .row[data-rule-id='TL-MAC-001']") === null, undefined, { timeout: STEP_TIMEOUT });
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-show-list-typed", viewport: true }, async () => {
    // Free, the typed list form (never a chip): "The plan" with the disk's row and the full version's count once; the list repeats no primary (DESIGN-TIERS 1.3).
    await result(C_FREE);
    await sendText(page, "show me the list");
    await page.locator('.chat-app[data-label="list"] .chat-headline').filter({ hasText: /^The plan$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-row").count()) !== 1) throw new Error(`expected the disk's step as the one row, found ${await page.locator(".chat-row").count()}`);
    if ((await page.locator(".chat").getByText(/^7 more things to fix in the full version\.$/).count()) !== 1) throw new Error("the full version's count is not said exactly once");
    if ((await page.locator("button.chip").filter({ hasText: /^Show me the list$/ }).count()) !== 0) throw new Error("the list is offered as a chip");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-list-empty", viewport: true }, async () => {
    // The owner's empty "The plan" heading: with nothing undone the typed form answers one line, no heading, no card.
    await result(`${HARDENED}&licensed=1`);
    await sendText(page, "show me the list");
    await page.locator(".chat").getByText(CHAT_LIST_EMPTY, { exact: true }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator('.chat-app[data-label="list"] .chat-headline, .chat-row, .chat .chat-card').count()) !== 0) throw new Error("the empty list drew a heading, a row or a card");
    await assertHome(page, { primaries: 0, calls: 0 });
  });
  await visit({ name: "chat-watch-draft", viewport: true }, async () => {
    // watch:open { screen: "chat", question } lands as a draft in the field, never a send.
    await result(`${C}&watch_open=chat&question=why`);
    await page.waitForFunction(() => (document.querySelector(".composer textarea") as HTMLTextAreaElement | null)?.value === "why", undefined, { timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-apple-derived-row", viewport: true }, async () => {
    // On this Mac answers in the ask shape: relatedRuleIds draw "Details:" rows under the block, never a card.
    await result("reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=apple&ai=available&chat_reply=too_many");
    await sendText(page, "What else is worth doing?");
    await modelReady(page, "apple");
    await page.locator(".chat-row").filter({ hasText: /^Details: / }).first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat .chat-card").count()) !== 0) throw new Error("the on-device reply landed a card from relatedRuleIds");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-composer-near-limit", viewport: true }, async () => {
    await result(C);
    await composer(page).fill("a".repeat(445));
    await page.locator(".chat-count").filter({ hasText: "55 left" }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-watch-act-now-mid-chat", viewport: true }, async () => {
    // The watch flips to act now while the chat is on screen: the exchange lands last, the log at the bottom, no pill, no call.
    await result(`${C_LICENSED}&watch=calm&watch_flip=act_now&watch_flip_after=1500`);
    await chip(page, "What did you check?");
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
    if ((await page.locator("button.chat-pill").count()) !== 0) throw new Error("the pill shows on the act-now exchange");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-activity-watch-check", volatile: true, viewport: true }, async () => {
    // "Check now" on the open_watch card: one running row "Checking your Mac" while the demo holds checking true; real pace, so the 20 s fallback stays away.
    await result(`${C_LICENSED}&watch=calm&check_delay=60000&chat_reply=watch`, { paced: true });
    await sendText(page, "Is the watch on?");
    await modelReady(page);
    await card(page, "watch").getByRole("button", { name: "Check now" }).click();
    await page.locator('.chat-activity-row[data-state="running"]').filter({ hasText: "Checking your Mac" }).waitFor({ timeout: STEP_TIMEOUT });
    const after = await page.locator(".button-primary:not(.quiet)").count();
    await assertHome(page, { primaries: Math.min(after, 1), calls: 1 });
  });

  /* AGENT part B region (docs/design/DESIGN-AGENT.md section 6): reminders, the write-up, the what-if; the walk's checklist is the panel's now. */
  const DISK_HEADLINE = "Your disk is not locked";
  const reminders = async (): Promise<Record<string, string>> => {
    const stored = await page.evaluate(() => localStorage.getItem("talos.guided"));
    return (JSON.parse(stored ?? "{}") as { reminders?: Record<string, string> }).reminders ?? {};
  };
  await visit({ name: "chat-opening-reminder", viewport: true }, async () => {
    // A due reminder: one lead line before the opening's sentence; the panel lists the step, so no card lands in the log.
    await result(`${C}&remind=due`);
    await page.locator('.chat-app[data-label="opening"] .chat-app-lead').filter({ hasText: "You asked me to bring this up today: The firewall is off." }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".chat-app-lead").count()) !== 1) throw new Error("the reminder lead is drawn more than once");
    if (Object.keys(await reminders()).length !== 0) throw new Error("the due reminder was not cleared at landing");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-opening-reminder-free", viewport: true }, async () => {
    // DESIGN-TIERS 2.6, no licence: a due reminder on the firewall, a hidden item, is not said and stays due.
    await result(`${C_FREE}&remind=due`);
    if ((await page.locator(".chat-app-lead").count()) !== 0) throw new Error("a reminder on a hidden item was said");
    if (Object.keys(await reminders()).length !== 1) throw new Error("the hidden item's reminder was cleared");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-free-do-it", viewport: true }, async () => {
    // DESIGN-TIERS 1.3: the disk unticked, a typed "do it for me" ticks it and names "Show me where"; nothing runs.
    await result(C_FREE);
    await untick(page, "TL-MAC-001");
    await sendText(page, "do it for me");
    await page.locator(".msg-app .chat-app-body").filter({ hasText: CHAT_TICKED_LINE_FREE }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await tickedCount(page)) !== 1) throw new Error(`expected the disk ticked again, found ${await tickedCount(page)}`);
    await assertNoFixCalls(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "home-result-free-no-urgent", ...HOME }, async () => {
    // DESIGN-TIERS 1.1, filevault-on with no licence: no row, the alone count line with Unlock, no urgent line, "Full check-up" as the one primary.
    await result(`${C_FREE.replace("fixture=dev-machine", "fixture=filevault-on")}`);
    await assertPanelView(page, "result", /^7 things to fix\. Your Mac: Poor\.$/);
    if ((await resultRows(page).count()) !== 0) throw new Error(`expected no row, found ${await resultRows(page).count()}`);
    if ((await page.locator(".panel-head .panel-urgent").count()) !== 0) throw new Error("an urgent line is drawn with nothing critical");
    await page.locator(".panel .unlock").filter({ hasText: /^All 7 are in the full version\./ }).waitFor({ timeout: STEP_TIMEOUT });
    await footPrimary(page).filter({ hasText: FULL_CHECK_UP }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"] .chat-app-body').filter({ hasText: /^I found 7 things\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(".chat-notice").filter({ hasText: /^All 7 are in the full version\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-show-list-free-no-urgent", viewport: true }, async () => {
    // The same Mac: "show the list" says all seven are in the full version, with Unlock; no "What is urgent?" chip with nothing urgent.
    await designSize();
    await sendText(page, "show me the list");
    const line = page.locator(".chat-notice-block").filter({ hasText: /^All 7 things to fix are in the full version\./ }).last();
    await line.waitFor({ timeout: STEP_TIMEOUT });
    await line.locator("button.guided-link").filter({ hasText: /^Unlock$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.chip").filter({ hasText: /^What is urgent\?$/ }).count()) !== 0) throw new Error("What is urgent? is offered with nothing urgent");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-remind-sunday", viewport: true }, async () => {
    // The typed reminder names the rule: the reminder line, talos.guided gains the date, no call.
    await result(C);
    await sendText(page, "remind me about the disk on Sunday");
    await page.locator('.chat-app[data-label="remind"]').filter({ hasText: `OK. I'll bring it up on Sunday: ${DISK_HEADLINE}.` }).waitFor({ timeout: STEP_TIMEOUT });
    const until = (await reminders())["TL-MAC-001"];
    if (until === undefined || new Date(until).getDay() !== 0) throw new Error(`the Sunday reminder is not on a Sunday: ${until}`);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-whatif", viewport: true }, async () => {
    // Zero calls: the cost line only (the why is the card's), the step's card listed, "Leave it alone" in the chips; no third line on a high rule.
    await result(C);
    await sendText(page, "what if I leave the firewall alone?");
    const body = page.locator('.chat-app[data-label="what_if"] p.chat-app-body');
    await body.first().waitFor({ timeout: STEP_TIMEOUT });
    const lines = await body.allTextContents();
    if (lines.length !== 1 || !lines[0]!.startsWith("Leaving it keeps ") || !lines[0]!.endsWith(" off your score.")) throw new Error(`the what-if answer is not the cost line alone: ${JSON.stringify(lines)}`);
    await page.locator("button.chip").filter({ hasText: /^Leave it alone$/ }).waitFor({ timeout: STEP_TIMEOUT });
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-whatif-critical", viewport: true }, async () => {
    await result(C);
    await sendText(page, "what if I leave the disk alone?");
    const body = page.locator('.chat-app[data-label="what_if"] p.chat-app-body');
    await body.first().waitFor({ timeout: STEP_TIMEOUT });
    const lines = await body.allTextContents();
    if (lines.length !== 2 || lines[1] !== "This is the one that would hurt most.") throw new Error(`the critical what-if is not the cost line then its own: ${JSON.stringify(lines)}`);
    if ((await page.locator(".chat-card[data-listed='true'] .chat-headline").filter({ hasText: DISK_HEADLINE }).count()) !== 1) throw new Error("the disk's card is not listed under the what-if");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-writeup", viewport: true }, async () => {
    // Typed (the result's third chip is the week's): authored text, no path, no "Where:", one primary ("Copy it") with the panel's quiet, one link ("Save as a file…").
    await result(C);
    await sendText(page, "write this up");
    const pre = page.locator("pre.chat-writeup");
    await pre.waitFor({ timeout: STEP_TIMEOUT });
    const text = (await pre.textContent()) ?? "";
    if (text.includes("/") || text.includes("Where:") || text.includes("TL-MAC-")) throw new Error("the write-up carries a path, a Where: line or a rule id");
    if (!text.startsWith("Talos Labs check-up, ")) throw new Error(`the write-up does not start with its title: ${text.slice(0, 40)}`);
    const links = card(page, "write_up").locator(".guided-link");
    if ((await links.count()) !== 1 || ((await links.first().textContent()) ?? "").trim() !== "Save as a file…") throw new Error("the write-up card does not draw its one save link");
    if ((await page.locator(".panel-foot .button-primary.quiet").count()) !== 1) throw new Error("the panel's primary is not quiet behind the write-up card");
    await assertHome(page, { calls: 0 });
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
    if ((await round().locator(".button-primary, .guided-link, button.chip").count()) !== 0) throw new Error("the investigation message carries a primary, a link or a chip");
    if ((await callsOf(page, "watch_investigate")).length !== 1) throw new Error(`expected one watch_investigate, recorded ${(await callsOf(page, "watch_investigate")).length}`);
    return state;
  };
  /** A refusal line with no way out at all: no link and no chip in its block. */
  const assertRefusal = async (text: string, link: string | null): Promise<void> => {
    const block = page.locator(".chat-notice-block").filter({ has: page.locator(".chat-notice", { hasText: text }) }).last();
    await block.waitFor({ timeout: STEP_TIMEOUT });
    if ((await block.locator("button.chip").count()) !== 0) throw new Error("the refusal carries a chip");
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
  /** The round's first grey line near the top of the log, so the shot shows it. */
  const showModelLine = async (): Promise<void> => {
    await page.locator(".chat").evaluate((log) => {
      const line = log.querySelector("p.guided-model-line");
      if (line instanceof HTMLElement) log.scrollTo({ top: Math.max(0, line.offsetTop - 120), behavior: "instant" });
    });
    await settle(page);
  };
  /** The typed form with the write-up card newest (it names no rule), so the bare phrase takes the signal path and never a recheck. */
  const typedOnWriteUp = async (query: string, text: string): Promise<void> => {
    await result(query);
    await sendText(page, "write this up");
    await page.locator("pre.chat-writeup").waitFor({ timeout: STEP_TIMEOUT });
    await sendText(page, text);
  };
  await visit({ name: "chat-investigate", volatile: true, viewport: true }, async () => {
    // The chip on the act card: the round's lead at the tap, one running row, no second round from a second ask while it runs.
    await result(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=changed&fix_delay=60000`);
    await chip(page, CHAT_LOOK_CHIP);
    await round().locator(".chat-app-body").filter({ hasText: ROUND_LEAD }).waitFor({ timeout: STEP_TIMEOUT });
    await page.locator(`${ROUND} li.chat-activity-row[data-state="running"]`).first().waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(`${ROUND} li.chat-activity-row[data-state="running"]`).count()) !== 1) throw new Error("expected one running probe row in the round");
    if ((await round().locator("p.chat-round-state").count()) !== 0) throw new Error("the state line is drawn before the rows settle");
    await sendText(page, "look into this");
    await settle(page);
    if ((await page.locator(".msg-person").count()) !== 1) throw new Error("a second ask while the round runs was echoed; it does nothing but scroll");
    if ((await composer(page).inputValue()) !== "look into this") throw new Error("a second ask while the round runs cleared the draft for nothing");
    await composer(page).fill("");
    if ((await page.locator(ROUND).count()) !== 1) throw new Error("a second ask while the round runs started a second round");
    if ((await callsOf(page, "watch_investigate")).length !== 1) throw new Error("a second ask while the round runs called watch_investigate again");
    await assertRecorded(page, "watch_investigate", "sig.persistence_new");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-done", viewport: true }, async () => {
    // Typed on a look state with the write-up card newest: three rows reading changed, one grey line, the state line, the closer chip after it.
    await typedOnWriteUp(`${C_LICENSED}&watch=look&watchAi=chatgpt&investigate=changed&fix_delay=0`, "look into this");
    const rated = await assertRoundDone(3, "changed", true);
    // C5: a round rated look lands the look card, as the notification tap does: Show me and I know, leave it, no act-now prefix.
    if (/^Still (one thing|\d+ things) to look at\.$/.test(rated)) {
      const look = page.locator('.chat .chat-card[data-kind="watch"]').last();
      await look.waitFor({ timeout: STEP_TIMEOUT });
      if ((await look.locator(".button-primary").filter({ hasText: /^Show me$/ }).count()) !== 1) throw new Error("the look card after a look round has no Show me");
      if ((await look.locator(".guided-link").filter({ hasText: /^I know, leave it$/ }).count()) !== 1) throw new Error("the look card after a look round has no I know, leave it");
      if (((await look.locator(".chat-headline").textContent()) ?? "").includes("Act now")) throw new Error("the look round landed the act card");
    } else throw new Error(`the look state's round rated ${rated}, expected the look line`);
    await page.locator("button.chip").filter({ hasText: new RegExp(`^${CHAT_CLOSER_CHIP}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.chip").filter({ hasText: new RegExp(`^${CHAT_LOOK_CHIP}$`) }).count()) !== 0) throw new Error("the look chip is offered again right after its own round");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-apple", viewport: true }, async () => {
    // The demo's apple judge does give a reason (adapters/demo-watch.ts providerFor), so the line draws and never the app's own label.
    await result(`${C_LICENSED}&watch=act&watchAi=apple&investigate=changed&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "changed", true);
    if (((await page.locator(".chat").textContent()) ?? "").includes(DECIDED_BY_APP)) throw new Error("the round draws the app's own decided-by label");
    await assertHome(page, { calls: 0 });
    await showModelLine();
  });
  await visit({ name: "chat-investigate-off", viewport: true }, async () => {
    // AI off: the rows run on the rules, no grey line, no notice, DECIDED_BY_APP nowhere.
    await result(`${C_LICENSED}&watch=act&watchAi=off&investigate=off&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    if ((await page.locator(".chat-notice").count()) !== 0) throw new Error("ai_off drew a notice");
    if (((await page.locator(".chat").textContent()) ?? "").includes(DECIDED_BY_APP)) throw new Error("the round draws the app's own decided-by label");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-cap", viewport: true }, async () => {
    await result(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=cap&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    await assertRoundRefusal(REFUSE_CAP);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-limit", viewport: true }, async () => {
    await result(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=limit&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    await assertRoundRefusal(REFUSE_LIMIT);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-noprovider", viewport: true }, async () => {
    await result(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=noprovider&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    await assertRoundDone(3, "same", false);
    if ((await page.locator(".chat-notice").count()) !== 0) throw new Error("no_provider drew a notice");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-watch-off", viewport: true }, async () => {
    // The watch switch off while licensed: the refusal with its one way out, and the port is never asked.
    await typedOnWriteUp(`${C_LICENSED}&coverage=off`, "look into this");
    await assertRefusal(REFUSE_WATCH_OFF, "Talos Labs settings");
    await assertNotRecorded(page, "watch_investigate");
    if ((await page.locator(ROUND).count()) !== 0) throw new Error("a round message landed with the watch off");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-free", viewport: true }, async () => {
    // Free: the watch is in the full version, so the round is refused.
    await typedOnWriteUp(`${C_FREE}&watch=look`, "look into this");
    await assertRefusal(REFUSE_FULL_VERSION, null);
    await assertNotRecorded(page, "watch_investigate");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-investigate-act", viewport: true }, async () => {
    // The chip on the act card; when the demo re-rates to act the watch card is appended live after the round, one primary in all.
    await result(`${C_LICENSED}&watch=act&watchAi=chatgpt&investigate=changed&fix_delay=0`);
    await chip(page, CHAT_LOOK_CHIP);
    const state = await assertRoundDone(3, "changed", true);
    if (state === ROUND_ACT) {
      const live = await page.locator('.chat-card[data-kind="watch"][data-live="true"]').last().boundingBox();
      const top = await round().boundingBox();
      if (live === null || top === null || live.y <= top.y) warn("chat-investigate-act: the act-rated round appended no live watch card after it");
    }
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-closer-watch", viewport: true }, async () => {
    // The chip after the act card: the closer message with its one ok row and the until time, watch_close_watch with 60, the chips after it.
    await result(`${C_LICENSED}&watch=act`);
    await chip(page, CHAT_CLOSER_CHIP);
    const closer = page.locator('.chat-app[data-label="closer"]').last();
    await closer.locator(".chat-headline").filter({ hasText: new RegExp(`^${CLOSER_HEADLINE}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    const row = closer.locator("li.guided-row.guided-row-ok .guided-row-text");
    await row.waitFor({ timeout: STEP_TIMEOUT });
    const line = ((await row.textContent()) ?? "").trim();
    if (!CLOSER_UNTIL.test(line)) throw new Error(`the closer line does not read the until time: ${line}`);
    if ((await closer.locator(".button-primary, .guided-link, button.chip").count()) !== 0) throw new Error("the closer message carries a primary, a link or a chip");
    await assertRecorded(page, "watch_close_watch", 60);
    if ((await callsOf(page, "watch_close_watch")).length !== 1) throw new Error("watch_close_watch was recorded more than once");
    if ((await chipRow(page)) !== "What's next?") throw new Error(`the chips after the closer message are ${await chipRow(page)}`);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-closer-paused", viewport: true }, async () => {
    // A paused watch: the hour is set and the line says it starts when the pause ends.
    await result(`${C_LICENSED}&watch=paused`);
    await sendText(page, "watch closer for an hour");
    await page.locator('.chat-app[data-label="closer"] li.guided-row-ok .guided-row-text').filter({ hasText: CLOSER_PAUSED }).waitFor({ timeout: STEP_TIMEOUT });
    await assertRecorded(page, "watch_close_watch", 60);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-closer-already", viewport: true }, async () => {
    // Already every 15 minutes: the chip is left out of the row after the act card and the typed form answers the already line with no call.
    await result(`${C_LICENSED}&watch=act&closeWatch=60`);
    await page.locator("button.chip").filter({ hasText: new RegExp(`^${CHAT_LOOK_CHIP}$`) }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator("button.chip").filter({ hasText: new RegExp(`^${CHAT_CLOSER_CHIP}$`) }).count()) !== 0) throw new Error("the closer chip is offered while the watch already checks every 15 minutes");
    await sendText(page, "watch closer for an hour");
    await page.locator(".chat-notice, .chat-app-body").filter({ hasText: CLOSER_ALREADY }).first().waitFor({ timeout: STEP_TIMEOUT });
    await assertNotRecorded(page, "watch_close_watch");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-writeup-saved", viewport: true }, async () => {
    // "Save as a file…" hands the card's own text to writeup_save; the demo records its length only and the card reads Saved.
    await result(`${C}&writeup_save=saved`);
    await sendText(page, "write this up");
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
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-writeup-cancelled", viewport: true }, async () => {
    await result(`${C}&writeup_save=cancelled`);
    await sendText(page, "write this up");
    await page.locator("pre.chat-writeup").waitFor({ timeout: STEP_TIMEOUT });
    const noticesBefore = await page.locator(".chat-notice").count();
    await card(page, "write_up").locator("button.guided-link.chat-writeup-save").click();
    await page.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls ?? []).some((c) => c.kind === "writeup_save"), undefined, { timeout: STEP_TIMEOUT });
    await settle(page);
    if ((await page.locator(".chat-writeup-saved").count()) !== 0) throw new Error("a cancelled save reads Saved.");
    if ((await page.locator(".chat-notice").count()) !== noticesBefore) throw new Error("a cancelled save drew a notice");
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-model-remind", viewport: true }, async () => {
    // The model names remind_rule: the reminder answer lands after the block, one call.
    await result(`${C}&chat_reply=remind`);
    await sendText(page, "Could you bring this up another time?");
    await modelReady(page);
    await page.locator(".chat-card, .chat-app").filter({ hasText: "OK. I'll bring it up tomorrow:" }).first().waitFor({ timeout: STEP_TIMEOUT });
    if (Object.keys(await reminders()).length === 0) throw new Error("the model's reminder wrote nothing");
    await assertHome(page, { calls: 1 });
  });
  await visit({ name: "chat-model-investigate-dropped", viewport: true }, async () => {
    // The model names investigate while its port is gated: the reply lands, the validator drops the intent, no card, no notice, one call.
    await result(`${C_LICENSED}&chat_reply=investigate`);
    await sendText(page, "Could you take a closer look at that area?");
    await modelReady(page);
    if ((await page.locator(".chat .chat-card").count()) !== 0) throw new Error("a card landed from a dropped investigate intent");
    if ((await page.locator(".chat-notice").count()) !== 0) throw new Error("a notice landed from a dropped investigate intent");
    await assertHome(page, { calls: 1 });
  });
  /* JOURNAL region (DESIGN-JOURNAL sections 5 and 8): the "What did you check?" answer, authored from the scope document at zero calls. */
  const SCOPE = '.chat-app[data-label="scope"]';
  const SCOPE_ROW = ["What's next?", "Check again"];
  /** The scope message holds no machine text, at most three chips, and the demo recorded no chat call and no URL. */
  const assertScope = async (options: { gaps: number; link: boolean; row: readonly string[]; primaries?: number }): Promise<void> => {
    const message = page.locator(SCOPE).last();
    await message.waitFor({ timeout: STEP_TIMEOUT });
    const text = (await message.textContent()) ?? "";
    if (/\/|TL-MAC-|sig\.|probe\./.test(text)) throw new Error(`the scope message carries machine text: ${text}`);
    if ((await message.locator("ul.chat-scope-gaps li").count()) !== options.gaps) throw new Error(`expected ${options.gaps} gap rows, found ${await message.locator("ul.chat-scope-gaps li").count()}`);
    if ((await message.locator("button.guided-link").filter({ hasText: /^Open Settings$/ }).count()) !== (options.link ? 1 : 0)) throw new Error(`the Settings link is ${options.link ? "missing" : "drawn on the empty line"}`);
    if ((await message.locator(".button-primary, .chat-card").count()) !== 0) throw new Error("the scope message draws a card or a primary");
    const chips = (await page.locator("button.chip").allTextContents()).map((c) => c.trim());
    if (chips.length > 3) throw new Error(`the chip row holds ${chips.length}`);
    if (JSON.stringify(chips) !== JSON.stringify(options.row)) throw new Error(`expected the row ${JSON.stringify(options.row)}, found ${JSON.stringify(chips)}`);
    await assertNotRecorded(page, "chat");
    await assertHome(page, { calls: 0, primaries: options.primaries ?? 1 });
  };
  await visit({ name: "chat-scope", viewport: true }, async () => {
    // Typed on the result, which routes as the chip: the headline, the check-up lines, the watch line, the fixes lines, the calls line, five gap rows, the hint and the Settings link.
    await result(`${C_LICENSED}&journal=week`);
    await sendText(page, "What did you check?");
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW });
    await page.locator(`${SCOPE} h2.chat-headline`).filter({ hasText: "Here is what I checked." }).waitFor({ timeout: STEP_TIMEOUT });
    // The week seed spans eight local dates; the demo watch published today with no real change, the count the window and the daily line read.
    for (const line of [/^I wrote this from the log on your Mac\. Your AI was not asked for it\.$/, /^Last full check: /, /I read 15 of 17 areas\./, /^I couldn't read: /, /^The menu bar watch ran 168 times in 8 days and saw 0 real changes today\.$/, /^Fixed in Talos in the last 30 days: 1\.$/, /^Fix attempts that did not hold: 2\.$/, /^What I can't see:$/, /^You can save the whole log from Settings\.$/]) {
      await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: line }).waitFor({ timeout: STEP_TIMEOUT });
    }
    // The seed's 31 calls (24 by the watch, 7 in the chat) plus the readings the demo itself asked for on landing, which the log keeps in the check-up figure: the four figures add up.
    const calls = /^Your AI was asked (\d+) times: 24 by the watch, 7 in the chat, (\d+) about the check-up\.$/.exec((await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: /^Your AI was asked/ }).textContent()) ?? "");
    if (calls === null || Number(calls[1]) !== 31 + Number(calls[2])) throw new Error(`the calls line does not add up: ${calls?.[0] ?? "missing"}`);
  });
  await visit({ name: "chat-scope-empty", viewport: true }, async () => {
    // Nothing to fix and no log: the chip is tapped from the result's row; daily_reading=1 spares the demo's own reading call, so the empty seed stays empty.
    await result(`${HARDENED}&licensed=1&journal=empty&daily_reading=1`);
    if ((await chipRow(page)) !== "What did you check? · Your week") throw new Error(`the nothing row is ${await chipRow(page)}`);
    await chip(page, "What did you check?");
    await assertScope({ gaps: 0, link: false, row: ["Check again"], primaries: 0 });
    const lines = await page.locator(`${SCOPE} .chat-scope > p`).allTextContents();
    if (JSON.stringify(lines) !== JSON.stringify(["I haven't kept a log yet. Run a check-up and I'll have one."])) throw new Error(`the empty journal reads ${JSON.stringify(lines)}`);
    if ((await page.locator(`${SCOPE} h2`).count()) !== 0) throw new Error("the empty line carries a headline");
  });
  await visit({ name: "chat-scope-typed", viewport: true }, async () => {
    // A typed coverage form, then the Settings link, which navigates and leaves the transcript intact on the way back.
    await result(`${C_LICENSED}&journal=week`);
    await sendText(page, "what can't you see?");
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW });
    await page.locator(`${SCOPE} button.guided-link`).filter({ hasText: /^Open Settings$/ }).click();
    await heading(page, "Settings");
    await page.locator("button.toolbar-back").click();
    await page.locator(SCOPE).waitFor({ timeout: STEP_TIMEOUT });
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW });
  });
  await visit({ name: "chat-scope-watch-off", viewport: true }, async () => {
    // coverage=off flips the published watch state, so the watch line reads off now and keeps the week seed's cycles.
    await result(`${C_LICENSED}&coverage=off&journal=week`);
    await sendText(page, "What did you check?");
    await assertScope({ gaps: 5, link: true, row: SCOPE_ROW });
    await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: /^The menu bar watch is off now\. It ran 168 times in 8 days and saw 0 real changes today\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(`${SCOPE} .chat-scope > p`).filter({ hasText: /^The menu bar watch ran/ }).count()) !== 0) throw new Error("the count line is drawn with the watch off");
  });
  await page.setViewportSize(SIZES[0] ?? { width: 1100, height: 760 });
}

/** The WebKit pass (qa/webkit.ts): the result home, its two masks and the first frame after Enter, read the way walkChat reads them. */
export async function walkChatWebKit(page: Page, baseUrl: string, visit: Visit): Promise<void> {
  const C = "reset=1&fixture=dev-machine&onboarded=1&delay=0&provider=chatgpt&ai=available&licensed=1";
  const result = async (query: string, options: { paced?: boolean } = {}) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${baseUrl}/?${query}${options.paced === true ? "" : "&pace=0"}`);
    await page.locator('.panel[data-view="result"]').waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: STEP_TIMEOUT });
  };
  await visit({ name: "home-result-webkit" }, async () => {
    await result(C);
    await bandTitleOf(page).filter({ hasText: RESULT_TITLE }).waitFor({ timeout: STEP_TIMEOUT });
    if ((await resultRows(page).count()) !== 8) throw new Error(`expected eight rows, found ${await resultRows(page).count()}`);
    if ((await page.locator("button.chip").count()) !== 3) throw new Error(`expected three chips on the result, found ${await page.locator("button.chip").count()}`);
    if ((await page.locator(".guided-model").count()) !== 0) throw new Error("the opening draws a model block with no brief on disk");
    // The two masks (DESIGN-HOME-V2 section 1): the log's 16 px top mask, and the panel body's once it has scrolled.
    const logMask = await page.locator(".chat").evaluate((el) => getComputedStyle(el).maskImage || (getComputedStyle(el) as unknown as { webkitMaskImage?: string }).webkitMaskImage || "none");
    if (logMask === "none" || logMask === "") throw new Error(`the log has no mask in WebKit (${logMask})`);
    // Every row fits at 760 tall, so the body is read at a shorter window where it scrolls, then the window is restored for the shot.
    await page.setViewportSize({ width: 1100, height: 600 });
    await settle(page);
    const bodyMask = await page.locator(".panel-body").evaluate((el) => {
      el.scrollTop = 40;
      el.dispatchEvent(new Event("scroll"));
      return new Promise<string>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(el.classList.contains("scrolled") ? getComputedStyle(el).maskImage || (getComputedStyle(el) as unknown as { webkitMaskImage?: string }).webkitMaskImage || "none" : "not-scrolled"))));
    });
    if (bodyMask === "not-scrolled") warn("home-result-webkit: the panel body did not scroll 40 px at 1100x760 (every row fits), so its mask was not read");
    else if (bodyMask === "none" || bodyMask === "") throw new Error(`the scrolled panel body has no mask in WebKit (${bodyMask})`);
    await page.locator(".panel-body").evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    await page.setViewportSize(SIZES[0] ?? { width: 1100, height: 760 });
    await settle(page);
    await assertHome(page, { calls: 0 });
  });
  await visit({ name: "chat-model-waiting-webkit", volatile: true }, async () => {
    // Real pace, as home-chat-thinking: at pace=0 the still-waiting line would replace the dots before the read.
    await result(`${C}&chat_first_partial=60000`, { paced: true });
    await sendText(page, "Why does the disk matter?");
    assertFirstFrame(await firstFrame(page));
    if ((await page.locator(".guided-model .chat-badge").count()) !== 0) throw new Error("a badge was drawn under the block");
    await assertHome(page, { calls: 1 });
  });
}

/* DAILY region: the daily reading on the plan screen, the Overview and "Your week" (docs/design/DESIGN-DAILY.md section 8). */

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

/** The Overview through the opening's Details, with the daily card first in the grid, then "Your week". */
async function openWeek(page: Page): Promise<void> {
  await openOverview(page);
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
  /** The home with the result landed on the hardened fixture: the eyebrow draws the word (an urgent band drops it, DESIGN-HOME-V2 section 2). */
  const plan = async (query: string) => {
    await goto(`fixture=hardened&${query}`);
    await page.locator('.panel[data-view="result"], .panel[data-view="closing"]').first().waitFor({ timeout: STEP_TIMEOUT });
    await page.locator('.chat-app[data-label="opening"]').first().waitFor({ timeout: STEP_TIMEOUT });
  };
  const EYEBROW = ".panel-head p.eyebrow";

  await visit({ name: "daily-plan-calm" }, async () => {
    await plan("");
    await assertDailyWord(page, EYEBROW, "Calm.", "Day 30 of nothing changed.");
    const calls = await demoCalls(page);
    const landings = calls.filter((c) => c.kind === "dailyRecordLanding").length;
    const scores = calls.filter((c) => c.kind === "dailyRecordScore").length;
    if (landings !== 1) throw new Error(`expected one dailyRecordLanding, found ${landings}`);
    if (scores !== 1) throw new Error(`expected one dailyRecordScore, found ${scores}`);
  });
  await visit({ name: "daily-plan-look" }, async () => {
    await plan("watch=look");
    await assertDailyWord(page, EYEBROW, "Worth a look.", "The watch flagged one thing.");
  });
  await visit({ name: "daily-plan-act" }, async () => {
    await plan("watch=act");
    if ((await page.locator(`${EYEBROW} .daily-word, ${EYEBROW} .daily-clause`).count()) !== 0) throw new Error("the daily line is drawn on an act-now day");
  });
  await visit({ name: "daily-plan-checked" }, async () => {
    await plan("daily=checked");
    await assertDailyWord(page, EYEBROW, "Checked.", "The watch didn't run.");
  });
  // Free: the watch is in the full version, so a day without it reads the free clause (DESIGN-TIERS 1.8).
  await visit({ name: "daily-plan-checked-free" }, async () => {
    await plan("daily=checked&licensed=0");
    await assertDailyWord(page, EYEBROW, "Checked.", "I read it when you opened me.");
  });
  await visit({ name: "daily-plan-none" }, async () => {
    await plan("daily=none");
    if ((await page.locator(`${EYEBROW} .daily-word, ${EYEBROW} .daily-clause`).count()) !== 0) throw new Error("the daily line is drawn with no daily row");
  });
  await visit({ name: "daily-overview-calm" }, async () => {
    await goto("");
    await openOverview(page);
    await page.locator(".expert-grid .daily-card").waitFor({ timeout: STEP_TIMEOUT });
    const first = await page.locator(".expert-grid > *").first().getAttribute("class");
    if (!(first ?? "").includes("daily-card")) throw new Error(`the grid starts with "${first}", not the daily card`);
    const second = await page.locator(".expert-grid > *").nth(1).getAttribute("class");
    if (!(second ?? "").includes("score-card")) throw new Error(`the score card is not second in the grid: "${second}"`);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.");
    if ((await page.locator(".daily-card button.link-button").filter({ hasText: "Your week" }).count()) !== 1) throw new Error("the Overview card has no Your week link");
  });
  await visit({ name: "daily-week-calm" }, async () => {
    await goto("");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.", "Day 30 of nothing changed.");
    if ((await page.locator(".guided .guided-link").count()) !== 0) throw new Error("a calm week shows a link");
  });
  // After the shot: the strip's Back returns to the Overview.
  await back(page);
  await heading(page, "Full check-up");
  await visit({ name: "daily-week-fix" }, async () => {
    await goto("daily=fix");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.");
    await page.locator(".daily-day-row").filter({ hasText: "1 thing got fixed" }).waitFor({ timeout: STEP_TIMEOUT });
  });
  /* AI presence region (DESIGN-DAILY section 4): the day's paragraph on the week screen and the Overview card, from the seeded slot. */
  await visit({ name: "daily-week-fix-reading" }, async () => {
    await goto("daily=fix&daily_reading=1&provider=chatgpt&ai=available");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.");
    await assertDailyParagraph(page, ".guided .daily-card");
    await assertWeekScreen(page);
  });
  await back(page);
  await heading(page, "Full check-up");
  await visit({ name: "daily-overview-reading" }, async () => {
    await goto("daily=fix&daily_reading=1&provider=chatgpt&ai=available");
    await openOverview(page);
    await page.locator(".expert-grid .daily-card").waitFor({ timeout: STEP_TIMEOUT });
    await assertDailyParagraph(page, ".expert-grid .daily-card");
  });
  await visit({ name: "daily-week-act" }, async () => {
    await goto("daily=act&watch=act");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Act now.");
    const cue = await page.locator(".guided .daily-card[data-daily='act']").count();
    if (cue !== 1) throw new Error("the act week has no cue bar");
    const showMe = page.locator(".guided .guided-link").filter({ hasText: "Show me" });
    if ((await showMe.count()) !== 1) throw new Error("the act week has no Show me link");
  });
  await visit({ name: "daily-week-fog" }, async () => {
    // Every landing scores the dev machine, which would clear the fog; the unreadable fixture lands unscored and keeps it.
    await goto("daily=fog&fixture=all-unavailable");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Couldn't check.", "Nothing I could read today.");
    await page.locator(".daily-card .daily-fog").filter({ hasText: /^I couldn't check \d+ areas\.$/ }).waitFor({ timeout: STEP_TIMEOUT });
    // An unscored check-up has no held line: "0 of n held" and "No check-up today." would both be false.
    if ((await page.locator(".daily-card .daily-held").count()) !== 0) throw new Error("the held line is drawn on an unscored check-up");
  });
  await visit({ name: "daily-week-first" }, async () => {
    await goto("daily=first");
    await openWeek(page);
    await assertDailyWord(page, ".daily-card .daily-word-line", "Calm.", "First check-up.");
    const bars = await page.locator(".guided .daily-card svg.daily-bars").first().locator("rect.daily-bar:not(.daily-bar-null)").count();
    if (bars !== 1) throw new Error(`the first week draws ${bars} bars, expected one`);
  });
  await visit({ name: "daily-week-none" }, async () => {
    await goto("daily=none");
    await openOverview(page);
    await page.locator(".expert-grid .score-card").waitFor({ timeout: STEP_TIMEOUT });
    if ((await page.locator(".daily-card").count()) !== 0) throw new Error("the daily card is drawn with no row");
    const first = await page.locator(".expert-grid > *").first().getAttribute("class");
    if (!(first ?? "").includes("score-card")) throw new Error(`the grid starts with "${first}", not the score card`);
  });
  await visit({ name: "daily-week-reduced-motion" }, async () => {
    await goto("", { reducedMotion: true });
    await openWeek(page);
    const moving = await page.evaluate(() => Array.from(document.querySelectorAll(".daily-bars rect")).filter((rect) => getComputedStyle(rect).animationName !== "none" || getComputedStyle(rect).transform !== "none").length);
    if (moving !== 0) throw new Error(`${moving} bar(s) still animate under reduced motion`);
  });
  /* Wide window (iteration 5): the week screen is centred with no sideways scroll. */
  await visit({ name: "daily-wide", size: WIDE, schemes: ["light"] }, async () => {
    await page.setViewportSize(WIDE);
    await goto("daily=fix");
    await openWeek(page);
    await assertWide(page, WIDE.width, "guided");
  });
  await page.setViewportSize(SIZES[0] ?? WIDE);
}

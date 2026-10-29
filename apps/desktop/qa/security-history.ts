import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { Browser, Locator, Page } from "playwright-core";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
const SIZES = [
  { width: 900, height: 600 },
  { width: 1100, height: 760 },
] as const;
const SCHEMES = ["light", "dark"] as const;
type Scheme = (typeof SCHEMES)[number];
const SOURCES = ["All activity", "Settings", "Mac watch", "Files", "Software", "Security news"] as const;
const NO_CALLS = /^(?:chat|checkup|scan|software|research|advisory|aiConnect)/i;

function browserEngine(): Promise<Browser> {
  return process.argv.includes("--webkit") ? webkit.launch({ headless: true }) : launchChrome();
}

async function open(page: Page, url: string, size: { width: number; height: number }, scheme: Scheme): Promise<void> {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await setDemoTheme(page, scheme);
  await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
  await page.getByRole("tab", { name: "History", exact: true }).waitFor();
}

async function demoCalls(page: Page): Promise<{ kind: string; [key: string]: unknown }[]> {
  return page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string; [key: string]: unknown }[] }).__talosDemoCalls ?? []);
}

async function assertNoSecurityCalls(page: Page, before: number, label: string): Promise<void> {
  const calls = await demoCalls(page);
  const additions = calls.slice(before).filter(call => NO_CALLS.test(call.kind));
  assert.deepEqual(additions, [], `${label} started scans or AI/provider work: ${JSON.stringify(additions)}`);
}

async function eventCount(list: Locator): Promise<number> {
  return list.locator(".history-event").count();
}

async function backToHistory(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await page.getByRole("tab", { name: "History", exact: true }).click();
  await page.getByRole("heading", { name: "Security history", exact: true }).waitFor();
}

async function visitCurrent(page: Page, source: (typeof SOURCES)[number], heading: RegExp | string | null, screenshots: string[], out: string, label: string): Promise<void> {
  await page.getByRole("combobox", { name: "History source", exact: true }).selectOption({ label: source });
  const action = source === "Settings" ? "settings results" : source.toLowerCase();
  await page.getByRole("button", { name: `View current ${action}`, exact: true }).first().click();
  if (heading !== null) await page.getByRole("heading", { name: heading }).waitFor();
  else await page.getByRole("button", { name: "Manage threat watch", exact: true }).waitFor();
  const path = `security-history-current-${label}.png`;
  await page.screenshot({ path: join(out, path), animations: "disabled" });
  screenshots.push(path);
  await checkLayout(page, `current ${label}`);
  await backToHistory(page);
  await page.locator("ol.security-history-list").waitFor();
}

async function checkLayout(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => {
    const selectors = ["document", ".shell", ".workspace-panel", ".workspace-body", ".security-history-list"];
    return selectors.flatMap(selector => {
      const node = selector === "document" ? document.documentElement : document.querySelector<HTMLElement>(selector);
      if (!node) return [];
      const client = selector === "document" ? innerWidth : node.clientWidth;
      const scroll = selector === "document" ? node.scrollWidth : node.scrollWidth;
      return scroll > client + 1 ? [{ selector, client, scroll }] : [];
    });
  });
  assert.deepEqual(overflow, [], `${label} has horizontal overflow`);
  await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(context: Document): Promise<{ violations: { id: string; impact?: string | null; help: string }[] }> } }).axe;
    return (await axe.run(document)).violations.filter(item => item.impact === "serious" || item.impact === "critical");
  });
  assert.deepEqual(violations, [], `${label} has serious or critical axe violations`);
}

async function runCase(page: Page, baseUrl: string, size: typeof SIZES[number], scheme: Scheme, screenshots: string[], out: string): Promise<void> {
  const prefix = `${scheme}-${size.width}x${size.height}`;
  const url = `${baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=chatgpt&ai=available&technical=high&watch=paused&journal=history`;
  await open(page, url, size, scheme);
  // Let the guided home finish its own opening checkup before measuring history-specific calls.
  await page.waitForTimeout(750);
  const homeCalls = (await demoCalls(page)).length;

  const tabs = page.getByRole("tab");
  assert.deepEqual((await tabs.allTextContents()).map(text => text.trim()), ["Review", "Watch", "History", "AI"], `${prefix} workspace tab order`);
  const watch = page.getByRole("tab", { name: "Watch", exact: true });
  await watch.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab" && document.activeElement.textContent?.trim() === "History");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Security history", exact: true }).waitFor();

  const historyCallsAtOpen = homeCalls;
  const list = page.locator("ol.security-history-list");
  await list.waitFor();
  assert(await eventCount(list) >= 8, `${prefix} expected settings, watch and security activity examples`);
  assert(await list.locator("details").count() > 0, `${prefix} expected evidence disclosures`);
  const initialCount = await eventCount(list);
  const details = list.locator("details").first();
  await details.locator("summary").click();
  await page.waitForFunction(node => (node as HTMLDetailsElement).open, await details.elementHandle());
  await assertNoSecurityCalls(page, historyCallsAtOpen, `${prefix} history entry`);
  const historyShot = `security-history-${prefix}.png`;
  await page.screenshot({ path: join(out, historyShot), animations: "disabled" });
  screenshots.push(historyShot);
  await checkLayout(page, `history ${prefix}`);

  const source = page.getByRole("combobox", { name: "History source", exact: true });
  assert.deepEqual(await source.locator("option").allTextContents(), [...SOURCES], `${prefix} source choices`);
  await source.selectOption({ label: "Files" });
  const filteredCount = await eventCount(list);
  assert(filteredCount > 0 && filteredCount < initialCount, `${prefix} Files filter did not narrow history (${filteredCount}/${initialCount})`);
  await page.getByRole("button", { name: "Refresh history", exact: true }).click();
  await page.getByRole("button", { name: "Refresh history", exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => !(document.querySelector(".history-refresh") as HTMLButtonElement | null)?.disabled);
  assert.equal(await source.inputValue(), "files", `${prefix} refresh reset the source filter`);
  assert.equal(await eventCount(list), filteredCount, `${prefix} refresh changed filtered rows`);
  await assertNoSecurityCalls(page, historyCallsAtOpen, `${prefix} history refresh`);
  const filteredShot = `security-history-files-${prefix}.png`;
  await page.screenshot({ path: join(out, filteredShot), animations: "disabled" });
  screenshots.push(filteredShot);
  await checkLayout(page, `history Files filter ${prefix}`);

  const when = page.getByRole("combobox", { name: "History time window", exact: true });
  await when.selectOption("week");
  assert(await eventCount(list) > 0, `${prefix} past-week filter hid all seeded recent events`);
  await page.getByRole("searchbox", { name: "Search security history", exact: true }).fill("test file");
  assert.equal(await list.getByRole("heading", { name: "Test file detected", exact: true }).count(), 1, `${prefix} text search did not locate the file detection`);
  assert.equal(await list.locator(".history-event").count(), 1, `${prefix} composed source/time/text filters returned unrelated events`);
  await page.getByRole("searchbox", { name: "Search security history", exact: true }).press("Escape");
  assert.equal(await page.getByRole("searchbox", { name: "Search security history", exact: true }).inputValue(), "", `${prefix} Escape did not clear the search`);
  assert.equal(await when.inputValue(), "week", `${prefix} clearing search reset the time window`);
  const searchShot = `security-history-search-${prefix}.png`;
  await page.screenshot({ path: join(out, searchShot), animations: "disabled" });
  screenshots.push(searchShot);
  await checkLayout(page, `history search ${prefix}`);

  const related = page.getByRole("button", { name: "Related activity", exact: true }).first();
  await related.waitFor();
  await related.click();
  assert.equal(await source.inputValue(), "files", `${prefix} related activity changed the source filter`);
  assert.equal(await eventCount(list), 3, `${prefix} related file activity should show the detection, process response and move`);
  const relatedShot = `security-history-related-${prefix}.png`;
  await page.screenshot({ path: join(out, relatedShot), animations: "disabled" });
  screenshots.push(relatedShot);
  await checkLayout(page, `related file history ${prefix}`);

  const filesAction = page.getByRole("button", { name: /^View current / }).first();
  await filesAction.waitFor();
  const currentCallsAtClick = (await demoCalls(page)).length;
  await filesAction.click();
  await page.getByRole("heading", { name: "Check files", exact: true }).waitFor();
  await assertNoSecurityCalls(page, currentCallsAtClick, `${prefix} View current destination`);
  const destinationShot = `security-history-destination-${prefix}.png`;
  await page.screenshot({ path: join(out, destinationShot), animations: "disabled" });
  screenshots.push(destinationShot);
  await checkLayout(page, `history destination ${prefix}`);
  await backToHistory(page);
  await page.locator("ol.security-history-list").waitFor();

  await visitCurrent(page, "Settings", /^(?:Suggested order|Run a check-up to see all checks\.)$/, screenshots, out, `settings-${prefix}`);
  await visitCurrent(page, "Mac watch", "Mac watch", screenshots, out, `watch-${prefix}`);
  await visitCurrent(page, "Software", "Software security", screenshots, out, `software-${prefix}`);
  await visitCurrent(page, "Security news", null, screenshots, out, `research-${prefix}`);

  await page.getByRole("button", { name: "Manage activity log in Settings", exact: true }).click();
  const activityLog = page.locator("details.settings-disclosure").filter({ has: page.getByText("Activity log", { exact: true }) });
  await activityLog.locator("summary").click();
  await activityLog.getByRole("button", { name: "Clear the log", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "Cleared." }).waitFor();
  await backToHistory(page);
  await page.getByText("No security history yet.", { exact: true }).waitFor();
  assert.equal(await page.locator("ol.security-history-list").count(), 0, `${prefix} cleared history still renders saved events`);
  const emptyShot = `security-history-cleared-${prefix}.png`;
  await page.screenshot({ path: join(out, emptyShot), animations: "disabled" });
  screenshots.push(emptyShot);
  await checkLayout(page, `cleared history ${prefix}`);
}

async function main(): Promise<void> {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1611 : 1610, out: webkitRun ? "/tmp/talos-security-history-webkit" : "/tmp/talos-security-history-chromium" });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  let browser: Browser | null = null;
  const screenshots: string[] = [];
  const errors: string[] = [];
  try {
    browser = await browserEngine();
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on("pageerror", error => errors.push(error.message));
    for (const scheme of SCHEMES) {
      for (const size of SIZES) {
        await runCase(page, server.baseUrl, size, scheme, screenshots, args.out);
        console.error(`[security-history] checked ${scheme} ${size.width}x${size.height}`);
      }
    }
    await context.close();
  } finally {
    await browser?.close();
    await server.stop();
  }
  await writeFile(join(args.out, "results.json"), `${JSON.stringify({ engine: webkitRun ? "webkit" : "chromium", screenshots, errors }, null, 2)}\n`);
  assert.deepEqual(errors, [], "browser runtime errors");
  console.log(`${screenshots.length} screenshots passed on ${webkitRun ? "WebKit" : "Chromium"}.`);
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });

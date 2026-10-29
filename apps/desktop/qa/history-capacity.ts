import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
const NO_WORK = /^(?:chat|checkup|scan|software|research|advisory|aiConnect|watch_action|file_|journal_(?:append|clear)|openSettingsPane)/i;
const SIZES = [{ width: 900, height: 600 }, { width: 1100, height: 760 }, { width: 1512, height: 900 }] as const;
type Scheme = "light" | "dark";

async function calls(page: Page): Promise<{ readonly kind: string; readonly [key: string]: unknown }[]> {
  return page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string; [key: string]: unknown }[] }).__talosDemoCalls ?? []);
}

async function check(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => {
    const nodes = [document.documentElement, ...Array.from(document.querySelectorAll<HTMLElement>(".shell, .workspace-panel, .workspace-body, .security-history-list"))];
    return nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => ({ selector: node.tagName + (node.className ? `.${String(node.className).replaceAll(" ", ".")}` : ""), client: node.clientWidth, scroll: node.scrollWidth }));
  });
  assert.deepEqual(overflow, [], `${label}: horizontal overflow`);
  await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(context: Document): Promise<{ violations: { id: string; impact?: string | null; help: string }[] }> } }).axe;
    return (await axe.run(document)).violations.filter(item => item.impact === "serious" || item.impact === "critical");
  });
  if (violations.length > 0) {
    const diagnostic = await page.evaluate(() => {
      const node = document.querySelector(".chat-memory-events h3") ?? document.querySelector(".pane-chat");
      const chain: object[] = [];
      let current: Element | null = node;
      while (current !== null) {
        const style = getComputedStyle(current);
        chain.push({
          element: `${current.tagName.toLowerCase()}${current.id ? `#${current.id}` : ""}${typeof current.className === "string" && current.className ? `.${current.className.trim().replace(/\s+/g, ".")}` : ""}`,
          color: style.color,
          background: style.backgroundColor,
          foregroundToken: style.getPropertyValue("--fg").trim(),
          inline: current.getAttribute("style"),
        });
        current = current.parentElement;
      }
      const matchingColorRules: string[] = [];
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules)) {
            if (!(rule instanceof CSSStyleRule)) continue;
            let matches = false;
            try { matches = !!node?.matches(rule.selectorText); } catch { /* Ignore unsupported selectors. */ }
            if (matches && (rule.style.color || rule.style.getPropertyValue("--fg"))) matchingColorRules.push(`${rule.selectorText} { color: ${rule.style.color || "(inherit)"}; --fg: ${rule.style.getPropertyValue("--fg") || "(unset)"} }`);
          }
        } catch { /* Ignore stylesheets that do not expose rules. */ }
      }
      return { theme: document.documentElement.getAttribute("data-theme"), rootForeground: getComputedStyle(document.documentElement).getPropertyValue("--fg").trim(), chain, matchingColorRules };
    });
    assert.deepEqual(violations, [], `${label}: serious or critical axe findings; ${JSON.stringify(diagnostic)}`);
  }
}

async function start(page: Page, baseUrl: string, scheme: Scheme, size: typeof SIZES[number]): Promise<void> {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.goto(`${baseUrl}/?reset=1&onboarded=1&licensed=1&provider=apple&ai=model_not_ready&fixture=dev-machine&journal=capacity&today=2026-10-29&delay=0&pace=0`, { waitUntil: "domcontentloaded" });
  await setDemoTheme(page, scheme);
  await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
  await page.locator(".guide-overview").getByText(/settings to review$/).waitFor();
  await page.waitForFunction(() => {
    const task = document.querySelector<HTMLButtonElement>(".quick-tasks-trigger");
    return task !== null && !task.disabled;
  });
}

async function runCase(page: Page, baseUrl: string, scheme: Scheme, size: typeof SIZES[number], out: string, engine: string): Promise<object> {
  const label = `${scheme}-${size.width}x${size.height}`;
  const time = { seedLoadMs: 0, recallMs: 0, citationMs: 0, filterMs: 0, relatedPageMs: 0, fullHistoryMs: 0 };
  await start(page, baseUrl, scheme, size);
  const before = await calls(page);
  const message = page.getByRole("textbox", { name: "Message" });
  const recallStart = performance.now();
  await message.fill(`search history for test file`);
  await message.press("Enter");
  const memory = page.locator('.chat-app[data-label="memory"]').last();
  await memory.getByRole("heading", { name: "Your saved security activity", exact: true }).waitFor();
  time.recallMs = performance.now() - recallStart;
  assert.equal(await memory.locator(".chat-memory-events li").count(), 6, `${label}: expected six bounded recall citations`);
  assert.match(await memory.innerText(), /56 matching saved events/i, `${label}: the typed fixture query should find all 56 related events`);
  await memory.getByText("Read on this Mac. No scan, action or AI request was started.", { exact: true }).waitFor();
  await check(page, `${label}: 2,000-row recall`);
  await page.screenshot({ path: join(out, `history-capacity-recall-${label}.png`), fullPage: true });

  const citedTitle = await memory.locator(".chat-memory-events h3").nth(5).innerText();
  const citationStart = performance.now();
  await memory.getByRole("button", { name: "View saved evidence 6", exact: true }).click();
  await page.getByRole("heading", { name: "Security history", exact: true }).waitFor();
  await page.waitForFunction(title => document.activeElement?.matches(".history-event") === true && document.activeElement.querySelector("h4")?.textContent === title, citedTitle);
  time.citationMs = performance.now() - citationStart;
  const list = page.getByRole("list", { name: "Saved security events", exact: true });
  assert.equal(await list.locator(".history-event").count(), 50, `${label}: citation view must render only one 50-row page`);
  const citationRange = await page.locator(".security-history p[aria-live='polite']").innerText();
  assert.match(citationRange, /Showing 1–50 of 56 matching events/, `${label}: citation should page the full text match set`);
  await check(page, `${label}: citation page`);
  await page.screenshot({ path: join(out, `history-capacity-citation-${label}.png`), fullPage: true });

  const source = page.getByRole("combobox", { name: "History source", exact: true });
  const filterStart = performance.now();
  await source.selectOption("files");
  assert.equal(await list.locator(".history-event").count(), 50, `${label}: Files filter lost typed matches`);
  await source.selectOption("software");
  await page.getByText("No saved activity matches these filters.").waitFor();
  assert.equal(await list.count(), 0, `${label}: source filter should hide file-only evidence`);
  await source.selectOption("files");
  await list.waitFor();
  assert.equal(await list.locator(".history-event").count(), 50, `${label}: restoring Files should show its bounded page`);
  time.filterMs = performance.now() - filterStart;

  await page.getByRole("button", { name: "Related activity", exact: true }).first().click();
  const relatedStart = performance.now();
  await page.getByRole("button", { name: "Clear related filter", exact: true }).waitFor();
  assert.match(await page.locator(".security-history").innerText(), /56 matching events/, `${label}: related filter should count across all pages`);
  assert.equal(await list.locator(".history-event").count(), 50, `${label}: related filter page must be bounded`);
  await page.getByRole("button", { name: "Show more activity", exact: true }).click();
  assert.equal(await list.locator(".history-event").count(), 56, `${label}: next page should append the six remaining events`);
  time.relatedPageMs = performance.now() - relatedStart;
  await check(page, `${label}: related events across two pages`);

  await page.getByRole("button", { name: "Clear related filter", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search security history", exact: true }).press("Escape");
  await source.selectOption("all");
  const fullStart = performance.now();
  await list.locator(".history-event").first().waitFor();
  assert.equal(await list.locator(".history-event").count(), 50, `${label}: full history should start with one bounded page`);
  const fullRange = await page.locator(".security-history p[aria-live='polite']").innerText();
  const total = Number(fullRange.match(/of ([\d,]+) matching events/)?.[1]?.replaceAll(",", ""));
  assert(total >= 1_900 && total <= 2_000, `${label}: unexpected retained projection count: ${fullRange}`);
  time.fullHistoryMs = performance.now() - fullStart;
  await page.getByRole("button", { name: "Show more activity", exact: true }).click();
  assert.equal(await list.locator(".history-event").count(), 100, `${label}: explicit paging should add one 50-row page`);
  await check(page, `${label}: full-history bounded page`);
  await page.screenshot({ path: join(out, `history-capacity-first-two-pages-${label}.png`), fullPage: true });

  const added = (await calls(page)).slice(before.length).filter(call => NO_WORK.test(call.kind));
  assert.deepEqual(added, [], `${label}: reading and navigating History started work: ${JSON.stringify(added)}`);
  assert.equal(await page.locator(".history-event").count(), 100, `${label}: explicit two-page rendering count changed`);
  return { engine, label, timingsMs: Object.fromEntries(Object.entries(time).map(([key, value]) => [key, Math.round(value * 10) / 10])), retainedEvents: total, initialDomRows: 50, afterOneShowMoreDomRows: 100, relatedMatches: 56, workCalls: added };
}

async function main(): Promise<void> {
  const webkitRun = process.argv.includes("--webkit");
  const engine = webkitRun ? "webkit" : "chromium";
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1649 : 1648, out: `/tmp/talos-history-capacity-${engine}` });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(20_000);
  const errors: string[] = [];
  const external: string[] = [];
  const origin = new URL(server.baseUrl).origin;
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    try {
      const url = new URL(request.url());
      if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== origin) external.push(url.href);
    } catch { /* Ignore browser-internal URLs. */ }
  });
  const results: object[] = [];
  const startedAt = new Date().toISOString();
  try {
    for (const scheme of ["light", "dark"] as const) {
      for (const size of SIZES) {
        results.push(await runCase(page, server.baseUrl, scheme, size, args.out, engine));
        console.log(`[history-capacity] ${engine} ${scheme} ${size.width}x${size.height} passed`);
      }
    }
    assert.deepEqual(errors, [], "browser runtime errors");
    assert.deepEqual(external, [], "external requests");
    const result = { engine, startedAt, endedAt: new Date().toISOString(), results, runtimeErrors: errors, externalRequests: external };
    await writeFile(join(args.out, "results.json"), `${JSON.stringify(result, null, 2)}\n`);
    console.log(`History capacity passed. Fixture timings and screenshots are in ${args.out}`);
  } catch (error) {
    await page.screenshot({ path: join(args.out, "failure.png"), fullPage: true }).catch(() => undefined);
    await writeFile(join(args.out, "failure.json"), `${JSON.stringify({ engine, startedAt, failedAt: new Date().toISOString(), results, error: String(error), runtimeErrors: errors, externalRequests: external }, null, 2)}\n`);
    throw error;
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });

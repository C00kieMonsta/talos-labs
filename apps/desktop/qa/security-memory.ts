import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
// Pin fixture dates at local noon. The soak duration still uses the real monotonic clock.
const BASE = "reset=1&onboarded=1&licensed=1&provider=apple&ai=model_not_ready&fixture=dev-machine&journal=history&today=2026-10-28&delay=0&pace=0";

async function check(page: Page, context: string) {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null }[] }> } }).axe;
    return (await axe.run()).violations.filter(item => item.impact === "serious" || item.impact === "critical").map(item => item.id);
  });
  assert.deepEqual(violations, [], `${context}: serious axe findings`);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${context}: horizontal overflow`);
}

async function cycle(page: Page, baseUrl: string, out: string, label: string, scheme: "light" | "dark") {
  await page.goto(`${baseUrl}/?${BASE}`);
  await setDemoTheme(page, scheme);
  await page.locator(".guide-overview").getByText(/^\d+ settings to review$/).waitFor();
  const before = await page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls?.length ?? 0);
  await page.getByRole("button", { name: "What changed today?", exact: true }).click();
  const memory = page.locator('.chat-app[data-label="memory"]').last();
  await memory.getByRole("heading", { name: "Your saved security activity", exact: true }).waitFor();
  assert(await memory.locator(".chat-memory-events li").count() > 0, "local recall must have dated fixture evidence");
  assert(await memory.locator("time").count() > 0, "local recall must show evidence dates");
  await memory.getByText("Read on this Mac. No scan, action or AI request was started.", { exact: true }).waitFor();
  const citedTitle = await memory.locator(".chat-memory-events h3").first().innerText();
  await check(page, `${label}: recall`);
  await page.screenshot({ path: join(out, `recall-${label}.png`), fullPage: true });

  await memory.getByRole("button", { name: "View saved evidence 1", exact: true }).click();
  await page.getByRole("heading", { name: "Security history", exact: true }).waitFor();
  await page.waitForFunction(title => document.activeElement?.matches(".history-event") === true && document.activeElement.querySelector("h4")?.textContent === title, citedTitle);
  const secondTitle = await memory.locator(".chat-memory-events h3").nth(1).innerText();
  await memory.getByRole("button", { name: "View saved evidence 2", exact: true }).click();
  await page.waitForFunction(title => document.activeElement?.matches(".history-event") === true && document.activeElement.querySelector("h4")?.textContent === title, secondTitle);
  const search = page.getByRole("searchbox", { name: "Search security history", exact: true });
  await search.fill("no-matching-saved-event");
  await memory.getByRole("button", { name: "View saved evidence 2", exact: true }).click();
  await page.waitForFunction(title => document.activeElement?.matches(".history-event") === true && document.activeElement.querySelector("h4")?.textContent === title, secondTitle);
  assert.equal(await search.inputValue(), "", "repeating a citation must restore its saved filters");
  await search.fill("file");
  await page.getByRole("combobox", { name: "History source", exact: true }).selectOption("files");
  await page.getByRole("list", { name: "Saved security events", exact: true }).waitFor();
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  await check(page, `${label}: citation and search`);
  await page.screenshot({ path: join(out, `citation-${label}.png`), fullPage: true });

  await page.getByRole("button", { name: "Manage activity log in Settings", exact: true }).click();
  const log = page.locator("details.settings-disclosure").filter({ has: page.getByText("Activity log", { exact: true }) });
  await log.locator("summary").click();
  await log.getByRole("button", { name: "Clear the log", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "Cleared." }).waitFor();
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  assert.equal(await page.locator('.chat-app[data-label="memory"]').count(), 0, "clearing must retire recalled evidence");
  await page.getByRole("tab", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "What changed today?", exact: true }).click();
  const empty = page.locator('.chat-app[data-label="memory"]').last();
  await empty.getByText(/No retained security events match this search/).waitFor();
  await empty.getByText(/does not establish that nothing happened/).waitFor();
  const after = await page.evaluate(start => ((window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls ?? []).slice(start).map(item => item.kind), before);
  assert.deepEqual(after.filter(kind => /scan|chat|ai|model|watch_action/i.test(kind)), [], "recall, navigation and clearing must start no scan, model or response action");
  await check(page, `${label}: cleared recall`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2), { port: 1640, out: "/tmp/talos-security-memory" });
  const webkitRun = process.argv.includes("--webkit");
  const soakMinutes = Number(process.argv.find(arg => arg.startsWith("--soak-minutes="))?.split("=")[1] ?? "0");
  assert(Number.isFinite(soakMinutes) && soakMinutes >= 0 && soakMinutes <= 120, "soak must be 0..120 real minutes");
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser = webkitRun ? await webkit.launch() : await launchChrome();
  const errors: string[] = [];
  const external: string[] = [];
  const started = new Date().toISOString();
  const startedMs = performance.now();
  const layouts = [{ width: 900, height: 600 }, { width: 1100, height: 760 }, { width: 1512, height: 900 }];
  let cycles = 0;
  let page: Page | null = null;
  try {
    page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(15_000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      const url = new URL(request.url());
      if (/^https?:$/.test(url.protocol) && url.origin !== new URL(server.baseUrl).origin) external.push(url.href);
    });
    do {
      const layout = layouts[cycles % layouts.length]!;
      const scheme = Math.floor(cycles / layouts.length) % 2 === 0 ? "light" : "dark";
      await page.setViewportSize(layout);
      await page.emulateMedia({ colorScheme: scheme });
      await cycle(page, server.baseUrl, args.out, `${cycles}-${scheme}-${layout.width}`, scheme);
      cycles += 1;
      assert.deepEqual(errors, [], "browser runtime errors");
      assert.deepEqual(external, [], "local recall must not make external requests");
      const progress = { started, cycles, elapsedSeconds: (performance.now() - startedMs) / 1000, errors, external };
      await writeFile(join(args.out, "progress.json"), JSON.stringify(progress, null, 2) + "\n");
      console.error(`Security memory: ${cycles} cycles passed in ${Math.round(progress.elapsedSeconds)} real seconds.`);
      if (cycles >= 6 && performance.now() - startedMs < soakMinutes * 60_000) await page.waitForTimeout(30_000);
    } while (cycles < 6 || performance.now() - startedMs < soakMinutes * 60_000);
    await writeFile(join(args.out, "results.json"), JSON.stringify({ started, ended: new Date().toISOString(), engine: webkitRun ? "webkit" : "chromium", cycles, elapsedSeconds: (performance.now() - startedMs) / 1000, errors, external }, null, 2) + "\n");
  } catch (error) {
    await page?.screenshot({ path: join(args.out, "failure.png"), fullPage: true }).catch(() => undefined);
    await writeFile(join(args.out, "failure.json"), JSON.stringify({ started, failed: new Date().toISOString(), cycles, elapsedSeconds: (performance.now() - startedMs) / 1000, error: String(error), errors, external }, null, 2) + "\n");
    throw error;
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });

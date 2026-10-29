import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit, type CDPSession, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
const BASE = "reset=1&onboarded=1&licensed=1&provider=apple&ai=model_not_ready&fixture=dev-machine&journal=history&today=2026-10-28&delay=0&pace=0";

async function task(page: Page, search: string, title: string) {
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "What would you like to do?", exact: true });
  await dialog.getByRole("searchbox", { name: "Search tasks", exact: true }).fill(search);
  await dialog.getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await dialog.waitFor({ state: "detached" });
}

async function cycle(page: Page, index: number) {
  const question = `search security history for session${index}`;
  const composer = page.locator("textarea.chat-field");
  await composer.fill(question);
  await composer.press("Enter");
  const exchange = page.locator(".chat-exchange").filter({ has: page.getByText(question, { exact: true }) });
  await exchange.locator(".chat-memory").waitFor();
  await exchange.getByText(/No retained security events match/).waitFor();
  assert.equal(await page.locator('.chat-app[data-label="memory"]').count(), Math.min(3, index + 1), "completed recall stays bounded across one mounted session");
  assert.equal(await page.locator(".chat-person").count(), Math.min(3, index + 1), "expired recall question echoes leave with their answers");

  await task(page, "email", "Check an email");
  await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Recent inbox messages", exact: true }).count(), 0, "opening email review does not read message bodies");
  await page.getByRole("button", { name: "Choose a recent message", exact: true }).click();
  await page.getByRole("region", { name: "Recent inbox messages", exact: true }).waitFor();
  const firstMessage = page.getByRole("button", { name: /Your account will be suspended today/ });
  await firstMessage.click();
  const result = page.getByRole("region", { name: "Selected message review", exact: true });
  await result.getByText("Indicators to check", { exact: true }).waitFor();
  assert.equal(await result.getByRole("link").count(), 0);
  const aiReview = page.locator(".email-ai-review");
  assert.equal(await aiReview.count(), 1, "AI review is a separate selected action");
  await aiReview.getByText(/AI review runs on this Mac/).waitFor();
  assert.equal(await aiReview.getByRole("checkbox").count(), 0, "on-device email review does not request cloud-sharing consent");
  assert.equal(await page.evaluate(() => JSON.stringify({ local: localStorage, session: sessionStorage }).includes("Verify your password at http://192.0.2.44/login")), false, "mail body must not enter browser storage");
  await page.getByRole("button", { name: "Clear results", exact: true }).click();
  assert.equal(await page.getByRole("region", { name: "Recent inbox messages", exact: true }).count(), 0, "clear removes message metadata from view");
  assert.equal(await page.getByRole("region", { name: "Selected message review", exact: true }).count(), 0, "clear removes selected body and assessment");

  await task(page, "history", "Search security history");
  const search = page.getByRole("searchbox", { name: "Search security history", exact: true });
  await search.fill("file");
  await page.getByRole("combobox", { name: "History time window", exact: true }).selectOption("all");
  await page.getByRole("combobox", { name: "History source", exact: true }).selectOption("files");
  await page.getByRole("list", { name: "Saved security events", exact: true }).waitFor();
  assert(await page.locator(".history-event").count() <= 50, "default History render must stay bounded");
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  assert.equal(await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).count(), 0);
  const nodes = await page.locator("*").count();
  assert(nodes < 2000, `one session grew to ${nodes} DOM elements`);
  return nodes;
}

async function accessibility(page: Page) {
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null }[] }> } }).axe;
    return (await axe.run()).violations.filter(item => item.impact === "serious" || item.impact === "critical").map(item => item.id);
  });
  assert.deepEqual(violations, [], "serious or critical accessibility findings");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "horizontal overflow");
}

async function heap(cdp: CDPSession | null): Promise<number | null> {
  if (cdp === null) return null;
  await cdp.send("HeapProfiler.collectGarbage");
  const response = await cdp.send("Performance.getMetrics");
  return (response.metrics as { name: string; value: number }[]).find(metric => metric.name === "JSHeapUsedSize")?.value ?? null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2), { port: 1644, out: "/tmp/talos-assistant-session" });
  const useWebkit = process.argv.includes("--webkit");
  const minutes = Number(process.argv.find(arg => arg.startsWith("--soak-minutes="))?.split("=")[1] ?? "0");
  assert(Number.isFinite(minutes) && minutes >= 0 && minutes <= 120);
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser = useWebkit ? await webkit.launch() : await launchChrome();
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== new URL(server.baseUrl).origin) external.push(url.href);
  });
  const started = new Date().toISOString();
  const startMs = performance.now();
  const measurements: { cycle: number; nodes: number; heapBytes: number | null }[] = [];
  let completed = 0;
  try {
    await page.goto(`${server.baseUrl}/?${BASE}`);
    await page.locator(".guide-overview").getByText(/^\d+ settings to review$/).waitFor();
    await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
    await page.evaluate(() => { (window as unknown as { __talosDemoCalls: unknown[] }).__talosDemoCalls = []; });
    const cdp = useWebkit ? null : await context.newCDPSession(page);
    await cdp?.send("Performance.enable");
    do {
      const width = [900, 1100, 1512][completed % 3]!;
      const scheme = Math.floor(completed / 3) % 2 === 0 ? "light" : "dark";
      await page.setViewportSize({ width, height: width === 900 ? 600 : 900 });
      await page.emulateMedia({ colorScheme: scheme });
      const nodes = await cycle(page, completed);
      if (completed < 6 || completed % 10 === 0) {
        await accessibility(page);
        measurements.push({ cycle: completed + 1, nodes, heapBytes: await heap(cdp) });
        await page.screenshot({ path: join(args.out, `session-${completed + 1}-${scheme}-${width}.png`), fullPage: true });
      }
      const calls = await page.evaluate(() => {
        const state = window as unknown as { __talosDemoCalls: { kind: string }[] };
        const kinds = state.__talosDemoCalls.map(item => item.kind);
        state.__talosDemoCalls = [];
        return kinds;
      });
      assert.deepEqual(calls.filter(kind => ["gmailScanRecent", "chat", "checkup", "securityBriefing", "emailReview", "aiConnectStart", "aiConnectCancel", "aiDisconnect", "aiCancel", "model"].includes(kind) || kind.startsWith("watch_action")), [], "navigation, recall, and local email review must not start a scan or model task");
      assert.equal(calls.filter(kind => kind === "gmailListRecent").length, 1, "recent message headers are fetched only after the explicit list action");
      assert.equal(calls.filter(kind => kind === "gmailReadMessage").length, 1, "a message body is fetched only after the explicit selection");
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      completed += 1;
      await writeFile(join(args.out, "progress.json"), JSON.stringify({ started, completed, elapsedSeconds: (performance.now() - startMs) / 1000, measurements, errors, external }, null, 2) + "\n");
      console.error(`Assistant session: ${completed} cycles passed without reloading in ${Math.round((performance.now() - startMs) / 1000)} real seconds.`);
      if (completed >= 6 && performance.now() - startMs < minutes * 60_000) await page.waitForTimeout(30_000);
    } while (completed < 6 || performance.now() - startMs < minutes * 60_000);

    await task(page, "preferences", "Open settings");
    const log = page.locator("details.settings-disclosure").filter({ has: page.getByText("Activity log", { exact: true }) });
    await log.locator("summary").click();
    await log.getByRole("button", { name: "Clear the log", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "Cleared." }).waitFor();
    await task(page, "history", "Search security history");
    await page.getByText("No security history yet.", { exact: true }).waitFor();
    assert.equal(await page.locator('.chat-app[data-label="memory"]').count(), 0);
    assert.equal(await page.locator(".chat-person").count(), 0);
    await task(page, "email", "Check an email");
    await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
    await page.getByRole("button", { name: "Choose a recent message", exact: true }).click();
    const postClearEmail = page.getByRole("region", { name: "Recent inbox messages", exact: true });
    await postClearEmail.waitFor();
    await page.getByRole("button", { name: /Your account will be suspended today/ }).click();
    await page.getByRole("region", { name: "Selected message review", exact: true }).getByText("Indicators to check", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Clear results", exact: true }).click();
    assert.equal(await page.getByRole("region", { name: "Selected message review", exact: true }).count(), 0, "email review state can be cleared after history reset");
    const postClearHeapBytes = await heap(cdp);
    const postClearNodes = await page.locator("*").count();
    const retainedDemoCalls = await page.evaluate(() => ((window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls ?? []).map(call => call.kind));
    assert.deepEqual(retainedDemoCalls.filter(kind => ["gmailScanRecent", "emailReview", "chat", "checkup", "securityBriefing"].includes(kind)), [], "post-clear telemetry retains no scan or model work");
    await writeFile(join(args.out, "results.json"), JSON.stringify({ started, ended: new Date().toISOString(), engine: useWebkit ? "webkit" : "chromium", completed, elapsedSeconds: (performance.now() - startMs) / 1000, measurements, errors, external, finalClear: true, postClearHeapBytes, postClearNodes, retainedDemoCallCount: retainedDemoCalls.length, retainedDemoCallKinds: retainedDemoCalls }, null, 2) + "\n");
  } catch (error) {
    await page.screenshot({ path: join(args.out, "failure.png"), fullPage: true }).catch(() => undefined);
    await writeFile(join(args.out, "failure.json"), JSON.stringify({ started, completed, error: String(error), errors, external }, null, 2) + "\n");
    throw error;
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });

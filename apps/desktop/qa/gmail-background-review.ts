import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
interface Result { readonly engine: string; readonly phase: string; readonly axe: readonly unknown[]; readonly externalRequests: readonly string[]; }
const MODEL_CALLS = ["chat", "checkup", "securityBriefing", "emailReview", "aiConnectStart", "aiCancel"] as const;
const PRIVACY_SAFE_CALLS = new Set(["securityBriefing", "emailReview", "gmailListRecent", "gmailReadMessage", "gmailScanRecent", "gmailCancelReview"]);

async function demoCalls(page: Page): Promise<{ kind: string }[]> {
  return page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls ?? []);
}

function countCalls(calls: readonly { kind: string }[], kind: string): number {
  return calls.filter(call => call.kind === kind).length;
}

function hasNewModelCall(before: readonly { kind: string }[], after: readonly { kind: string }[]): boolean {
  const previous = new Map<string, number>();
  for (const call of before) previous.set(call.kind, (previous.get(call.kind) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const call of after) {
    const count = (seen.get(call.kind) ?? 0) + 1;
    seen.set(call.kind, count);
    if (MODEL_CALLS.includes(call.kind as typeof MODEL_CALLS[number]) && count > (previous.get(call.kind) ?? 0)) return true;
  }
  return false;
}

async function violations(page: Page): Promise<unknown[]> {
  if (await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe === "undefined")) await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    const instance = (window as unknown as { axe: { run(root: Document): Promise<{ violations: { id: string; impact: string | null; nodes: { target: readonly string[] }[] }[] }> } }).axe;
    return (await instance.run(document)).violations.map(({ id, impact, nodes }) => ({ id, impact, target: nodes[0]?.target ?? [] }));
  });
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const engine = webkitRun ? "webkit" : "chromium";
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1597 : 1596, out: `/tmp/talos-gmail-background-${engine}` });
  const soakArg = process.argv.slice(2).find(value => value.startsWith("--soak-minutes="));
  const soakMinutes = soakArg === undefined ? 0 : Number(soakArg.slice("--soak-minutes=".length));
  assert(Number.isInteger(soakMinutes) && soakMinutes >= 0 && soakMinutes <= 90, "--soak-minutes must be an integer from 0 to 90");
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  const results: Result[] = [];
  const origin = new URL(server.baseUrl).origin;
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 760 }, reducedMotion: "reduce" });
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("request", request => {
      try {
        const url = new URL(request.url());
        if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== origin) externalRequests.push(url.href);
      } catch { /* Ignore internal browser URLs. */ }
    });
    await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
    await setDemoTheme(page, "light");
    const callsBeforeGmailOpen = await demoCalls(page);
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await page.getByRole("button", { name: "Review Gmail", exact: true }).last().click();
    await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();

    const toggle = page.getByRole("checkbox", { name: "Review recent inbox messages automatically", exact: true });
    assert.equal(await toggle.isChecked(), false, "automatic email review starts opted out");
    await page.getByText("Automatic inbox review is off.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Recent inbox messages", exact: true }).count(), 0, "off state must not read messages");
    const beforeAi = await demoCalls(page);
    assert.equal(hasNewModelCall(callsBeforeGmailOpen, beforeAi), false, "opening the feature must not call AI");

    const offAxe = await violations(page);
    assert.deepEqual(offAxe.filter((item) => (item as { impact?: string | null }).impact === "serious" || (item as { impact?: string | null }).impact === "critical"), [], "off-state serious axe findings");
    await page.screenshot({ path: join(args.out, "automatic-review-off.png"), fullPage: true, animations: "disabled" });

    const beforeEnable = await demoCalls(page);
    await toggle.check();
    await page.getByText(/recent messages checked at/).waitFor({ timeout: 10_000 });
    await page.getByText("Your account will be suspended today", { exact: true }).waitFor();
    const enabledAxe = await violations(page);
    assert.deepEqual(enabledAxe.filter((item) => (item as { impact?: string | null }).impact === "serious" || (item as { impact?: string | null }).impact === "critical"), [], "enabled-state serious axe findings");
    const saved = await page.evaluate(() => localStorage.getItem("talos.settings") ?? "");
    const settings = JSON.parse(saved) as { assistant?: { automaticEmailReview?: boolean } };
    assert.equal(settings.assistant?.automaticEmailReview, true, "the opt-in preference is saved");
    assert.equal(/Your account will be suspended|192\.0\.2\.10|html-fixture\.invalid|Verify your account/i.test(saved), false, "mail contents and results are not persisted");
    const aiCalls = await demoCalls(page);
    assert.equal(hasNewModelCall(beforeEnable, aiCalls), false, "automatic review must not call AI");
    assert.equal(countCalls(aiCalls, "gmailScanRecent") - countCalls(beforeEnable, "gmailScanRecent"), 1, "enabling automatic review performs one bounded mailbox scan");
    assert.equal(countCalls(aiCalls, "gmailReadMessage") - countCalls(beforeEnable, "gmailReadMessage"), 0, "automatic review scans bounded messages without a separate body-read call");
    await page.screenshot({ path: join(args.out, "automatic-review-results.png"), fullPage: true, animations: "disabled" });
    const directReview = page.getByRole("button", { name: "Review message: Your account will be suspended today", exact: true });
    await directReview.click();
    const selected = page.getByRole("region", { name: "Selected message review", exact: true });
    await selected.getByText("Indicators to check", { exact: true }).waitFor();
    const aiPreview = page.getByRole("region", { name: "Read between the lines", exact: true });
    await aiPreview.waitFor();
    await aiPreview.locator("summary").click();
    await aiPreview.getByText(/Verify your password/).waitFor();
    assert.equal(await aiPreview.getByRole("checkbox").count(), 0, "the demo uses on-device AI and has no cloud-sharing consent step");
    const afterPreview = await demoCalls(page);
    assert.equal(hasNewModelCall(aiCalls, afterPreview), false, "opening the direct local and AI preview must not call AI");
    assert.equal(countCalls(afterPreview, "gmailReadMessage") - countCalls(aiCalls, "gmailReadMessage"), 1, "the selected message is read only after the explicit review action");
    assert.equal(JSON.stringify(await page.evaluate(() => localStorage)).includes("Verify your password"), false, "the selected message and preview remain out of browser storage");
    await page.screenshot({ path: join(args.out, "background-notice-selected-local-and-ai-preview.png"), fullPage: true, animations: "disabled" });
    results.push({ engine, phase: "enabled and reviewed", axe: enabledAxe, externalRequests: [...externalRequests] });

    await page.getByRole("button", { name: "Back to review", exact: true }).click();
    const notice = page.locator(".assistant-inbox-notice");
    await notice.getByRole("heading", { name: /\d+ inbox messages? need(s)? a closer look/ }).waitFor({ timeout: 5_000 });
    const noticeCopy = await notice.innerText();
    assert.equal(/Your account will be suspended|192\.0\.2\.10|html-fixture\.invalid|Verify your account/i.test(noticeCopy), false, "the Guide notice shows counts and status without mail content");
    assert.equal(await notice.getByRole("button", { name: "Review Gmail", exact: true }).count(), 1, "the Guide notice offers a Gmail handoff");
    const noticeAxe = await violations(page);
    assert.deepEqual(noticeAxe.filter(item => (item as { impact?: string | null }).impact === "serious" || (item as { impact?: string | null }).impact === "critical"), [], "Guide inbox notice serious axe findings");
    await page.screenshot({ path: join(args.out, "guide-inbox-notice.png"), fullPage: true, animations: "disabled" });

    const periodicChecks: { elapsedMs: number; status: string }[] = [];
    if (soakMinutes > 0) {
      await page.getByRole("button", { name: "Review Gmail", exact: true }).last().click();
      await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
      const soakStartedAt = Date.now();
      const deadline = soakStartedAt + soakMinutes * 60_000;
      const initialStatus = (await page.locator(".gmail-background-review__status").innerText()).trim();
      let previousStatus = initialStatus;
      const initialCalls = await demoCalls(page);
      while (Date.now() < deadline) {
        // Keep the same app instance alive while changing routes. This checks that
        // the enabled window-lifetime monitor continues independently of its view.
        await page.getByRole("tab", { name: "AI", exact: true }).click();
        await page.getByRole("heading", { name: "Your AI", exact: true }).waitFor();
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await page.getByRole("heading", { name: "Settings", level: 1 }).waitFor();
        await page.getByRole("button", { name: "Guide", exact: true }).click();
        await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
      await page.getByRole("button", { name: "Review Gmail", exact: true }).last().click();
        await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
        const callsBeforeWait = await demoCalls(page);
        await page.waitForTimeout(Math.min(5 * 60_000, Math.max(0, deadline - Date.now())));
        const status = (await page.locator(".gmail-background-review__status").innerText()).trim();
        assert.equal(await toggle.isChecked(), true, "automatic review remains enabled throughout the route soak");
        assert.equal(/Your account will be suspended|192\.0\.2\.10|html-fixture\.invalid|Verify your account/i.test(status), false, "status text contains no email content");
        if (status !== previousStatus && /recent messages checked at/iu.test(status)) {
          periodicChecks.push({ elapsedMs: Date.now() - soakStartedAt, status });
          previousStatus = status;
          await writeFile(join(args.out, "periodic-checks.json"), `${JSON.stringify({ engine, soakMinutes, initialStatus, periodicChecks }, null, 2)}\n`);
          console.log(`${engine}: periodic inbox review checkpoint ${periodicChecks.length} at ${Math.round((Date.now() - soakStartedAt) / 60_000)} minutes.`);
        }
        const storage = await page.evaluate(() => localStorage.getItem("talos.settings") ?? "");
        assert.equal(/Your account will be suspended|192\.0\.2\.10|html-fixture\.invalid|Verify your account/i.test(storage), false, "mail contents and results remain out of storage during the soak");
        const calls = await demoCalls(page);
        assert.equal(hasNewModelCall(callsBeforeWait, calls), false, "the periodic monitor makes no model calls while the inbox view is open");
        assert.equal(countCalls(calls, "gmailReadMessage"), countCalls(initialCalls, "gmailReadMessage"), "the periodic monitor does not read message bodies as a separate action");
        assert.equal(countCalls(calls, "emailReview"), countCalls(initialCalls, "emailReview"), "the periodic monitor never invokes AI email review");
        assert.equal(countCalls(calls, "gmailScanRecent") >= countCalls(initialCalls, "gmailScanRecent") + periodicChecks.length, true, "each visible timed status update corresponds to a scanRecent invocation");
        assert.equal(calls.filter(call => PRIVACY_SAFE_CALLS.has(call.kind)).every(call => Object.keys(call).every(key => key === "kind")), true, "mail and briefing telemetry records call kinds only, with no content or identifiers");
        await page.getByRole("button", { name: "Back to review", exact: true }).click();
        await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
        assert.equal(await page.locator(".assistant-inbox-notice").count(), 1, "Guide keeps the bounded inbox notice while monitoring is enabled");
      }
      const expectedChecks = Math.floor(soakMinutes / 15);
      if (periodicChecks.length < expectedChecks) {
        // A timer due at the exact end can fire just after the final 5-minute
        // sample. Allow one bounded minute for that scheduled tick to publish.
        await page.getByRole("button", { name: "Review Gmail", exact: true }).last().click();
        await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
        const callsBeforeGrace = await demoCalls(page);
        const graceDeadline = Date.now() + 60_000;
        while (periodicChecks.length < expectedChecks && Date.now() < graceDeadline) {
          const status = (await page.locator(".gmail-background-review__status").innerText()).trim();
          if (status !== previousStatus && /recent messages checked at/iu.test(status)) {
            periodicChecks.push({ elapsedMs: Date.now() - soakStartedAt, status });
            previousStatus = status;
            await writeFile(join(args.out, "periodic-checks.json"), `${JSON.stringify({ engine, soakMinutes, initialStatus, periodicChecks }, null, 2)}\n`);
            console.log(`${engine}: periodic inbox review checkpoint ${periodicChecks.length} at ${Math.round((Date.now() - soakStartedAt) / 60_000)} minutes.`);
          }
          const calls = await demoCalls(page);
          assert.equal(await toggle.isChecked(), true, "automatic review remains enabled through the terminal timer tick");
          assert.equal(hasNewModelCall(callsBeforeGrace, calls), false, "the monitor makes no model calls during the terminal timer tick");
          assert.equal(countCalls(calls, "gmailReadMessage"), countCalls(initialCalls, "gmailReadMessage"), "the terminal timer tick does not read a message body separately");
          assert.equal(countCalls(calls, "emailReview"), countCalls(initialCalls, "emailReview"), "the terminal timer tick does not invoke AI email review");
          assert(countCalls(calls, "gmailScanRecent") >= countCalls(initialCalls, "gmailScanRecent") + periodicChecks.length, "each visible timer status change has a matching scanRecent call");
          if (periodicChecks.length < expectedChecks) await page.waitForTimeout(1_000);
        }
      }
      assert(periodicChecks.length >= expectedChecks, `expected at least ${expectedChecks} automatic 15-minute checks, saw ${periodicChecks.length}`);
    }

    await page.goto(`${server.baseUrl}/?onboarded=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready`, { waitUntil: "domcontentloaded" });
    await setDemoTheme(page, "light");
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await page.getByRole("button", { name: "Review Gmail", exact: true }).last().click();
    const reopened = page.getByRole("checkbox", { name: "Review recent inbox messages automatically", exact: true });
    assert.equal(await reopened.isChecked(), true, "opt-in persists after reopening the app");
    await page.getByText("Your account will be suspended today", { exact: true }).waitFor({ timeout: 10_000 });
    await reopened.uncheck();
    await page.getByText("Automatic inbox review is off.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Your account will be suspended today", { exact: true }).count(), 0, "opt-out clears in-memory findings");
    const afterOptOut = JSON.parse(await page.evaluate(() => localStorage.getItem("talos.settings") ?? "{}")) as { assistant?: { automaticEmailReview?: boolean } };
    assert.equal(afterOptOut.assistant?.automaticEmailReview, false, "opt-out preference persists");
    await page.getByRole("button", { name: "Back to review", exact: true }).click();
    assert.equal(await page.locator(".assistant-inbox-notice").count(), 0, "opt-out removes the Guide inbox notice");
    assert.deepEqual(externalRequests, [], "the browser demo makes no external requests");
    assert.deepEqual(pageErrors, [], "browser runtime errors");
    results.push({ engine, phase: "reopen, scan, and opt out", axe: [...offAxe, ...noticeAxe], externalRequests: [...externalRequests] });
    await writeFile(join(args.out, "results.json"), `${JSON.stringify({ engine, results, pageErrors, externalRequests }, null, 2)}\n`);
    console.log(`${engine}: automatic Gmail review opt-in, reopen, and opt-out passed${soakMinutes > 0 ? ` with ${periodicChecks.length} timed checks over ${soakMinutes} minutes` : ""}. No AI calls, mailbox-content persistence, external requests, runtime errors, or serious axe findings.`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });

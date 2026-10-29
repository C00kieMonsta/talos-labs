import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
interface DemoCall { readonly kind: string; readonly arg?: string; }
const MODEL_CALLS = ["chat", "checkup", "securityBriefing", "emailReview", "aiConnectStart", "aiConnectCancel", "aiDisconnect", "aiCancel"] as const;

async function calls(page: Page): Promise<DemoCall[]> {
  return page.evaluate(() => ((window as unknown as { __talosDemoCalls?: DemoCall[] }).__talosDemoCalls ?? []).map(({ kind, arg }) => ({ kind, arg })));
}

async function seriousAxe(page: Page): Promise<unknown[]> {
  if (await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe === "undefined")) await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(root: Document): Promise<{ violations: { id: string; impact: string | null; nodes: { target: readonly string[] }[] }[] }> } }).axe;
    return (await axe.run(document)).violations.filter(item => item.impact === "serious" || item.impact === "critical")
      .map(({ id, impact, nodes }) => ({ id, impact, target: nodes[0]?.target ?? [] }));
  });
}

async function openSelectedMail(page: Page, baseUrl: string) {
  await page.goto(`${baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=chatgpt&ai=available`, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Review Gmail", exact: true }).click();
  await page.getByRole("button", { name: "Choose a recent message", exact: true }).click();
  await page.getByRole("button", { name: /Your account will be suspended today/ }).click();
  const selected = page.getByRole("region", { name: "Selected message review", exact: true });
  await selected.waitFor();
  await page.getByRole("region", { name: "Read between the lines", exact: true }).waitFor();
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const engine = webkitRun ? "webkit" : "chromium";
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1589 : 1588, out: `/tmp/talos-email-ai-consent-${engine}` });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const externalRequests: string[] = [];
  const runtimeErrors: string[] = [];
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const origin = new URL(server.baseUrl).origin;
    page.on("request", request => {
      try { const url = new URL(request.url()); if (["http:", "https:"].includes(url.protocol) && url.origin !== origin) externalRequests.push(url.href); }
      catch { /* Ignore browser-internal URLs. */ }
    });
    page.on("pageerror", error => runtimeErrors.push(error.message));

    await openSelectedMail(page, server.baseUrl);
    const aiReview = page.getByRole("region", { name: "Read between the lines", exact: true });
    const callsBeforePreview = await calls(page);
    assert.equal(await aiReview.getByRole("checkbox", { name: /I agree to share these excerpts with ChatGPT/ }).isChecked(), false);
    // Native details uses a summary, not a button role in every engine.
    const previewSummary = aiReview.locator("summary");
    await previewSummary.click();
    await aiReview.getByText(/Verify your password/).waitFor();
    await previewSummary.click();
    const reviewButton = aiReview.getByRole("button", { name: "Review message with AI", exact: true });
    assert.equal(await reviewButton.isDisabled(), true, "cloud email review requires explicit consent");
    const previewCalls = await calls(page);
    assert.equal(previewCalls.slice(callsBeforePreview.length).some(item => MODEL_CALLS.includes(item.kind as typeof MODEL_CALLS[number])), false, "opening and previewing mail must not call a model");
    assert.equal(previewCalls.filter(item => item.kind === "emailReview").length, callsBeforePreview.filter(item => item.kind === "emailReview").length, "preview does not start email AI review");
    await page.screenshot({ path: join(args.out, "cloud-preview-consent-required.png"), fullPage: true, animations: "disabled" });

    const consent = aiReview.getByRole("checkbox", { name: /I agree to share these excerpts with ChatGPT/ });
    await consent.check();
    assert.equal(await reviewButton.isEnabled(), true);
    await reviewButton.click();
    await page.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: DemoCall[] }).__talosDemoCalls ?? []).some(item => item.kind === "emailReview"));
    await aiReview.getByRole("button", { name: "Stop AI review", exact: true }).waitFor();
    await aiReview.getByRole("button", { name: "Stop AI review", exact: true }).click();
    await aiReview.getByText(/Reviewed 0 of 1 excerpts/).waitFor();
    await page.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: DemoCall[] }).__talosDemoCalls ?? []).some(item => item.kind === "aiCancel"));
    assert.equal(await aiReview.getByText("The demo does not assess this selected message.", { exact: true }).count(), 0, "stopped results are discarded");
    assert.equal(await reviewButton.isEnabled(), true, "a stopped review can be retried with the same consent");
    await reviewButton.click();
    await aiReview.getByText("More evidence is needed", { exact: true }).waitFor();
    await aiReview.getByText("The demo does not assess this selected message.", { exact: true }).waitFor();
    const finalCalls = await calls(page);
    assert.equal(finalCalls.some(item => item.kind === "chat"), false, "email review must not enter the general chat");
    assert.equal(finalCalls.filter(item => item.kind === "emailReview").length, callsBeforePreview.filter(item => item.kind === "emailReview").length + 2, "only the two explicit review actions call the email AI task");
    assert.equal(finalCalls.filter(item => item.kind === "securityBriefing").length, callsBeforePreview.filter(item => item.kind === "securityBriefing").length, "email AI review does not invoke a security briefing task");
    assert.equal(JSON.stringify(await page.evaluate(() => localStorage)).includes("Verify your password"), false, "mail content must not be persisted");
    await page.screenshot({ path: join(args.out, "cloud-review-result.png"), fullPage: true, animations: "disabled" });
    assert.deepEqual(await seriousAxe(page), [], "email AI review has no serious accessibility findings");

    // Change provider through the normal AI connection screen, then reopen the same email.
    await page.getByRole("tab", { name: "AI", exact: true }).click();
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await page.getByRole("radiogroup").waitFor();
    await page.getByRole("radio", { name: /Claude/ }).check();
    await page.getByRole("button", { name: "Connect Claude", exact: true }).click();
    await page.waitForFunction(() => {
      const demoCalls = (window as unknown as { __talosDemoCalls?: DemoCall[] }).__talosDemoCalls ?? [];
      return demoCalls.some(item => item.kind === "aiConnectStart" && item.arg === "claude_plan")
        && demoCalls.some(item => item.kind === "aiDisconnect" && item.arg === "chatgpt");
    }, undefined, { timeout: 10_000 });
    await page.getByText("Claude", { exact: true }).first().waitFor();
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await page.getByRole("button", { name: "Review Gmail", exact: true }).click();
    await page.getByRole("button", { name: "Choose a recent message", exact: true }).click();
    await page.getByRole("button", { name: /Your account will be suspended today/ }).click();
    const claudeReview = page.getByRole("region", { name: "Read between the lines", exact: true });
    await claudeReview.waitFor();
    assert.equal(await claudeReview.getByRole("checkbox", { name: /I agree to share these excerpts with Claude/ }).isChecked(), false, "provider change requires fresh consent");
    assert.equal(await claudeReview.getByText("The demo does not assess this selected message.", { exact: true }).count(), 0, "provider change clears the prior provider result");
    assert.equal(await claudeReview.getByRole("button", { name: "Review message with AI", exact: true }).isDisabled(), true);
    assert.deepEqual(await seriousAxe(page), []);
    await page.screenshot({ path: join(args.out, "provider-change-requires-new-consent.png"), fullPage: true, animations: "disabled" });

    assert.deepEqual(externalRequests, [], `unexpected external requests: ${externalRequests.join(", ")}`);
    assert.deepEqual(runtimeErrors, [], `browser errors: ${runtimeErrors.join(", ")}`);
    await writeFile(join(args.out, "results.json"), `${JSON.stringify({ engine, checks: ["preview before consent", "consent required", "stop discards output", "retry shows demo result", "provider change resets consent and results"], externalRequests, runtimeErrors }, null, 2)}\n`);
    console.log(`${engine}: cloud email consent, stop/retry, and provider-change flows passed with no external requests or runtime errors.`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });

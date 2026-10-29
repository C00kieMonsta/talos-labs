import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

interface DemoCall { readonly kind: string; readonly arg?: string | number | boolean | readonly string[]; readonly prompt?: string; }

async function calls(page: Page): Promise<DemoCall[]> {
  return page.evaluate(() => ((window as unknown as { __talosDemoCalls?: DemoCall[] }).__talosDemoCalls ?? []).map(call => ({ ...call })));
}

async function seriousAxe(page: Page) {
  const require = createRequire(import.meta.url);
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(target: Element): Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] }> } }).axe;
    const region = document.querySelector(".assistant-interpretation");
    if (!region) throw new Error("AI perspective source region is missing");
    return (await axe.run(region)).violations.filter(item => item.impact === "serious" || item.impact === "critical");
  });
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const engine = webkitRun ? "webkit" : "chromium";
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1693 : 1692, out: `/tmp/talos-security-briefing-${engine}` });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const externalRequests: string[] = [];
  const runtimeErrors: string[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
    const origin = new URL(server.baseUrl).origin;
    page.on("pageerror", error => runtimeErrors.push(error.message));
    page.on("request", request => {
      try { const url = new URL(request.url()); if (["http:", "https:"].includes(url.protocol) && url.origin !== origin) externalRequests.push(url.href); }
      catch { /* Ignore browser-internal URLs. */ }
    });
    await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=chatgpt&ai=available`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
    const briefing = page.locator(".assistant-briefing");
    await briefing.waitFor();
    await briefing.getByText("AI perspective", { exact: true }).waitFor({ timeout: 15_000 });
    const initialCalls = await calls(page);
    assert.equal(initialCalls.filter(call => call.kind === "securityBriefing").length, 1, "the authored local observations produce one automatic briefing request");
    assert.equal(initialCalls.some(call => ["emailReview", "gmailListRecent", "gmailReadMessage", "gmailScanRecent", "chat"].includes(call.kind)), false, `the briefing does not trigger email, mailbox, or general-chat calls: ${JSON.stringify(initialCalls)}`);
    assert(initialCalls.filter(call => call.kind === "securityBriefing").every(call => call.arg === undefined && call.prompt === undefined), "briefing audit records no content");
    await page.screenshot({ path: join(args.out, "automatic-ai-perspective.png"), fullPage: true, animations: "disabled" });

    const sourceList = page.getByRole("list", { name: "AI perspective sources", exact: true });
    const macSettingsSource = sourceList.getByRole("button", { name: "Mac settings", exact: true });
    await macSettingsSource.waitFor();
    assert.deepEqual(await seriousAxe(page), [], "AI perspective source region has no serious or critical axe findings");
    await page.setViewportSize({ width: 390, height: 844 });
    const sourceLayout = await sourceList.evaluate(element => {
      const parent = element.getBoundingClientRect();
      const buttons = [...element.querySelectorAll("button")].map(button => {
        const rect = button.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width };
      });
      return { clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, parentLeft: parent.left, parentRight: parent.right, buttons,
        documentWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth };
    });
    assert(sourceLayout.scrollWidth <= sourceLayout.clientWidth + 1, `source chips fit their container at 390px: ${JSON.stringify(sourceLayout)}`);
    assert(sourceLayout.buttons.every(button => button.width > 0 && button.left >= sourceLayout.parentLeft - 1 && button.right <= sourceLayout.parentRight + 1), `source chips remain visible at 390px: ${JSON.stringify(sourceLayout)}`);
    assert(sourceLayout.documentWidth <= sourceLayout.viewportWidth + 1, `source chips do not cause page overflow at 390px: ${JSON.stringify(sourceLayout)}`);
    await page.setViewportSize({ width: 1100, height: 850 });
    await macSettingsSource.click();
    await page.locator(".screen.overview").waitFor();
    await page.getByRole("button", { name: "Guide", exact: true }).click();
    await briefing.waitFor();
    await briefing.getByText("AI perspective", { exact: true }).waitFor();
    assert.equal((await calls(page)).filter(call => call.kind === "securityBriefing").length, 1, "returning to Guide reuses the cached perspective without another request");

    // Opening the Gmail review panel does not read a message until an inbox action is chosen.
    await page.getByRole("button", { name: "Review Gmail", exact: true }).click();
    await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Choose a recent message", exact: true }).count(), 1);
    assert.equal(await page.getByRole("button", { name: "Review up to 10 recent messages", exact: true }).count(), 1);
    assert.equal((await calls(page)).some(call => ["gmailListRecent", "gmailReadMessage", "gmailScanRecent", "emailReview"].includes(call.kind)), false, "opening Gmail does not read mail or call its AI task");
    await page.getByRole("button", { name: "Back to review", exact: true }).click();
    await briefing.waitFor();

    // Turn off automatic briefings, navigate away and back, then confirm no new task starts.
    await page.getByRole("tab", { name: "AI", exact: true }).click();
    const toggle = page.getByRole("switch", { name: "Automatic AI perspectives", exact: true });
    assert.equal(await toggle.getAttribute("aria-checked"), "true", "automatic briefing starts enabled for this QA scenario");
    await toggle.uncheck();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await briefing.waitFor();
    await page.waitForTimeout(2_500);
    const afterOptOut = await calls(page);
    assert.equal(afterOptOut.filter(call => call.kind === "securityBriefing").length, 1, "turning automatic briefings off prevents new requests after navigation");
    assert.equal(afterOptOut.some(call => ["emailReview", "gmailListRecent", "gmailReadMessage", "gmailScanRecent"].includes(call.kind)), false);

    // The primary step stays an authored, usable review route even when AI annotations are off.
    const authoredReview = briefing.getByRole("button", { name: "Review this setting", exact: true });
    await authoredReview.waitFor();
    await authoredReview.click();
    await page.locator(".screen.detail").waitFor();
    assert.equal((await calls(page)).filter(call => call.kind === "securityBriefing").length, 1, "the authored review action does not ask AI");
    assert.deepEqual(externalRequests, [], "the scripted demo makes no external requests");
    assert.deepEqual(runtimeErrors, [], "browser runtime errors");
    await writeFile(join(args.out, "results.json"), `${JSON.stringify({ engine, checks: ["automatic AI perspective from saved observations", "validated source links and cached return navigation", "390px source-chip layout", "AI perspective serious/critical axe check", "no email or mailbox calls from briefing", "Gmail panel performs no read without an inbox action", "automatic briefing opt-out", "authored review action opens its finding"], sourceLayout, calls: await calls(page), externalRequests, runtimeErrors }, null, 2)}\n`);
    console.log(`${engine}: security briefing sources/cache, mobile layout, axe, email isolation, opt-out, and authored review action passed.`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });

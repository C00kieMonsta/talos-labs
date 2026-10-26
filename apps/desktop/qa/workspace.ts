import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { Browser, Page } from "playwright-core";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
const SIZES = [
  { width: 900, height: 600 },
  { width: 900, height: 850 },
  { width: 1100, height: 760 },
  { width: 1512, height: 900 },
] as const;
const SCHEMES = ["light", "dark"] as const;
type Scheme = (typeof SCHEMES)[number];

interface AxeNode { readonly target: readonly (string | readonly string[])[] }
interface AxeViolation { readonly id: string; readonly impact?: string | null; readonly help: string; readonly nodes: readonly AxeNode[] }
interface Finding { readonly screen: string; readonly id: string; readonly impact: string | null; readonly help: string; readonly target: string }
interface ViewResult {
  readonly scheme: Scheme;
  readonly width: number;
  readonly height: number;
  readonly screenshots: readonly string[];
  readonly overflow: readonly { readonly selector: string; readonly client: number; readonly scroll: number }[];
}

function browserEngine(): Promise<Browser> {
  return process.argv.includes("--webkit") ? webkit.launch({ headless: true }) : launchChrome();
}

async function open(page: Page, url: string, size: { width: number; height: number }, scheme: Scheme) {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
  await page.locator(".chat-field").waitFor();
}

async function checkLayout(page: Page, label: string, errors: string[], findings: Finding[]) {
  const overflows = await page.evaluate(() => {
    const selectors = ["document", ".shell", ".guided-content", ".home-guidance", ".pane-chat", ".workspace-panel", ".workspace-body"];
    return selectors.flatMap(selector => {
      const node = selector === "document" ? document.documentElement : document.querySelector<HTMLElement>(selector);
      if (node === null) return [];
      const client = selector === "document" ? window.innerWidth : node.clientWidth;
      const scroll = selector === "document" ? document.documentElement.scrollWidth : node.scrollWidth;
      return scroll > client + 1 ? [{ selector, client, scroll }] : [];
    });
  });
  if (overflows.length > 0) errors.push(`${label}: horizontal overflow ${JSON.stringify(overflows)}`);
  const axeLoaded = await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe !== "undefined");
  if (!axeLoaded) await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(context: Document, options: object): Promise<{ violations: AxeViolation[] }> } }).axe;
    return (await axe.run(document, { resultTypes: ["violations"] })).violations;
  });
  for (const item of violations) {
    findings.push({
      screen: label,
      id: item.id,
      impact: item.impact ?? null,
      help: item.help,
      target: item.nodes[0]?.target.map(target => Array.isArray(target) ? target.join(" >>> ") : String(target)).join(" ") ?? "",
    });
  }
  return overflows;
}

async function capture(page: Page, path: string) {
  await page.screenshot({ path, animations: "disabled" });
}

async function tabHasFocus(page: Page, label: string) {
  try {
    await page.waitForFunction(expected => {
      const active = document.activeElement;
      return active?.getAttribute("role") === "tab" && active.textContent?.trim().endsWith(expected);
    }, label, { timeout: 1_000 });
    return true;
  } catch {
    return false;
  }
}

async function toggle(page: Page, label: string) {
  const control = page.getByRole("switch", { name: label });
  await control.waitFor({ state: "visible" });
  const before = await control.getAttribute("aria-checked");
  const element = await control.elementHandle();
  assert(element !== null, `${label} switch not found`);
  await control.click();
  await control.evaluate(async (node, previous) => {
    const deadline = Date.now() + 5_000;
    while (node.getAttribute("aria-checked") === previous && Date.now() < deadline) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
  }, before);
  const after = await control.getAttribute("aria-checked");
  assert.notEqual(after, before, `${label} did not change`);
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1581 : 1580, out: webkitRun ? "/tmp/talos-workspace-20261025-webkit" : "/tmp/talos-workspace-20261025" });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  let browser: Browser | null = null;
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const keyboardFailures: string[] = [];
  const axeFindings: Finding[] = [];
  const results: ViewResult[] = [];
  const screenshotNames: string[] = [];
  try {
    browser = await browserEngine();
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });

    for (const scheme of SCHEMES) {
      for (const size of SIZES) {
        const prefix = `${scheme}-${size.width}x${size.height}`;
        const base = `${server.baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=chatgpt&ai=available&technical=high&watch=paused&coverage=unsigned&file_scan=detected&file_monitor=gap&threat_watch=fresh`;
        await open(page, base, size, scheme);
        await page.waitForFunction(() => !document.querySelector(".guide-intro h1")?.textContent?.includes("Checking your Mac"), undefined, { timeout: 30_000 }).catch(() => undefined);
        await page.getByRole("button", { name: "ChatGPT ready. Open AI controls", exact: true }).waitFor();
        await page.getByRole("button", { name: "Mac watch paused. Open watch controls", exact: true }).waitFor();
        assert.deepEqual(await page.locator('nav[aria-label="Main navigation"] button').allTextContents(), ["Guide", "Security", "Settings"]);
        await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
        const reviewTab = page.getByRole("tab", { name: "Review", exact: true });
        await reviewTab.focus();
        assert.equal(await reviewTab.evaluate(node => document.activeElement === node), true, `Review did not receive focus at ${prefix}`);
        await page.keyboard.press("ArrowRight");
        if (!(await tabHasFocus(page, "Watch"))) keyboardFailures.push(`${prefix}: ArrowRight left focus on ${await page.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText)}`);
        await page.keyboard.press("ArrowLeft");
        if (!(await tabHasFocus(page, "Review"))) keyboardFailures.push(`${prefix}: ArrowLeft left focus on ${await page.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText)}`);
        const connectedShot = `workspace-review-${prefix}.png`;
        await capture(page, join(args.out, connectedShot)); screenshotNames.push(connectedShot);
        const overflow = await checkLayout(page, `Review ${prefix}`, pageErrors, axeFindings);
        await page.getByText("These reports have not been confirmed to affect your Mac.", { exact: true }).waitFor();

        const resultSummary = page.locator("details.research-incident").first().locator("summary");
        await resultSummary.click();
        await page.locator("details.research-incident").first().waitFor({ state: "visible" });
        await page.getByRole("button", { name: "Read source 1", exact: true }).waitFor({ state: "visible" });
        const coverageSummary = page.locator(".research-results details").last().locator("summary");
        await coverageSummary.click();
        const researchShot = `workspace-research-open-${prefix}.png`;
        await capture(page, join(args.out, researchShot)); screenshotNames.push(researchShot);
        await checkLayout(page, `Research details ${prefix}`, pageErrors, axeFindings);

        await page.getByRole("tab", { name: "Watch", exact: true }).click();
        await page.getByRole("heading", { name: "Mac watch", exact: true }).waitFor();
        await page.getByRole("switch", { name: "Keep an eye on my Mac from the menu bar", exact: true }).waitFor({ state: "visible" });
        const downloadsSwitch = page.getByRole("switch", { name: /Watch Downloads for file changes/ });
        if (await downloadsSwitch.count() === 0) {
          console.error(`[workspace] missing Downloads switch. Panel text: ${await page.locator(".workspace-body").innerText()}`);
          console.error(`[workspace] switches: ${JSON.stringify(await page.locator(".workspace-body [role=switch]").evaluateAll(nodes => nodes.map(node => ({ label: node.getAttribute("aria-label"), labelledby: node.getAttribute("aria-labelledby"), text: node.textContent, cls: node.className }))))}`);
        }
        await downloadsSwitch.waitFor({ state: "visible" });
        const researchToggle = page.getByRole("switch", { name: "Internet threat watch", exact: true });
        await researchToggle.waitFor({ state: "visible" });
        assert.equal(await researchToggle.evaluate(node => node.closest("details") === null), true, "Internet watch is nested in a disclosure");
        await page.getByText("ChatGPT connected", { exact: true }).waitFor();
        assert.equal(await page.locator("#threat-watch button").filter({ hasText: /connect/i }).count(), 0, "connected research provider shows a connect button");
        const watchShot = `workspace-watch-paused-${prefix}.png`;
        await capture(page, join(args.out, watchShot)); screenshotNames.push(watchShot);
        await checkLayout(page, `Watch paused ${prefix}`, pageErrors, axeFindings);
        await toggle(page, "Keep an eye on my Mac from the menu bar");
        await toggle(page, "Watch Downloads for file changes");
        assert.equal(await researchToggle.getAttribute("aria-checked"), "true", "fresh research fixture starts opted in");
        await toggle(page, "Internet threat watch");
        const researchSettings = page.locator("#threat-watch details.research-setup");
        await researchSettings.locator("summary").first().click();
        await researchSettings.getByText("Follow a product or cloud service (optional)", { exact: true }).click();
        await page.getByLabel("Public products or services, one per line (up to 20)").fill("WorkspaceDemoProduct");
        assert.equal(await researchToggle.getAttribute("aria-checked"), "false", "draft edits do not re-enable threat watch");
        assert.equal(await researchToggle.isDisabled(), true, "enabling requires saving or discarding draft research settings");
        if (size.width === 900 && size.height === 600) {
          await page.locator("#threat-watch").evaluate(node => node.scrollIntoView({ block: "start" }));
          const saveRequiredShot = `workspace-research-save-required-${prefix}.png`;
          await capture(page, join(args.out, saveRequiredShot)); screenshotNames.push(saveRequiredShot);
          await checkLayout(page, `Research save required ${prefix}`, pageErrors, axeFindings);
        }
        await page.getByRole("button", { name: "Save research settings", exact: true }).click();
        await page.getByRole("button", { name: "Save research settings", exact: true }).waitFor({ state: "detached" });
        assert.equal(await researchToggle.isDisabled(), false, "the switch is available after the explicit save succeeds");
        await toggle(page, "Internet threat watch");

        await page.getByRole("tab", { name: "AI", exact: true }).click();
        await page.getByRole("heading", { name: "Your AI", exact: true }).waitFor();
        const aiShot = `workspace-ai-connected-${prefix}.png`;
        await capture(page, join(args.out, aiShot)); screenshotNames.push(aiShot);
        await checkLayout(page, `AI connected ${prefix}`, pageErrors, axeFindings);

        const draft = `Keep this draft through the security workspace on ${size.width}px.`;
        const composer = page.getByRole("textbox", { name: "Message", exact: true });
        await composer.fill(draft);
        await page.getByRole("tab", { name: "Review", exact: true }).click();
        const checklist = page.getByRole("button", { name: "View checklist", exact: true });
        if (await checklist.count()) {
          await checklist.click();
          await page.getByRole("button", { name: "Hide checklist", exact: true }).waitFor();
        }
        await page.getByRole("tab", { name: "Watch", exact: true }).click();
        await page.getByRole("tab", { name: "AI", exact: true }).click();
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await page.getByRole("heading", { name: "Settings", level: 1 }).waitFor();
        await page.getByRole("button", { name: "Guide", exact: true }).click();
        await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
        assert.equal(await page.getByRole("textbox", { name: "Message", exact: true }).inputValue(), draft, `chat draft lost after tab or Settings change at ${prefix}`);
        const draftShot = `workspace-draft-retained-${prefix}.png`;
        await capture(page, join(args.out, draftShot)); screenshotNames.push(draftShot);
        await checkLayout(page, `Draft after Settings ${prefix}`, pageErrors, axeFindings);

        await page.getByRole("tab", { name: "Review", exact: true }).click();
        await page.getByRole("button", { name: "Review file detections", exact: true }).click();
        await page.getByRole("button", { name: "Move file aside", exact: true }).waitFor();
        await page.getByRole("button", { name: "Move file aside", exact: true }).click();
        await page.getByRole("group", { name: "Confirm file move", exact: true }).waitFor();
        const confirmShot = `workspace-file-move-confirm-${prefix}.png`;
        await capture(page, join(args.out, confirmShot)); screenshotNames.push(confirmShot);
        await checkLayout(page, `File move confirmation ${prefix}`, pageErrors, axeFindings);
        await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
        await page.getByRole("group", { name: "Confirm file move", exact: true }).waitFor({ state: "detached" });
        await page.getByRole("button", { name: "Move file aside", exact: true }).waitFor({ state: "visible" });

        await open(page, base.replace("watch=paused", "watch=calm"), size, scheme);
        await page.getByRole("button", { name: "Watch has coverage gaps. Open watch controls", exact: true }).waitFor();
        await page.getByRole("tab", { name: "Watch", exact: true }).click();
        await page.getByRole("tabpanel", { name: "Watch" }).getByText("Watch has coverage gaps", { exact: true }).waitFor();
        const gapShot = `workspace-watch-gap-${prefix}.png`;
        await capture(page, join(args.out, gapShot)); screenshotNames.push(gapShot);
        await checkLayout(page, `Watch gaps ${prefix}`, pageErrors, axeFindings);

        const disconnected = base.replace("provider=chatgpt&ai=available", "provider=chatgpt&ai=not_connected").replace("watch=paused", "watch=calm");
        await open(page, disconnected, size, scheme);
        await page.getByRole("button", { name: "AI disconnected. Open AI controls", exact: true }).waitFor();
        await page.getByRole("tab", { name: "Watch", exact: true }).click();
        await page.getByText("ChatGPT needs sign-in", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Open AI controls", exact: true }).click();
        await page.getByRole("heading", { name: "Your AI", exact: true }).waitFor();
        const disconnectedShot = `workspace-ai-disconnected-${prefix}.png`;
        await capture(page, join(args.out, disconnectedShot)); screenshotNames.push(disconnectedShot);
        await checkLayout(page, `AI disconnected ${prefix}`, pageErrors, axeFindings);

        results.push({ scheme, width: size.width, height: size.height, screenshots: screenshotNames.splice(0), overflow });
        console.error(`[workspace] checked ${prefix} ${scheme}`);
      }
    }
    await context.close();
  } finally {
    await browser?.close();
    await server.stop();
  }

  const serious = axeFindings.filter(item => item.impact === "serious" || item.impact === "critical");
  const report = { engine: webkitRun ? "webkit" : "chromium", results, axeFindings, seriousAxe: serious, pageErrors, consoleErrors, keyboardFailures };
  await writeFile(join(args.out, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`${results.length} workspace viewport/scheme runs; ${screenshotNames.length + results.reduce((sum, result) => sum + result.screenshots.length, 0)} screenshots; ${serious.length} serious/critical axe findings; ${pageErrors.length} page errors; ${consoleErrors.length} console errors; ${keyboardFailures.length} keyboard focus failures.`);
  assert.deepEqual(pageErrors, [], "browser runtime errors");
  assert.deepEqual(serious, [], "serious or critical axe violations");
  assert.deepEqual(results.flatMap(result => result.overflow), [], "horizontal overflow");
  assert.deepEqual(keyboardFailures, [], "keyboard tab focus");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

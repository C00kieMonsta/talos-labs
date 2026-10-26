import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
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
interface AxeNode { readonly target: readonly (string | readonly string[])[] }
interface AxeViolation { readonly id: string; readonly impact: string | null; readonly help: string; readonly nodes: readonly AxeNode[] }

function engine(): Promise<Browser> {
  return process.argv.includes("--webkit") ? webkit.launch({ headless: true }) : launchChrome();
}

async function open(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Review", exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector(".guide-intro h1")?.textContent?.includes("Checking your Mac"), undefined, { timeout: 30_000 });
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), {
    port: webkitRun ? 1604 : 1603,
    out: webkitRun ? "/tmp/talos-workspace-profiles-webkit" : "/tmp/talos-workspace-profiles-chromium",
  });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  let browser: Browser | null = null;
  const errors: string[] = [];
  const overflowFindings: string[] = [];
  const axeFindings: string[] = [];
  const results: { profile: string; checks: string[]; screenshot: string }[] = [];

  try {
    browser = await engine();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(12_000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    const base = `${server.baseUrl}/?reset=1&onboarded=1&licensed=0&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready&file_scan=detected&file_monitor=gap&advisories=affected&threat_watch=fresh`;
    for (const scheme of SCHEMES) {
      for (const size of SIZES) {
        const label = `${scheme}-${size.width}x${size.height}`;
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
        await open(page, `${base}&technical=low`);
        await page.getByRole("heading", { name: "Your Mac check", exact: true }).waitFor();
        await page.getByRole("button", { name: "See all results", exact: true }).waitFor();
        assert.equal(await page.getByRole("button", { name: "All checks", exact: true }).count(), 0, `${label}: low profile should hide the detailed overview action`);
        assert.equal(await page.getByRole("button", { name: "Protection status", exact: true }).count(), 0, `${label}: low profile should hide the detailed status action`);
        const fileAction = page.getByRole("button", { name: "Review file detections", exact: true });
        const softwareAction = page.getByRole("button", { name: "Review software", exact: true });
        await fileAction.waitFor();
        await softwareAction.waitFor();
        const more = page.locator("details.workspace-more-checks");
        await more.waitFor();
        assert.equal(await more.evaluate(node => (node as HTMLDetailsElement).open), false, `${label}: optional security section should start collapsed`);
        assert.equal(await page.locator("details.research-incident").count(), 0, `${label}: saved research headlines should not appear in the default queue`);
        const visibleText = await page.locator("body").innerText();
        assert.equal(/ExamplePackage maintainer reports a malicious release/i.test(visibleText), false, `${label}: research headline leaked into beginner view`);
        assert.equal(/(?:\/Users\/|\/demo\/|file:\/\/)/.test(visibleText), false, `${label}: raw machine path appeared in beginner view`);

        const screenshot = join(args.out, `beginner-default-${label}.png`);
        await page.screenshot({ path: screenshot, animations: "disabled" });
        await fileAction.scrollIntoViewIfNeeded();
        assert.equal(await fileAction.isVisible(), true, `${label}: file review action is not reachable`);
        await softwareAction.scrollIntoViewIfNeeded();
        assert.equal(await softwareAction.isVisible(), true, `${label}: software review action is not reachable`);

        const overflow = await page.evaluate(() => {
          const selectors = ["document", ".shell", ".home-guidance", ".pane-chat", ".workspace-panel", ".workspace-body"];
          return selectors.flatMap(selector => {
            const node = selector === "document" ? document.documentElement : document.querySelector<HTMLElement>(selector);
            if (node === null) return [];
            const client = selector === "document" ? window.innerWidth : node.clientWidth;
            const scroll = selector === "document" ? document.documentElement.scrollWidth : node.scrollWidth;
            return scroll > client + 1 ? [{ selector, client, scroll }] : [];
          });
        });
        if (overflow.length > 0) overflowFindings.push(`${label}: ${JSON.stringify(overflow)}`);

        const axeLoaded = await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe !== "undefined");
        if (!axeLoaded) await page.addScriptTag({ path: AXE_PATH });
        const violations = await page.evaluate(async () => {
          const axe = (window as unknown as { axe: { run(context: Document, options: object): Promise<{ violations: AxeViolation[] }> } }).axe;
          return (await axe.run(document, { resultTypes: ["violations"] })).violations;
        });
        for (const violation of violations) axeFindings.push(`${label}: ${violation.id} ${violation.impact ?? "unknown"} ${violation.nodes[0]?.target.map(target => Array.isArray(target) ? target.join(" >>> ") : String(target)).join(" ") ?? ""}`);

        await more.locator("summary").click();
        await more.getByRole("button", { name: "File checks", exact: true }).waitFor();
        await more.getByRole("button", { name: "Software checks and updates", exact: true }).waitFor();
        await more.getByRole("button", { name: "Security news", exact: true }).click();
        const researchDetails = page.locator("details.research-detail-list");
        await researchDetails.locator("summary").first().click();
        await page.locator("details.research-incident").first().locator("summary").waitFor();
        await page.getByRole("button", { name: "Back to review", exact: true }).click();
        await fileAction.waitFor();
        results.push({ profile: `low ${label}`, checks: ["local file/software actions visible and reachable", "research headline and raw local paths absent until the explicit security-news route", "collapsed optional section exposes the research route", "no horizontal overflow or axe violations"], screenshot });
      }
    }

    await open(page, `${base}&technical=high`);
    await page.getByRole("heading", { name: "Check-up status", exact: true }).waitFor();
    await page.getByRole("button", { name: "View checklist", exact: true }).waitFor();
    await page.getByRole("button", { name: "All checks", exact: true }).waitFor();
    await page.getByRole("button", { name: "Protection status", exact: true }).waitFor();
    await page.locator("details.research-incident").first().waitFor();
    assert.equal(await page.locator("details.workspace-more-checks").count(), 0, "high profile should show detailed sections directly");
    const highShot = join(args.out, "profile-high-detailed-default.png");
    await page.screenshot({ path: highShot, animations: "disabled" });
    results.push({ profile: "high", checks: ["detailed check-up actions are available", "saved threat-research state is mounted directly"], screenshot: highShot });

    await open(page, `${base}&technical=low&dev=1`);
    await page.getByRole("heading", { name: "Check-up status", exact: true }).waitFor();
    await page.getByRole("button", { name: "All checks", exact: true }).waitFor();
    const developerShot = join(args.out, "profile-developer-detailed-default.png");
    await page.screenshot({ path: developerShot, animations: "disabled" });
    results.push({ profile: "developer", checks: ["Developer mode retains detailed policy independent of the low technical profile"], screenshot: developerShot });

    assert.deepEqual(errors, [], "browser emitted page or console errors");
    assert.deepEqual(overflowFindings, [], "beginner layout overflowed at a supported viewport");
    assert.deepEqual(axeFindings, [], "axe found accessibility violations in the beginner matrix");
    console.log(JSON.stringify({ engine: webkitRun ? "webkit" : "chromium", results, errors, overflowFindings, axeFindings, out: args.out }, null, 2));
  } finally {
    await browser?.close();
    await server.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

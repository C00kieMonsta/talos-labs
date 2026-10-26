import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
interface AxeViolation { readonly id: string; readonly impact: string | null; readonly help: string }

function engine(): Promise<Browser> {
  return process.argv.includes("--webkit") ? webkit.launch({ headless: true }) : launchChrome();
}

async function axe(page: Page, label: string) {
  if (await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe === "undefined")) {
    await page.addScriptTag({ path: AXE_PATH });
  }
  const violations = await page.evaluate(async () => {
    const api = (window as unknown as { axe: { run(context: Document, options: object): Promise<{ violations: AxeViolation[] }> } }).axe;
    return (await api.run(document, { resultTypes: ["violations"] })).violations;
  });
  assert.deepEqual(violations, [], `${label}: axe found accessibility violations`);
}

async function noOverflow(page: Page, label: string) {
  const findings = await page.evaluate(() => {
    const selectors = ["document", ".shell", ".home-guidance", ".workspace-panel", ".workspace-body"];
    return selectors.flatMap(selector => {
      const node = selector === "document" ? document.documentElement : document.querySelector<HTMLElement>(selector);
      if (node === null) return [];
      const client = selector === "document" ? window.innerWidth : node.clientWidth;
      const scroll = selector === "document" ? document.documentElement.scrollWidth : node.scrollWidth;
      return scroll > client + 1 ? [{ selector, client, scroll }] : [];
    });
  });
  assert.deepEqual(findings, [], `${label}: horizontal overflow`);
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), {
    port: webkitRun ? 1609 : 1608,
    out: webkitRun ? "/tmp/talos-workspace-coverage-webkit" : "/tmp/talos-workspace-coverage-chromium",
  });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  let browser: Browser | null = null;
  const errors: string[] = [];
  const checks: string[] = [];
  try {
    browser = await engine();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(15_000);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });

    const base = `${server.baseUrl}/?reset=1&onboarded=1&fixture=dev-machine&delay=0&pace=0&licensed=1&technical=low&provider=apple&ai=model_not_ready&advisories=partial`;
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Review", exact: true }).click();

    const review = page.locator(".review-queue");
    await review.getByRole("heading", { name: "Review software before using it", exact: true }).waitFor();
    await review.getByText("Some software could not be checked. The review explains the next steps.", { exact: true }).waitFor();
    await review.getByRole("button", { name: "Review software", exact: true }).waitFor();
    const news = review.locator("details.workspace-more-checks");
    await news.waitFor();
    assert.equal(await news.evaluate(node => (node as HTMLDetailsElement).open), false, "optional security news should start collapsed");
    await noOverflow(page, "partial software coverage");
    await axe(page, "partial software coverage");
    const softwareShot = join(args.out, "partial-software-coverage-900x600.png");
    await page.screenshot({ path: softwareShot, animations: "disabled" });
    checks.push("partial software coverage remains visible with its existing finding and Review software action before opening details");

    await review.getByRole("button", { name: "Review software", exact: true }).click();
    await page.locator(".software-security h2").getByText("Software security", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Review LiteLLM before using it", exact: true }).waitFor();
    await page.getByText("Some software could not be checked. Review the coverage below.", { exact: true }).waitFor();
    checks.push("Review software opens the software screen with the saved finding and coverage note");

    await page.getByRole("tab", { name: "Review", exact: true }).click();
    const reviewAgain = page.locator(".review-queue");
    const newsAgain = reviewAgain.locator("details.workspace-more-checks");
    await newsAgain.waitFor();
    await newsAgain.locator("summary").click();
    await newsAgain.getByRole("button", { name: "File checks", exact: true }).click();
    await page.locator(".file-protection h3").getByText("Check files", { exact: true }).waitFor();

    // Pause timers only after navigation and status reads. This holds the demo scan pending until Stop is clicked.
    await page.clock.install();
    await page.clock.pauseAt(new Date());
    await page.getByRole("button", { name: "Check files", exact: true }).click();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page.clock.fastForward(501);
    await page.getByText("Some files could not be checked. Open Last file check for details.", { exact: true }).waitFor();
    await page.clock.resume();
    await page.locator("details.file-check-report").locator("summary").click();
    await page.getByText(/File check stopped\. 0 files checked\. 0 matches\. 3 skipped\./).waitFor();
    await noOverflow(page, "stopped file check detail");
    await axe(page, "stopped file check detail");
    const fileDetailShot = join(args.out, "stopped-file-check-detail-900x600.png");
    await page.screenshot({ path: fileDetailShot, animations: "disabled" });

    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await page.getByRole("heading", { name: "Some files could not be checked", exact: true }).waitFor();
    await page.getByText("The last file check is incomplete. Open the review for the next steps.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Review file check", exact: true }).waitFor();
    assert.equal(await news.evaluate(node => (node as HTMLDetailsElement).open), false, "optional security news must remain collapsed after a scan result");
    await noOverflow(page, "beginner incomplete file coverage");
    await axe(page, "beginner incomplete file coverage");
    const reviewShot = join(args.out, "beginner-incomplete-file-coverage-900x600.png");
    await page.screenshot({ path: reviewShot, animations: "disabled" });
    checks.push("a stopped scan is labeled incomplete and exposes Review file check without opening the optional news section");

    const scanAction = page.getByRole("button", { name: "Review file check", exact: true });
    await scanAction.click();
    await page.locator(".file-protection h3").getByText("Check files", { exact: true }).waitFor();
    await page.locator("details.file-check-report").locator("summary").click();
    await page.getByText(/File check stopped\. 0 files checked\. 0 matches\. 3 skipped\./).waitFor();
    assert.equal(await page.getByRole("button", { name: "Check files", exact: true }).isEnabled(), true, "Review file check should not start another scan");
    assert.equal(await page.getByText("Checking file contents. You can leave this screen while I work.", { exact: true }).count(), 0, "opening the saved report must not start a new scan");
    await noOverflow(page, "opened incomplete file check");
    await axe(page, "opened incomplete file check");
    const fileRouteShot = join(args.out, "opened-incomplete-file-check-900x600.png");
    await page.screenshot({ path: fileRouteShot, animations: "disabled" });
    checks.push("Review file check opens the saved stopped report and does not start a new scan");

    assert.deepEqual(errors, [], "browser emitted page or console errors");
    const result = { engine: webkitRun ? "webkit" : "chromium", viewport: "900x600 light", checks, errors, screenshots: [softwareShot, fileDetailShot, reviewShot, fileRouteShot], output: args.out };
    await writeFile(join(args.out, "results.json"), `${JSON.stringify(result, null, 2)}\n`);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await browser?.close();
    await server.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

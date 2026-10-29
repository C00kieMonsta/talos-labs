import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
const SIZES = [
  { width: 320, height: 720 },
  { width: 390, height: 844 },
  { width: 700, height: 800 },
  { width: 1100, height: 820 },
] as const;

interface DemoCall { readonly kind: string; }
const MODEL_CALLS = ["checkup", "chat", "securityBriefing", "emailReview", "aiConnectStart", "aiConnectCancel", "aiDisconnect", "aiCancel"] as const;
const ACTIVE_CALLS_FORBIDDEN_ON_OPEN = new Set<string>([...MODEL_CALLS, "gmailListRecent", "gmailReadMessage", "gmailScanRecent"]);

async function axe(page: Page) {
  if (await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe === "undefined")) await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    const instance = (window as unknown as { axe: { run(root: Document): Promise<{ violations: { id: string; impact: string | null; nodes: { target: readonly string[] }[] }[] }> } }).axe;
    return (await instance.run(document)).violations.map(({ id, impact, nodes }) => ({ id, impact, target: nodes[0]?.target ?? [] }));
  });
}

async function overflow(page: Page) {
  return page.evaluate(() => ["document", ".guided-strip", ".workspace-panel", ".workspace-body"].flatMap(selector => {
    const node = selector === "document" ? document.documentElement : document.querySelector<HTMLElement>(selector);
    if (node === null) return [];
    const client = selector === "document" ? innerWidth : node.clientWidth;
    const scroll = selector === "document" ? node.scrollWidth : node.scrollWidth;
    return scroll > client + 1 ? [{ selector, client, scroll }] : [];
  }));
}

async function demoCalls(page: Page): Promise<DemoCall[]> {
  return page.evaluate(() => ((window as unknown as { __talosDemoCalls?: DemoCall[] }).__talosDemoCalls ?? []).map(({ kind }) => ({ kind })));
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const engine = webkitRun ? "webkit" : "chromium";
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1587 : 1586, out: `/tmp/talos-email-review-${engine}` });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const results: object[] = [];
  const runtimeErrors: string[] = [];
  const externalRequests: string[] = [];
  const baseOrigin = new URL(server.baseUrl).origin;
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.on("pageerror", error => runtimeErrors.push(error.message));
    page.on("request", request => {
      try {
        const url = new URL(request.url());
        if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== baseOrigin) externalRequests.push(url.href);
      } catch { /* Ignore browser-internal URLs. */ }
    });

    for (const scheme of ["light", "dark"] as const) for (const size of SIZES) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.setViewportSize(size);
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready`, { waitUntil: "domcontentloaded" });
      await setDemoTheme(page, scheme);
      await page.getByRole("complementary", { name: "Security workspace", exact: true }).waitFor();
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await nav.getByRole("button", { name: "Tasks", exact: true }).waitFor({ state: "visible" });
      const callsBeforeOpen = await demoCalls(page);
      await page.getByRole("tab", { name: "Review", exact: true }).click();
      await page.getByRole("button", { name: "Review Gmail", exact: true }).click();
      await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
      await page.getByText("Gmail is connected for read-only inbox review.", { exact: true }).waitFor();
      await page.getByText("Talos checks message text for a limited set of phishing clues. It does not confirm whether a message is genuine, spam, or safe.", { exact: true }).waitFor();
      assert.equal(await page.getByRole("region", { name: "Recent inbox messages", exact: true }).count(), 0, "opening the screen must not fetch message contents");
      assert.equal(await page.getByRole("region", { name: "Selected message review", exact: true }).count(), 0, "opening the screen must not assess mail");
      const callKindsAfterOpen = (await demoCalls(page)).slice(callsBeforeOpen.length).map(({ kind }) => kind);
      assert.deepEqual(callKindsAfterOpen.filter(kind => ACTIVE_CALLS_FORBIDDEN_ON_OPEN.has(kind)), [], `opening Gmail review must not start mailbox or model work (${callKindsAfterOpen.join(", ")})`);
      const initialAxe = await axe(page);
      assert.deepEqual(initialAxe.filter(item => item.impact === "serious" || item.impact === "critical"), [], `serious axe findings before explicit review (${engine}, ${scheme}, ${size.width})`);
      assert.deepEqual(await overflow(page), [], `overflow before explicit review (${engine}, ${scheme}, ${size.width})`);

      await page.getByRole("button", { name: "Choose a recent message", exact: true }).click();
      await page.getByRole("region", { name: "Recent inbox messages", exact: true }).waitFor();
      assert.equal((await demoCalls(page)).filter(({ kind }) => kind === "gmailListRecent").length, 1, "listing recent headers follows the explicit list action");
      const fixtureButton = page.getByRole("button", { name: /HTML-only link review fixture/ });
      await fixtureButton.waitFor();
      assert.equal(await page.getByRole("region", { name: "Selected message review", exact: true }).count(), 0, "listing message headers must not assess any body");
      await fixtureButton.click();
      assert.equal((await demoCalls(page)).filter(({ kind }) => kind === "gmailReadMessage").length, 1, "reading a body follows the explicit message selection");
      const selected = page.getByRole("region", { name: "Selected message review", exact: true });
      await selected.waitFor();
      await selected.getByRole("heading", { name: "HTML-only link review fixture", exact: true }).waitFor();
      await selected.getByText("Indicators to check", { exact: false }).waitFor();
      assert.equal(await selected.getByRole("link").count(), 0, "parsed email links must not become clickable links");
      const selectedText = await selected.innerText();
      assert.equal(selectedText.includes("html-fixture.invalid"), false, "non-link HTML resource URLs must not appear in the report");
      assert.equal(selectedText.includes("/refresh"), false, "refresh metadata must not appear in the report");
      assert.equal((await page.evaluate(() => JSON.stringify(localStorage))).includes("Verify your account by visiting"), false, "message HTML must not be persisted");
      await page.waitForTimeout(100);
      assert.deepEqual(externalRequests.filter(url => url.includes("html-fixture.invalid")), [], "HTML image/media/style/frame resources must not trigger browser requests");
      const selectedAxe = await axe(page);
      assert.deepEqual(selectedAxe.filter(item => item.impact === "serious" || item.impact === "critical"), [], `serious axe findings for HTML email (${engine}, ${scheme}, ${size.width})`);
      assert.deepEqual(await overflow(page), [], `HTML review overflow (${engine}, ${scheme}, ${size.width})`);
      await page.screenshot({ path: join(args.out, `gmail-html-selected-${scheme}-${size.width}.png`), fullPage: true, animations: "disabled" });

      await page.getByRole("button", { name: "Review up to 10 recent messages", exact: true }).click();
      await page.getByRole("heading", { name: "Recent inbox review", exact: true }).waitFor();
      await page.getByRole("heading", { name: "HTML-only link review fixture", exact: true }).waitFor();
      await page.getByText(/does not inspect older mail, spam, trash/).waitFor();
      assert.deepEqual(externalRequests.filter(url => url.includes("html-fixture.invalid")), [], "batch review must keep hostile HTML resources inert");
      const batchAxe = await axe(page);
      assert.deepEqual(batchAxe.filter(item => item.impact === "serious" || item.impact === "critical"), [], `serious axe findings for batch review (${engine}, ${scheme}, ${size.width})`);
      assert.deepEqual(await overflow(page), [], `batch review overflow (${engine}, ${scheme}, ${size.width})`);
      await page.screenshot({ path: join(args.out, `gmail-batch-${scheme}-${size.width}.png`), fullPage: true, animations: "disabled" });

      await page.getByRole("button", { name: "Clear results", exact: true }).click();
      assert.equal(await page.getByRole("region", { name: "Recent inbox messages", exact: true }).count(), 0, "clear results removes message data from view");
      assert.equal(await page.getByRole("heading", { name: "Recent inbox review", exact: true }).count(), 0, "clear results removes assessments from view");
      const allCalls = await demoCalls(page);
      assert.equal(allCalls.slice(callsBeforeOpen.length).some(({ kind }) => MODEL_CALLS.includes(kind as typeof MODEL_CALLS[number])), false, "local Gmail review and batch scan must not invoke AI");
      assert.equal(allCalls.filter(({ kind }) => kind === "gmailScanRecent").length, 1, "batch review performs one bounded native scan only when selected");
      results.push({ engine, scheme, ...size, noContentFetchOnOpen: true, mailboxActionsExplicit: true, htmlOnlyResourceEgress: 0, modelCalls: 0, clearResults: true, axe: [initialAxe.length, selectedAxe.length, batchAxe.length] });
      console.error(`[email-review] checked ${scheme}-${size.width} (${engine})`);
    }
    assert.deepEqual(runtimeErrors, [], "browser runtime errors");
    assert.deepEqual(externalRequests, [], `unexpected external requests: ${externalRequests.join(", ")}`);
    await writeFile(join(args.out, "results.json"), `${JSON.stringify({ results, externalRequests, runtimeErrors }, null, 2)}\n`);
    console.log(`${results.length} ${engine} Gmail review cases passed. No external requests, AI calls, runtime errors, or serious axe findings.`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });

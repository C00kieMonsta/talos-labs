import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
const SIZES = [{ width: 900, height: 600 }, { width: 1100, height: 760 }, { width: 1512, height: 900 }] as const;
const NO_WORK = /^(?:chat|checkup|scan|software|research|advisory|aiConnect|watch_action|file_|journal_(?:append|clear)|openSettingsPane)/i;
type Scheme = "light" | "dark";

async function calls(page: Page): Promise<{ readonly kind: string; readonly [key: string]: unknown }[]> {
  return page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string; [key: string]: unknown }[] }).__talosDemoCalls ?? []);
}

async function assertNoWork(page: Page, before: number, label: string): Promise<void> {
  const added = (await calls(page)).slice(before).filter(call => NO_WORK.test(call.kind));
  assert.deepEqual(added, [], `${label} started work: ${JSON.stringify(added)}`);
}

async function checkPage(page: Page, label: string, axe = true): Promise<void> {
  const overflow = await page.evaluate(() => {
    const nodes = [document.documentElement, ...Array.from(document.querySelectorAll<HTMLElement>(".titlebar, .app-navigation, .quick-tasks-dialog"))];
    return nodes.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => ({ node: node.tagName + (node.className ? `.${String(node.className).replaceAll(" ", ".")}` : ""), client: node.clientWidth, scroll: node.scrollWidth }));
  });
  assert.deepEqual(overflow, [], `${label} has horizontal overflow`);
  if (!axe) return;
  await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(root: Document): Promise<{ violations: { id: string; impact?: string | null; help: string }[] }> } }).axe;
    return (await axe.run(document)).violations.filter(item => item.impact === "serious" || item.impact === "critical");
  });
  assert.deepEqual(violations, [], `${label} has serious or critical axe violations`);
}

async function open(page: Page, url: string, size: { width: number; height: number }, scheme: Scheme): Promise<void> {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await setDemoTheme(page, scheme);
  const trigger = page.locator(".quick-tasks-trigger");
  await trigger.waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const button = document.querySelector<HTMLButtonElement>(".quick-tasks-trigger");
    return button !== null && !button.disabled;
  });
  await page.waitForTimeout(500);
}

async function runCase(page: Page, baseUrl: string, scheme: Scheme, size: typeof SIZES[number], out: string, results: object[]): Promise<void> {
  const prefix = `${scheme}-${size.width}x${size.height}`;
  const url = `${baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready&watch=paused`;
  await open(page, url, size, scheme);
  const baseline = (await calls(page)).length;
  const trigger = page.locator(".quick-tasks-trigger");
  await checkPage(page, `Quick Tasks header ${prefix}`);
  await page.screenshot({ path: join(out, `quick-tasks-header-${prefix}.png`), animations: "disabled" });

  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "What would you like to do?" });
  await dialog.waitFor();
  assert.equal(await dialog.evaluate(element => element instanceof HTMLDialogElement && element.open && element.matches(":modal")), true, `${prefix} did not open a native modal dialog`);
  const search = dialog.getByRole("searchbox", { name: "Search tasks" });
  await page.waitForFunction(() => document.activeElement?.matches(".quick-tasks-dialog input"));
  for (let index = 0; index < 14; index += 1) {
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => ({
      inside: document.querySelector(".quick-tasks-dialog")?.contains(document.activeElement) ?? false,
      body: document.activeElement === document.body,
      label: document.activeElement instanceof HTMLElement ? document.activeElement.getAttribute("aria-label") ?? document.activeElement.tagName : "unknown",
    }));
    assert.equal(focus.inside || focus.body, true, `${prefix} Tab escaped the modal to ${focus.label}`);
  }
  await checkPage(page, `Quick Tasks modal ${prefix}`);
  await page.screenshot({ path: join(out, `quick-tasks-modal-${prefix}.png`), animations: "disabled" });

  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.matches(".quick-tasks-trigger"));
  await trigger.click();
  await dialog.waitFor();

  await search.fill("no task matches this phrase");
  await dialog.getByText("No matching task. Try “history”, “email” or “files”.").waitFor();
  await page.keyboard.press("Enter");
  assert.equal(await dialog.isVisible(), true, `${prefix} no-match Enter closed or selected a task`);
  assert.equal(await page.getByRole("heading", { name: "Your security workspace", exact: true }).count(), 1, `${prefix} no-match search navigated away`);
  await search.fill("history");
  await dialog.getByRole("button", { name: /Search security history/ }).click();
  const historyHeading = page.getByRole("heading", { name: "Security history", exact: true });
  await historyHeading.waitFor();
  await page.waitForFunction(() => document.activeElement instanceof HTMLElement && document.activeElement.id === "security-history-title");
  assert.equal(await page.getByRole("dialog", { name: "What would you like to do?" }).count(), 0, `${prefix} selecting History left the dialog open`);
  await trigger.click();
  await dialog.waitFor();
  await dialog.getByRole("searchbox", { name: "Search tasks" }).fill("history");
  await dialog.getByRole("button", { name: /Search security history/ }).click();
  await page.waitForTimeout(200);
  const repeatedFocus = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    id: document.activeElement instanceof HTMLElement ? document.activeElement.id : "",
    className: document.activeElement instanceof HTMLElement ? document.activeElement.className : "",
    text: document.activeElement?.textContent?.trim(),
    route: document.querySelector(".workspace-tab-content[data-state='active'] h3")?.textContent?.trim(),
  }));
  assert.equal(repeatedFocus.id, "security-history-title", `${prefix} repeated task focus: ${JSON.stringify(repeatedFocus)}`);
  assert.equal(await dialog.count(), 0, `${prefix} repeated same-panel task left the dialog open`);
  await assertNoWork(page, baseline, `Quick Tasks History selection ${prefix}`);

  await page.keyboard.press("Control+k");
  await dialog.waitFor();
  await page.getByRole("searchbox", { name: "Search tasks" }).fill("email");
  await page.getByRole("dialog").getByRole("button", { name: /Check an email/ }).click();
  const emailHeading = page.getByRole("heading", { name: "Review recent inbox messages", exact: true });
  await emailHeading.waitFor();
  await page.waitForFunction(() => document.activeElement instanceof HTMLElement && document.activeElement.id === "gmail-review-title");
  await assertNoWork(page, baseline, `Quick Tasks Email selection ${prefix}`);

  const emailControl = page.getByRole("button", { name: "Back to review", exact: true });
  await emailControl.focus();
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "What would you like to do?" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "What would you like to do?" }).waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.matches(".workspace-detail-back"));

  // An unrelated native modal owns the shortcut while it is open.
  await page.evaluate(() => {
    const other = document.createElement("dialog");
    other.id = "qa-other-modal";
    other.setAttribute("aria-label", "Other application dialog");
    other.innerHTML = '<button type="button">Other dialog action</button>';
    document.body.append(other);
    other.showModal();
  });
  await page.keyboard.press("Control+k");
  assert.equal(await page.getByRole("dialog", { name: "What would you like to do?" }).count(), 0, `${prefix} shortcut opened Quick Tasks over another modal`);
  assert.equal(await page.locator("#qa-other-modal").evaluate(element => element.matches(":modal")), true, `${prefix} shortcut stole the other modal`);
  await page.evaluate(() => { const other = document.querySelector<HTMLDialogElement>("#qa-other-modal"); other?.close(); other?.remove(); });
  await trigger.click();
  await dialog.waitFor();
  await dialog.getByRole("searchbox", { name: "Search tasks" }).fill("app signatures");
  await dialog.getByRole("button", { name: /Review app signatures/ }).click();
  const appSignatureHeading = page.locator("main.screen-host h1");
  await appSignatureHeading.waitFor();
  await trigger.click();
  await dialog.waitFor();
  await dialog.getByRole("searchbox", { name: "Search tasks" }).fill("app signatures");
  await dialog.getByRole("button", { name: /Review app signatures/ }).click();
  await page.waitForFunction(() => document.activeElement === document.querySelector("main.screen-host h1"));
  await assertNoWork(page, baseline, `Quick Tasks cancellation and modal interlock ${prefix}`);
  results.push({ prefix, taskButton: await trigger.count(), nativeModal: true, noMatchInert: true, selected: ["history", "email"], repeatedSameFindingFocus: true, buttonCancelRestoredTrigger: true, shortcutCancelRestoredOrigin: true, interlock: true });
}

async function runCompact(page: Page, baseUrl: string, scheme: Scheme, out: string): Promise<void> {
  const label = `dialog-320x720-${scheme}`;
  await open(page, `${baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready&watch=paused`, { width: 320, height: 720 }, scheme);
  await page.locator(".quick-tasks-trigger").click();
  await page.getByRole("dialog", { name: "What would you like to do?" }).waitFor();
  await checkPage(page, label);
  await page.screenshot({ path: join(out, `quick-tasks-${label}.png`), animations: "disabled" });
}

async function main(): Promise<void> {
  const webkitRun = process.argv.includes("--webkit");
  const engine = webkitRun ? "webkit" : "chromium";
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1621 : 1620, out: `/tmp/talos-quick-tasks-${engine}` });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const page = await browser.newPage();
  const runtimeErrors: string[] = [];
  const externalRequests: string[] = [];
  const baseOrigin = new URL(server.baseUrl).origin;
  page.on("pageerror", error => runtimeErrors.push(error.message));
  page.on("request", request => {
    try {
      const url = new URL(request.url());
      if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== baseOrigin) externalRequests.push(url.href);
    } catch { /* Ignore browser-internal URLs. */ }
  });
  const results: object[] = [];
  try {
    for (const scheme of ["light", "dark"] as const) {
      for (const size of SIZES) {
        await runCase(page, server.baseUrl, scheme, size, args.out, results);
        console.log(`[quick-tasks] checked ${scheme} ${size.width}x${size.height}`);
      }
      await runCompact(page, server.baseUrl, scheme, args.out);
    }
    assert.deepEqual(runtimeErrors, [], "browser runtime errors");
    assert.deepEqual(externalRequests, [], "unexpected external requests");
    await writeFile(join(args.out, "results.json"), `${JSON.stringify({ engine, results, runtimeErrors, externalRequests }, null, 2)}\n`);
    console.log(`Quick Tasks QA passed in ${engine}. Screenshots and results are in ${args.out}`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });

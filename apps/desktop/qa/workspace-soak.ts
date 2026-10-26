import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const BASE = "reset=1&onboarded=1&licensed=0&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready";
const CYCLES = 5;
const PAUSE_MS = 90_000;

function engine(): Promise<Browser> {
  return process.argv.includes("--webkit") ? webkit.launch({ headless: true }) : launchChrome();
}

function pause(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), {
    port: webkitRun ? 1595 : 1594,
    out: webkitRun ? "/tmp/talos-workspace-soak-webkit" : "/tmp/talos-workspace-soak-chromium",
  });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  let browser: Browser | null = null;
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const results: { cycle: number; elapsedMs: number; checks: string[] }[] = [];
  const startedAt = Date.now();

  try {
    browser = await engine();
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
    await page.setViewportSize({ width: 1100, height: 760 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(`${server.baseUrl}/?${BASE}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();

    for (let cycle = 1; cycle <= CYCLES; cycle += 1) {
      const checks: string[] = [];
      const draft = `Soak draft ${cycle}: keep this through navigation.`;
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      await composer.fill(draft);

      const review = page.getByRole("tab", { name: "Review", exact: true });
      await review.focus();
      await page.keyboard.press("ArrowRight");
      const watch = page.getByRole("tab", { name: "Watch", exact: true });
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab" && document.activeElement.textContent?.trim() === "Watch");
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab" && document.activeElement.textContent?.trim() === "AI");
      await page.keyboard.press("ArrowLeft");
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab" && document.activeElement.textContent?.trim() === "Watch");
      await watch.click();
      await page.getByRole("heading", { name: "Mac watch", exact: true }).waitFor();
      await page.getByRole("tab", { name: "AI", exact: true }).click();
      await page.getByRole("heading", { name: "Your AI", exact: true }).waitFor();
      await page.getByRole("tab", { name: "Review", exact: true }).click();
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("heading", { name: "Settings", level: 1 }).waitFor();
      await page.getByRole("button", { name: "Security", exact: true }).click();
      assert.equal(await page.locator('nav[aria-label="Main navigation"] button[aria-current="page"]').textContent(), "Security");
      await page.getByRole("button", { name: "Guide", exact: true }).click();
      await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
      assert.equal(await composer.inputValue(), draft, `draft was lost in cycle ${cycle}`);
      checks.push("Review/Watch/AI keyboard and pointer navigation", "Settings/Security/Guide navigation", "unsent chat draft retained");

      if (cycle === 1) {
        const actionPage = await context.newPage();
        actionPage.setDefaultTimeout(12_000);
        actionPage.on("pageerror", error => pageErrors.push(error.message));
        actionPage.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
        await actionPage.setViewportSize({ width: 1100, height: 760 });
        await actionPage.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
        await actionPage.goto(`${server.baseUrl}/?${BASE}`, { waitUntil: "domcontentloaded" });
        await actionPage.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
        await actionPage.getByRole("tab", { name: "Review", exact: true }).click();
        const setup = actionPage.getByRole("button", { name: "Set up FileVault", exact: true });
        await setup.focus();
        await actionPage.keyboard.press("Enter");
        const walk = actionPage.locator("#home-checklist .panel-guidance .walk[data-kind=show]");
        await walk.waitFor();
        const cardId = await walk.getAttribute("data-card-id");
        await actionPage.getByRole("button", { name: "Back to review", exact: true }).click();
        await actionPage.getByRole("button", { name: "Return to current step", exact: true }).click();
        await actionPage.waitForFunction(() => document.activeElement?.matches("#home-checklist .panel-guidance .walk h2.walk-headline"));
        assert.equal(await walk.getAttribute("data-card-id"), cardId);

        await actionPage.clock.install();
        await actionPage.evaluate(() => {
          const next = new URL(window.location.href);
          next.searchParams.set("settings_open", "hang");
          history.replaceState(null, "", next);
        });
        await walk.getByRole("button", { name: "Open FileVault settings", exact: true }).click();
        const pending = actionPage.locator("#home-checklist .panel-guidance .walk[data-kind=show][data-state=working]");
        await pending.getByText("Opening System Settings…", { exact: true }).waitFor();
        await pending.getByRole("button", { name: "Cancel", exact: true }).click();
        await actionPage.clock.fastForward(15_000);
        await actionPage.evaluate(() => {
          const next = new URL(window.location.href);
          next.searchParams.set("settings_open", "failed");
          history.replaceState(null, "", next);
        });
        await actionPage.locator("#home-checklist .panel-guidance .walk[data-kind=show][data-state=idle]").getByRole("button", { name: "Open FileVault settings", exact: true }).click();
        const failed = actionPage.locator("#home-checklist .panel-guidance .walk[data-kind=show][data-state=failed]");
        const retry = failed.getByRole("button", { name: "Try again", exact: true });
        await retry.waitFor();
        await retry.focus();
        await actionPage.keyboard.press("Enter");
        await failed.waitFor();
        await actionPage.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls ?? []).filter(call => call.kind === "openSettingsPane").length === 3);
        await actionPage.close();
        checks.push("FileVault Back/Return focus", "pending launch cancellation and late-resolution guard", "failure retry requires explicit keyboard Enter");
      }

      results.push({ cycle, elapsedMs: Date.now() - startedAt, checks });
      await writeFile(join(args.out, "progress.json"), JSON.stringify({ engine: webkitRun ? "webkit" : "chromium", startedAt: new Date(startedAt).toISOString(), cycles: results, pageErrors, consoleErrors }, null, 2));
      console.log(JSON.stringify({ cycle, elapsedMs: Date.now() - startedAt, pageErrors: pageErrors.length, consoleErrors: consoleErrors.length }));
      await pause(PAUSE_MS);
    }

    const elapsedMs = Date.now() - startedAt;
    const output = { engine: webkitRun ? "webkit" : "chromium", startedAt: new Date(startedAt).toISOString(), finishedAt: new Date().toISOString(), elapsedMs, results, pageErrors, consoleErrors };
    await writeFile(join(args.out, "results.json"), JSON.stringify(output, null, 2));
    assert.deepEqual(pageErrors, [], "browser page errors during soak");
    assert.deepEqual(consoleErrors, [], "browser console errors during soak");
    console.log(JSON.stringify(output, null, 2));
  } finally {
    await browser?.close();
    await server.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

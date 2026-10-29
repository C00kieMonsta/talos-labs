import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { webkit, type Browser, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);

const CASES = [
  { mode: "pass", query: "", active: false },
  { mode: "partial", query: "&app_check=partial", active: true },
  { mode: "unsigned", query: "&app_check=unsigned", active: true },
  { mode: "unavailable", query: "&app_check=unavailable", active: true },
  { mode: "listing-limited", query: "&app_check=listing-limited", active: true },
] as const;

async function openReview(page: Page, base: string, theme: "light" | "dark" = "light") {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await setDemoTheme(page, theme);
  await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Review", exact: true }).click();
  await page.locator(".review-queue").waitFor();
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), {
    port: webkitRun ? 1611 : 1610,
    out: webkitRun ? "/tmp/talos-app-check-webkit" : "/tmp/talos-app-check-chrome",
  });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const errors: string[] = [];
  const externalRequests: string[] = [];
  const baseOrigin = new URL(server.baseUrl).origin;
  const results: object[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 760 }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("request", request => {
      try { if (new URL(request.url()).origin !== baseOrigin) externalRequests.push(request.url()); }
      catch { /* Browser internals are outside HTTP request checks. */ }
    });

    for (const item of CASES) {
      const base = `${server.baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready&today=2026-10-28${item.query}`;
      await openReview(page, base, "light");
      const queue = page.locator(".review-queue");
      const activeCard = queue.locator('[data-kind="app-signatures"]');
      if (!item.active) {
        await queue.locator("details.workspace-more-checks").locator("summary").click();
        await queue.getByRole("button", { name: "Review app check", exact: true }).waitFor();
        assert.equal(await activeCard.count(), 0, "a complete pass belongs under More checks, not the active queue");
        await queue.getByRole("button", { name: "Review app check", exact: true }).click();
      } else {
        await activeCard.waitFor();
        if (item.mode === "listing-limited") {
          assert((await activeCard.innerText()).toLowerCase().includes("listed app counts are lower bounds"), "incomplete inventory counts must be identified as lower bounds");
          assert((await activeCard.innerText()).includes("12 listed apps"), "count labels must say listed apps");
        }
        assert.equal((await activeCard.innerText()).includes("/Applications/Review Demo App.app"), false, "the summary must not expose an app path");
        assert.equal((await activeCard.innerText()).includes("Review Demo App"), false, "the summary must not expose an app name");
        await activeCard.getByRole("button", { name: "See app check details", exact: true }).click();
      }
      await page.locator(".screen.detail").waitFor();
      await page.locator("#evidence-heading").waitFor();
      const detail = page.locator(".screen.detail");
      assert((await detail.innerText()).includes("Saved observation from"), `${item.mode} detail should show observation time`);
      assert.equal(await page.getByRole("button", { name: /Check my Mac|Start check/ }).count(), 0, "opening app details must not start a check");
      await page.screenshot({ path: join(args.out, `${item.mode}-900x760.png`), fullPage: true, animations: "disabled" });
      results.push({ mode: item.mode, activeCard: item.active, detailsOpened: true, noAutomaticScan: true });
    }

    const darkBase = `${server.baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready&today=2026-10-28&app_check=unsigned`;
    await openReview(page, darkBase, "dark");
    const darkCard = page.locator('.review-queue [data-kind="app-signatures"]');
    await darkCard.waitFor();
    await darkCard.getByRole("button", { name: "See app check details", exact: true }).click();
    await page.locator(".screen.detail #evidence-heading").waitFor();
    await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
    const darkChecks = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run(root: Document): Promise<{ violations: { id: string; impact?: string | null }[] }> } }).axe;
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        violations: (await axe.run(document)).violations.filter(item => item.impact === "serious" || item.impact === "critical").map(item => item.id),
        canvas: getComputedStyle(document.documentElement).getPropertyValue("--bg-canvas").trim(),
      };
    });
    assert.equal(darkChecks.overflow, false, "dark app-check detail has horizontal overflow");
    assert.deepEqual(darkChecks.violations, [], "dark app-check detail has serious or critical axe findings");
    assert.equal(darkChecks.canvas, "#241b18", "dark app-check smoke must use the alternate palette");
    await page.screenshot({ path: join(args.out, "unsigned-dark-900x760.png"), fullPage: true, animations: "disabled" });
    results.push({ mode: "unsigned-dark", activeCard: true, detailsOpened: true, alternatePalette: true, seriousAxe: 0 });
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    await writeFile(join(args.out, "results.json"), `${JSON.stringify({ results, errors, externalRequests }, null, 2)}\n`);
    console.log(`${results.length} app-check states passed in ${webkitRun ? "WebKit" : "Chrome"}. No external requests or runtime errors.`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });

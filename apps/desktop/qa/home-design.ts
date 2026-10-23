import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

/** Home V2 interactions that need real layout, before any screenshot helper scrolls the page. */
async function composerSize(page: Page) {
  return page.locator(".chat-field").evaluate((field) => ({
    height: field.clientHeight,
    content: field.scrollHeight,
    maxHeight: Number.parseFloat(getComputedStyle(field).maxHeight),
  }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2), { port: 1517, out: "/tmp/talos-home-design" });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser = process.argv.includes("--webkit") ? await webkit.launch({ headless: true }) : await launchChrome();
  const evidence: object[] = [];
  try {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    const result = "reset=1&fixture=dev-machine&onboarded=1&delay=0&pace=0&provider=chatgpt&ai=available&licensed=1";
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const width of [900, 1100, 1512]) {
        await page.setViewportSize({ width, height: width === 900 ? 600 : width === 1100 ? 700 : 900 });
        await page.goto(`${server.baseUrl}/?${result}`);
        await page.locator('.panel[data-view="result"]').waitFor();
        const field = page.locator(".chat-field");
        const empty = await composerSize(page);
        await field.fill("Please explain why these settings matter and how I can choose which ones to change. ".repeat(4));
        const wrapped = await composerSize(page);
        if (wrapped.height <= empty.height + 10) throw new Error(`wrapped draft did not grow at ${width}: ${JSON.stringify({ empty, wrapped })}`);
        if (wrapped.height > wrapped.maxHeight + 1) throw new Error(`draft exceeded its height limit at ${width}`);
        if (width === 900) {
          // The same draft must reflow when the split changes its available width.
          await page.setViewportSize({ width: 1100, height: 700 });
          await page.waitForFunction((height) => (document.querySelector(".chat-field")?.clientHeight ?? 0) > height + 10, wrapped.height);
          await page.setViewportSize({ width: 900, height: 600 });
          await page.waitForFunction((height) => Math.abs((document.querySelector(".chat-field")?.clientHeight ?? 0) - height) <= 1, wrapped.height);
        }
        await page.screenshot({ path: join(args.out, `wrapped-${scheme}-${width}.png`) });
        await field.fill("Short draft");
        const short = await composerSize(page);
        if (short.height > empty.height + 1) throw new Error(`draft did not shrink at ${width}`);
        evidence.push({ scheme, width, empty, wrapped, short });
      }

      await page.setViewportSize({ width: 900, height: 600 });
      for (const reducedMotion of [true, false]) {
        await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
        for (const rating of ["look", "act"]) {
          const query = reducedMotion ? result : result.replace("&pace=0", "");
          await page.goto(`${server.baseUrl}/?${query}&watch=${rating}&watch_open=watch`);
          await page.locator('.panel[data-view="result"]').waitFor();
          const card = page.locator('.chat-card[data-kind="watch"][data-live="true"]');
          await card.waitFor();
          // Wait for the alert's own focus and scrolling effects. Do not scroll from the test.
          await page.waitForFunction(() => {
            const heading = document.querySelector('.chat-card[data-kind="watch"][data-live="true"] .chat-headline');
            if (heading === null || document.activeElement !== heading) return false;
            const rect = heading.getBoundingClientRect();
            const button = document.querySelector('.chat-card[data-kind="watch"][data-live="true"] .button-primary');
            const action = button?.getBoundingClientRect();
            return rect.top >= 52 && rect.bottom <= innerHeight && action !== undefined && action.top >= 52 && action.bottom <= innerHeight;
          }, undefined, { timeout: 3000 });
          const primary = await card.locator(".button-primary").boundingBox();
          if (primary === null || primary.y < 52 || primary.y + primary.height > 600) throw new Error(`${rating} action is outside the stacked window`);
          const motion = reducedMotion ? "reduced" : "motion";
          await page.screenshot({ path: join(args.out, `watch-${rating}-${scheme}-${motion}-900.png`) });
          evidence.push({ scheme, rating, motion, primary });
        }
      }
    }
    await writeFile(join(args.out, "results.json"), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log("Home V2 draft sizing and alert visibility pass in both schemes at the design widths.");
  } finally {
    await browser.close();
    await server.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

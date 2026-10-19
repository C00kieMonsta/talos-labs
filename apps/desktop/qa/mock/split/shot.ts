import { mkdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

/**
 * Renders the split mock's states into docs/mocks/home-v2-split/<state>-<scheme>-<width>.png.
 *   cd apps/desktop && pnpm exec tsx qa/mock/split/shot.ts
 * Launches Chrome the way qa/harness.ts does (channel "chrome", headless) and sets the colour scheme per shot.
 */
const STATES = ["ready", "diagnosing", "result", "result-free", "working", "done", "chat", "chat-writing", "chat-thinking", "no-ai", "watch"] as const;
const WIDE_STATES = new Set<string>(["result", "result-free", "chat", "chat-writing"]);
const SCHEMES = ["light", "dark"] as const;
const BASE = { width: 1100, height: 700 };
const EXTRA = [
  { width: 900, height: 600 },
  { width: 1512, height: 900 },
];

async function main(): Promise<void> {
  const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
  const out = resolve(here, "../../../../../docs/mocks/home-v2-split");
  await mkdir(out, { recursive: true });
  const page_url = pathToFileURL(join(here, "index.html")).href;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const written: string[] = [];
  try {
    const context = await browser.newContext({ viewport: BASE, colorScheme: "light", deviceScaleFactor: 2 });
    const page = await context.newPage();
    for (const state of STATES) {
      const sizes = WIDE_STATES.has(state) ? [BASE, ...EXTRA] : [BASE];
      for (const scheme of SCHEMES) {
        for (const size of sizes) {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
          await page.goto(`${page_url}?s=${state}`, { waitUntil: "load" });
          await page.waitForTimeout(150);
          const file = join(out, `${state}-${scheme}-${size.width}.png`);
          // At 900 the panes stack, so the whole page is the shot; the split sizes take the viewport.
          await page.screenshot({ path: file, fullPage: size.width < 1100 });
          written.push(file);
          console.log(relative(process.cwd(), file));
        }
      }
    }
    await context.close();
  } finally {
    await browser.close();
  }
  console.error(`[mock] ${written.length} shots in ${out}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

/**
 * Renders the "stage" home mock in every state, light and dark, at the brief's sizes.
 *   cd apps/desktop && pnpm exec tsx qa/mock/stage/shot.ts
 * Writes docs/mocks/home-v2-stage/<state>-<scheme>-<width>.png.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../../..");
const OUT = join(REPO, "docs/mocks/home-v2-stage");
const PAGE = pathToFileURL(join(HERE, "index.html")).href;

const STATES = ["ready", "diagnosing", "result", "result-free", "working", "done", "chat", "chat-writing", "chat-streaming", "no-ai", "walk", "accept", "watch"] as const;
const WIDE = new Set(["result", "chat"]);
const SCHEMES = ["light", "dark"] as const;
const BASE = { width: 1100, height: 700 };
const EXTRA = [
  { width: 900, height: 600 },
  { width: 1512, height: 900 },
];

async function launch(): Promise<Browser> {
  // The harness launches the installed Chrome (qa/harness.ts launchChrome); the bundled Chromium is the fallback.
  try {
    return await chromium.launch({ channel: "chrome", headless: true });
  } catch {
    return await chromium.launch({ headless: true });
  }
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const browser = await launch();
  const written: string[] = [];
  try {
    const context = await browser.newContext({ viewport: BASE, colorScheme: "light", deviceScaleFactor: 1 });
    const page = await context.newPage();
    for (const state of STATES) {
      const sizes = WIDE.has(state) ? [BASE, ...EXTRA] : [BASE];
      for (const scheme of SCHEMES) {
        for (const size of sizes) {
          await page.setViewportSize(size);
          await page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" });
          await page.goto(`${PAGE}?s=${state}`, { waitUntil: "load" });
          // Let the entrance motion (200 ms) and the drawer (200 ms) finish.
          await page.waitForTimeout(600);
          const file = join(OUT, `${state}-${scheme}-${size.width}.png`);
          await page.screenshot({ path: file, fullPage: false });
          written.push(file);
          console.log(file.slice(REPO.length + 1));
        }
      }
    }
    await context.close();
  } finally {
    await browser.close();
  }
  console.error(`[mock] ${written.length} shots in ${OUT}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);

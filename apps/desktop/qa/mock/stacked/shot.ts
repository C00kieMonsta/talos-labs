import { mkdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

/**
 * Renders the stacked home mock (index.html beside this file) in every state, light and dark.
 *   cd apps/desktop && pnpm exec tsx qa/mock/stacked/shot.ts
 * Writes docs/mocks/home-v2-stacked/<state>-<scheme>-<width>.png.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../../..");
const OUT = join(REPO, "docs/mocks/home-v2-stacked");
const PAGE = pathToFileURL(join(HERE, "index.html")).href;

type Scheme = "light" | "dark";
interface Size { readonly width: number; readonly height: number; }

const STATES = ["ready", "diagnosing", "result", "result-free", "working", "done", "chat", "chat-writing", "chat-thinking", "no-ai", "watch"] as const;
const WIDE_STATES = ["result", "chat"] as const;
const BASE: Size = { width: 1100, height: 700 };
const EXTRA: readonly Size[] = [{ width: 900, height: 600 }, { width: 1512, height: 900 }];
const SCHEMES: readonly Scheme[] = ["light", "dark"];

/** The harness's launch (qa/harness.ts launchChrome): the installed Chrome; the bundled Chromium when there is none. */
async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: "chrome", headless: true });
  } catch {
    return chromium.launch({ headless: true });
  }
}

async function shoot(browser: Browser, state: string, scheme: Scheme, size: Size): Promise<string> {
  const context = await browser.newContext({ viewport: size, colorScheme: scheme, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.goto(`${PAGE}?s=${state}`);
  await page.evaluate(() => document.fonts.ready);
  // The entrance motion is 200 ms; the caret is drawn for the first 588 ms of its cycle.
  await page.waitForTimeout(400);
  const file = join(OUT, `${state}-${scheme}-${size.width}.png`);
  await page.screenshot({ path: file, fullPage: false });
  await context.close();
  return file;
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  const browser = await launch();
  const written: string[] = [];
  try {
    for (const state of STATES) for (const scheme of SCHEMES) written.push(await shoot(browser, state, scheme, BASE));
    for (const state of WIDE_STATES) for (const size of EXTRA) for (const scheme of SCHEMES) written.push(await shoot(browser, state, scheme, size));
  } finally {
    await browser.close();
  }
  for (const file of written) console.log(relative(process.cwd(), file));
  console.error(`[mock] ${written.length} shots in ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

import { mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { webkit } from "playwright-core";
import { SIZES, ensureServer, parseArgs, settle, walkChatWebKit } from "./harness";
import type { Shot } from "./harness";

/**
 * The WebKit pass: the result home with its two masks (the log's and the scrolled panel body's) and the first frame after Enter in Playwright's WebKit, the engine nearest the app's WKWebView.
 *   cd apps/desktop && pnpm exec tsx qa/webkit.ts --port 1509 [--out qa/screenshots/webkit]
 * Exits 1 on any failed assertion; the two shots are written to --out; progress goes to stderr.
 */
async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2), { port: 1430, out: "qa/screenshots/webkit" });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser = await webkit.launch({ headless: true });
  try {
    const size = SIZES[0] ?? { width: 1100, height: 760 };
    const context = await browser.newContext({ viewport: size, colorScheme: "light" });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const visit = async (shot: Shot, reach: () => Promise<void>) => {
      console.error(`[webkit] ${shot.name}`);
      await reach();
      // The card fade ends before the shot; the spiral's breath is infinite and is skipped.
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
      await settle(page);
      const file = join(args.out, `${shot.name}-light-${size.width}.png`);
      await page.screenshot({ path: file });
      console.log(relative(process.cwd(), file));
    };
    await walkChatWebKit(page, server.baseUrl, visit);
    return 0;
  } finally {
    await browser.close();
    await server.stop();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
